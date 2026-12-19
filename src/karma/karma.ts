import { sql } from "drizzle-orm";
import { Context, Effect, Layer, Semaphore } from "effect";
import type { KarmaConfig, KarmaRule } from "../config.ts";
import { Database, type DB, type Transaction } from "../db/index.ts";
import { karma, karmaVotes } from "../db/schema.ts";
import { parseEmoji, type ReactionEmoji, reactionKey } from "../emoji.ts";
import type { FluxerError } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { ACCENT, type MessageBody } from "../messages/body.ts";
import { RoleGuild } from "../roles/menus.ts";
import { Settings } from "../settings/settings.ts";

// Karma, as shinpuru has it: members vote on each other's messages with
// reactions, and rules act on a member whose karma crosses a value. The
// settings are read on every vote, so a change applies to the next one.
// There's no global karma: each guild counts its own.

/** A member as the scoreboard shows them. */
export interface KarmaMember {
  name: string;
  avatarUrl: string;
}

/** What karma needs from the guild. Roles come from {@link RoleGuild}. */
export class KarmaGuild extends Context.Service<
  KarmaGuild,
  {
    /** Who wrote a message; null when it's gone. */
    readonly author: (
      channelId: string,
      messageId: string,
    ) => Effect.Effect<{ readonly id: string; readonly bot: boolean } | null, FluxerError>;
    readonly name: Effect.Effect<string, FluxerError>;
    readonly dm: (userId: string, body: MessageBody) => Effect.Effect<void, FluxerError>;
    readonly kick: (userId: string, reason: string) => Effect.Effect<void, FluxerError>;
    readonly ban: (userId: string, reason: string) => Effect.Effect<void, FluxerError>;
    /** Those of `userIds` still in the guild, by user ID. */
    readonly members: (userIds: readonly string[]) => Effect.Effect<Map<string, KarmaMember>, FluxerError>;
    /** The IDs of the members whose names match `query`, best matches first. */
    readonly search: (query: string) => Effect.Effect<string[], FluxerError>;
  }
>()("orianna/KarmaGuild") {}

/** A member's karma before and after a change. */
interface Change {
  userId: string;
  before: number;
  after: number;
}

/** How long a vote counts against the member who gave it. */
export const HOUR = 60 * 60 * 1000;

/** The current guild's karma. */
export class Karma extends Context.Service<
  Karma,
  {
    /** A member reacted to a message; counts it when it's a karma vote. */
    readonly reacted: (
      channelId: string,
      messageId: string,
      voterId: string,
      emoji: ReactionEmoji,
    ) => Effect.Effect<void, FluxerError>;
    /** A member's karma, 0 for one who has none. */
    readonly of: (userId: string) => Effect.Effect<number>;
    /** The members with the most karma, most first. Those at 0 are left out. */
    readonly top: (limit: number) => Effect.Effect<{ userId: string; value: number }[]>;
    /**
     * Members with karma and their place on the scoreboard, most first. Members
     * with the same karma share a place, and the next one skips as many, like
     * 1, 1, 3. `userIds` keeps only those; `limit` the first so many.
     */
    readonly ranked: (options: {
      readonly limit?: number;
      readonly userIds?: readonly string[];
    }) => Effect.Effect<{ userId: string; value: number; rank: number }[]>;
    /** When a member gave the votes that count against their hour, oldest first. */
    readonly recentVotes: (voterId: string) => Effect.Effect<Date[]>;
  }
>()("orianna/Karma") {
  static readonly layer = Layer.effect(
    Karma,
    Effect.gen(function* () {
      const db = yield* Database;
      const settings = yield* Settings;
      const guild = yield* KarmaGuild;
      const roles = yield* RoleGuild;
      const { id: guildId } = yield* CurrentGuild;
      // One change at a time, so the rules see each in turn, and act on them in order.
      const lock = yield* Semaphore.make(1);
      const stmts = statementsFor(db);

      /** Adds `amount` to the member's karma. */
      function add(tx: Transaction, userId: string, amount: number): Change {
        const { value } = tx
          .insert(karma)
          .values({ guildId, userId, value: amount })
          .onConflictDoUpdate({ target: [karma.guildId, karma.userId], set: { value: sql`${karma.value} + ${amount}` } })
          .returning({ value: karma.value })
          .get()!;
        return { userId, before: value - amount, after: value };
      }

      /** Acts on the rules that `change` crossed. A rule that fails is logged and doesn't stop the rest. */
      const applyRules = Effect.fnUntraced(function* (rules: readonly KarmaRule[], { userId, before, after }: Change) {
        for (const rule of rules) {
          const now = holds(rule, after);
          if (holds(rule, before) === now) continue;
          yield* act(rule, userId, now).pipe(
            Effect.catch((err) => Effect.logWarning(`karma: rule ${ruleName(rule)} for ${userId}: ${err.message}`)),
          );
        }
      });

      /** What a rule does once it holds for a member, or no longer does. */
      const act = Effect.fnUntraced(function* (rule: KarmaRule, userId: string, now: boolean) {
        const reason = now ? `Karma ${crossed(rule)}` : `Karma no longer ${rule.when} ${rule.value}`;
        if (rule.action === "role") {
          const roleId = rule.roleId!;
          const problem = (yield* roles.vetRoles([roleId])).get(roleId);
          if (problem) return yield* Effect.logWarning(`karma: rule ${ruleName(rule)}: can't use role ${roleId}: ${problem}`);
          return yield* now ? roles.addRole(userId, roleId, reason) : roles.removeRole(userId, roleId, reason);
        }
        if (!now) return;
        switch (rule.action) {
          case "message":
            return yield* tell(userId, rule, rule.message!);
          case "kick":
            yield* tell(userId, rule, "Because of that, you've been kicked from the server.");
            return yield* guild.kick(userId, reason);
          case "ban":
            yield* tell(userId, rule, "Because of that, you've been banned from the server.");
            return yield* guild.ban(userId, reason);
        }
      });

      /** shinpuru's DM about a rule. Members who don't take DMs miss it, which only gets logged. */
      const tell = (userId: string, rule: KarmaRule, text: string) =>
        Effect.gen(function* () {
          const name = yield* guild.name;
          const description = `Your karma in **${name}** ${crossed(rule)}.\n\n${text}`;
          yield* guild.dm(userId, { embeds: [{ description, color: ACCENT }] });
        }).pipe(Effect.catch((err) => Effect.logWarning(`karma: couldn't DM ${userId}: ${err.message}`)));

      /** Whether the member already voted on the message. */
      const voted = (messageId: string, voterId: string) =>
        stmts.voted().get(messageId, voterId) !== null;

      /** Records a vote and what it changes, unless the member voted on the message already or used up their hour. */
      function vote(config: KarmaConfig, messageId: string, voterId: string, authorId: string, value: 1 | -1) {
        return db.transaction((tx): Change[] => {
          const now = new Date();
          const given = stmts.givenVotes().get(guildId, voterId, now.getTime() - HOUR)?.n ?? 0;
          if (given >= config.votesPerHour) return [];
          const recorded = tx
            .insert(karmaVotes)
            .values({ messageId, voterId, guildId, authorId, value, votedAt: now })
            .onConflictDoNothing()
            .returning()
            .get();
          if (!recorded) return [];
          const changes = [add(tx, authorId, value)];
          if (value < 0 && config.penalty) changes.push(add(tx, voterId, -1));
          return changes;
        });
      }

      return {
        reacted: (channelId, messageId, voterId, emoji) =>
          Effect.gen(function* () {
            const config = (yield* settings.get).karma;
            if (!config) return;
            const compiled = compileKarmaConfig(config);
            if (compiled.blocklist.has(voterId)) return;
            const key = reactionKey(emoji);
            const value = !key ? 0 : compiled.upvotes.has(key) ? 1 : compiled.downvotes.has(key) ? -1 : 0;
            if (value === 0 || voted(messageId, voterId)) return;
            const author = yield* guild.author(channelId, messageId);
            if (!author || author.bot || author.id === voterId || compiled.blocklist.has(author.id)) return;
            yield* lock.withPermits(1)(
              Effect.forEach(vote(config, messageId, voterId, author.id, value), (change) =>
                applyRules(config.rules, change),
              ),
            );
          }),

        of: (userId) => Effect.sync(() => stmts.of().get(guildId, userId)?.value ?? 0),

        top: (limit) => Effect.sync(() => stmts.top().all(guildId, limit)),

        ranked: ({ limit, userIds }) =>
          Effect.sync(() => {
            if (userIds?.length === 0 || limit === 0) return [];
            if (!userIds) {
              const rows =
                limit === undefined ? stmts.rankedAll().all(guildId) : stmts.rankedTop().all(guildId, limit);
              let rank = 1;
              return rows.map((row, i) => {
                if (i > 0 && row.value !== rows[i - 1]!.value) rank = i + 1;
                return { userId: row.userId, value: row.value, rank };
              });
            }
            if (userIds.length === 1) {
              const row = stmts.rankedSingle().get(guildId, userIds[0]!);
              return row ? [row] : [];
            }
            const idsJson = JSON.stringify(userIds);
            return limit !== undefined && limit >= 0
              ? stmts.rankedSearchLimit().all(guildId, idsJson, limit)
              : stmts.rankedSearch().all(guildId, idsJson);
          }),

        recentVotes: (voterId) =>
          Effect.sync(() =>
            stmts.recentVotes().all(guildId, voterId, Date.now() - HOUR).map((row) => new Date(row.votedAt)),
          ),
      };
    }),
  );
}

interface CompiledKarmaConfig {
  readonly upvotes: ReadonlySet<string>;
  readonly downvotes: ReadonlySet<string>;
  readonly blocklist: ReadonlySet<string>;
}

const compiledKarmaConfigs = new WeakMap<KarmaConfig, CompiledKarmaConfig>();

function compileKarmaConfig(config: KarmaConfig): CompiledKarmaConfig {
  let compiled = compiledKarmaConfigs.get(config);
  if (!compiled) {
    compiled = {
      upvotes: keysOf(config.upvotes),
      downvotes: keysOf(config.downvotes),
      blocklist: new Set(config.blocklist),
    };
    compiledKarmaConfigs.set(config, compiled);
  }
  return compiled;
}

/** The keys of the emoji in a list from the settings. */
function keysOf(emoji: readonly string[]): Set<string> {
  return new Set(emoji.flatMap((e) => parseEmoji(e)?.key ?? []));
}

/** Whether karma at `value` is past the rule's. */
function holds(rule: KarmaRule, value: number): boolean {
  return rule.when === "above" ? value > rule.value : value < rule.value;
}

/** Like "rose above 10", for DMs and the audit log. */
function crossed(rule: KarmaRule): string {
  return `${rule.when === "above" ? "rose above" : "dropped below"} ${rule.value}`;
}

/** Like "above 10: role", for the log. */
function ruleName(rule: KarmaRule): string {
  return `${rule.when} ${rule.value}: ${rule.action}`;
}

/** Single-query telescoping rank CTE over the covering `(guild_id, value)` index. */
const RANKED_SEARCH_BASE = `
  deltas AS (
    SELECT
      user_id,
      value,
      CASE
        WHEN prev_val IS NULL THEN (
          SELECT COUNT(*) FROM karma k
          WHERE k.guild_id = ?1 AND k.value > matched.value AND (matched.value > 0 OR k.value != 0)
        )
        WHEN value = prev_val THEN 0
        WHEN value < 0 AND prev_val >= 0 THEN (
          SELECT COUNT(*) FROM karma k
          WHERE k.guild_id = ?1 AND k.value > matched.value AND k.value <= matched.prev_val AND k.value != 0
        )
        ELSE (
          SELECT COUNT(*) FROM karma k
          WHERE k.guild_id = ?1 AND k.value > matched.value AND k.value <= matched.prev_val
        )
      END AS delta
    FROM matched
  )
  SELECT
    user_id AS userId,
    value,
    1 + SUM(delta) OVER (ORDER BY value DESC, user_id ASC) AS rank
  FROM deltas
  ORDER BY value DESC, user_id ASC`;

const RANKED_SEARCH_SQL = `
  WITH matched AS (
    SELECT
      user_id,
      value,
      LAG(value) OVER (ORDER BY value DESC, user_id ASC) AS prev_val
    FROM karma
    WHERE guild_id = ?1
      AND user_id IN (SELECT value FROM json_each(?2))
      AND value != 0
    ORDER BY value DESC, user_id ASC
  ),${RANKED_SEARCH_BASE}`;

const RANKED_SEARCH_LIMIT_SQL = `
  WITH limited AS (
    SELECT user_id, value
    FROM karma
    WHERE guild_id = ?1
      AND user_id IN (SELECT value FROM json_each(?2))
      AND value != 0
    ORDER BY value DESC, user_id ASC
    LIMIT ?3
  ),
  matched AS (
    SELECT
      user_id,
      value,
      LAG(value) OVER (ORDER BY value DESC, user_id ASC) AS prev_val
    FROM limited
  ),${RANKED_SEARCH_BASE}`;

function makeKarmaStatements(db: DB) {
  const client = db.$client;
  const lazy = <T>(build: () => T) => {
    let stmt: T | undefined;
    return () => (stmt ??= build());
  };
  return {
    voted: lazy(() =>
      client.query<{ readonly one: number }, [string, string]>(
        "SELECT 1 AS one FROM karma_votes WHERE message_id = ?1 AND voter_id = ?2",
      ),
    ),
    of: lazy(() =>
      client.query<{ readonly value: number }, [string, string]>(
        "SELECT value FROM karma WHERE guild_id = ?1 AND user_id = ?2",
      ),
    ),
    top: lazy(() =>
      client.query<{ userId: string; value: number }, [string, number]>(
        "SELECT user_id AS userId, value FROM karma WHERE guild_id = ?1 AND value != 0 ORDER BY value DESC LIMIT ?2",
      ),
    ),
    rankedTop: lazy(() =>
      client.query<{ userId: string; value: number }, [string, number]>(
        "SELECT user_id AS userId, value FROM karma WHERE guild_id = ?1 AND value != 0 ORDER BY value DESC, user_id ASC LIMIT ?2",
      ),
    ),
    rankedAll: lazy(() =>
      client.query<{ userId: string; value: number }, [string]>(
        "SELECT user_id AS userId, value FROM karma WHERE guild_id = ?1 AND value != 0 ORDER BY value DESC, user_id ASC",
      ),
    ),
    rankedSingle: lazy(() =>
      client.query<{ userId: string; value: number; rank: number }, [string, string]>(
        `SELECT user_id AS userId, value,
          1 + (
            SELECT COUNT(*) FROM karma k
            WHERE k.guild_id = ?1 AND k.value > karma.value AND (karma.value > 0 OR k.value != 0)
          ) AS rank
        FROM karma
        WHERE guild_id = ?1 AND user_id = ?2 AND value != 0`,
      ),
    ),
    rankedSearch: lazy(() =>
      client.query<{ userId: string; value: number; rank: number }, [string, string]>(RANKED_SEARCH_SQL),
    ),
    rankedSearchLimit: lazy(() =>
      client.query<{ userId: string; value: number; rank: number }, [string, string, number]>(RANKED_SEARCH_LIMIT_SQL),
    ),
    recentVotes: lazy(() =>
      client.query<{ readonly votedAt: number }, [string, string, number]>(
        "SELECT voted_at AS votedAt FROM karma_votes WHERE guild_id = ?1 AND voter_id = ?2 AND voted_at > ?3 ORDER BY voted_at ASC",
      ),
    ),
    givenVotes: lazy(() =>
      client.query<{ readonly n: number }, [string, string, number]>(
        "SELECT COUNT(*) AS n FROM karma_votes WHERE guild_id = ?1 AND voter_id = ?2 AND voted_at > ?3",
      ),
    ),
  };
}

const karmaStatements = new WeakMap<DB, ReturnType<typeof makeKarmaStatements>>();

function statementsFor(db: DB) {
  let stmts = karmaStatements.get(db);
  if (!stmts) {
    stmts = makeKarmaStatements(db);
    karmaStatements.set(db, stmts);
  }
  return stmts;
}
