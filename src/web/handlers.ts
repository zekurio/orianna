import { cdnEmojiURL, type Guild, type GuildChannel, type GuildMember, Routes } from "@fluxerjs/core";
import { Cache, Cause, Context, Duration, Effect, Exit, Layer, Option, Predicate, Ref, Result } from "effect";
import { type Command, formatUsage, isGroup, mayRun, optionHelp, refuse, type UserError } from "../commands/command.ts";
import { CommandList } from "../commands/router.ts";
import { AppConfig, KARMA_DEFAULTS, SOUNDBOARD_DEFAULTS } from "../config.ts";
import { type ParsedEmoji, parseEmoji } from "../emoji.ts";
import { Fluxer, type FluxerError, logFailure, request, tagOf } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { Guilds, type GuildServices } from "../guilds.ts";
import { SCOREBOARD_SIZE } from "../karma/commands.ts";
import { HOUR, Karma, KarmaGuild, type KarmaMember } from "../karma/karma.ts";
import { disableKarma, setKarma } from "../karma/manage.ts";
import { millis, tagLogs } from "../log.ts";
import { GuildAccess, MemberPermissions, PERMISSIONS, ruleSets } from "../permissions/rules.ts";
import { Settings } from "../settings/settings.ts";
import { Audio } from "../soundboard/audio.ts";
import {
  addSound,
  disableSoundboard,
  editSound,
  playSound,
  previewSound,
  removeSound,
  setSoundboard,
  type SoundProblem,
} from "../soundboard/manage.ts";
import { type SoundSummary, Sounds } from "../soundboard/sounds.ts";
import { Voice } from "../soundboard/voice.ts";
import {
  Authentication,
  CallLog,
  type CommandInfo,
  type CommandSection,
  CurrentMember,
  type EmojiInfo,
  type GuildInfo,
  type KarmaEntry,
  type KarmaOff,
  type KarmaStanding,
  NotMember,
  Refused,
  SettingsRejected,
  SignedOut,
  type Soundboard,
  type SoundInfo,
  SoundRejected,
  WebRpcs,
} from "./rpc.ts";
import { SESSION_COOKIE, Sessions } from "./sessions.ts";

// The server side of the calls in rpc.ts. A failure a member should read is
// one of the errors in the schemas. Anything else is logged, and the app only
// learns that something went wrong, without the details. A call about a
// guild runs with that guild's services, like a command in it would.

const PROBLEM = "The bot ran into a problem. Its log says what happened.";

/** As many changes as `!settings log` shows. */
const LOG_SIZE = 30;
/** How many emoji {@link emojiInfo} remembers before it starts over. */
const EMOJI_INFO_CACHE_SIZE = 512;
/** How long a guild's custom emoji list is reused across setup/soundboard RPCs. */
const SERVER_EMOJI_TTL = Duration.seconds(30);
/** Max guilds kept in the server emoji cache. */
const SERVER_EMOJI_CACHE_CAPACITY = 256;

/** Logs why `what` failed and hands the app nothing but {@link PROBLEM}. */
const hide =
  (what: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, never, R> =>
    Effect.catchCause(effect, (cause) => logFailure(what)(cause).pipe(Effect.andThen(Effect.die(PROBLEM))));

/** The errors in the schemas, which the member reads. */
type Answer = Refused | SettingsRejected | SoundRejected;

/**
 * Answers with a UserError as {@link Refused}, and with the errors from the
 * schemas as they are, for the member to read. Hides everything else.
 */
const answer =
  (what: string) =>
  <A, E extends UserError | FluxerError | Answer, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, Extract<E, Answer> | Refused, R> =>
    effect.pipe(
      Effect.map((value) => Result.succeed<A>(value)),
      Effect.catch((err: E) => {
        if (err._tag === "FluxerError") return Effect.fail(err);
        const readable = err._tag === "UserError" ? new Refused({ message: err.message }) : (err as Extract<E, Answer>);
        return Effect.succeed(Result.fail(readable));
      }),
      hide(what),
      Effect.flatMap((result) => (Result.isSuccess(result) ? Effect.succeed(result.success) : Effect.fail(result.failure))),
    );

/**
 * A server's icon. `Guild.iconURL` always asks for a PNG, which shows an animated icon frozen
 * on its first frame. An `a_` hash marks an animated one, and the CDN serves those as GIFs.
 */
function guildIconUrl(guild: Guild): string | null {
  const url = guild.iconURL({ size: 64 });
  return url && guild.icon?.startsWith("a_") ? url.replace(/\.png(?=\?|$)/, ".gif") : url;
}

/** The guild's channels that take messages, threads aside, in the order the client lists them. */
function textChannels(channels: readonly GuildChannel[]) {
  const position = (c: GuildChannel) => c.position ?? 0;
  const categories = new Map(channels.map((c) => [c.id, position(c)]));
  // Categories first, then channels within them.
  const order = (c: GuildChannel) => [c.parentId ? (categories.get(c.parentId) ?? 0) : -1, position(c)] as const;
  return channels
    .filter((c) => c.isTextBased() && !c.isThread())
    .sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1])
    .map((c) => ({ id: c.id, name: c.name ?? c.id, nsfw: "nsfw" in c && c.nsfw === true }));
}

/** The `guildId` of a call about a guild. */
function guildIdOf(payload: unknown): string | undefined {
  const guildId = (payload as { guildId?: unknown } | null | undefined)?.guildId;
  return typeof guildId === "string" ? guildId : undefined;
}

/** Reads a single cookie from a `Cookie` header without allocating a `CookieMap`. */
export function cookieValue(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  let i = 0;
  const len = header.length;
  const nameLen = name.length;
  while (i < len) {
    while (i < len && (header.charCodeAt(i) === 32 || header.charCodeAt(i) === 9)) i++;
    const semi = header.indexOf(";", i);
    const end = semi === -1 ? len : semi;
    if (end - i > nameLen && header.charCodeAt(i + nameLen) === 61 && header.startsWith(name, i)) {
      let valStart = i + nameLen + 1;
      let valEnd = end;
      while (valEnd > valStart && (header.charCodeAt(valEnd - 1) === 32 || header.charCodeAt(valEnd - 1) === 9)) {
        valEnd--;
      }
      const raw = header.slice(valStart, valEnd);
      if (raw.includes("%")) {
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      }
      return raw;
    }
    if (semi === -1) break;
    i = semi + 1;
  }
  return undefined;
}

const OWNER = new MemberPermissions("owner", []);
const ADMINISTRATOR = new MemberPermissions("administrator", []);
const NOT_CACHED = Effect.succeed(undefined);
const SUCCEED_OWNER = Effect.succeed(OWNER);
const SUCCEED_ADMINISTRATOR = Effect.succeed(ADMINISTRATOR);

/**
 * Computes a member's permissions synchronously when both guild and member are
 * hydrated in the gateway cache, matching `FluxerGuildAccess.permissionsOf`
 * without spawning async `request()` pipelines. Returns undefined on cache miss.
 */
function cachedPermissionsOf<R>(
  guild: Guild | undefined,
  userId: string,
  settings: Effect.Effect<{ readonly permissions: Parameters<typeof ruleSets>[0] }, never, R>,
): Effect.Effect<MemberPermissions | undefined, never, R> {
  if (!guild || guild.partial) return NOT_CACHED;
  if (guild.ownerId === userId) return SUCCEED_OWNER;
  const member = guild.members.get(userId);
  if (!member || member.user.partial) return NOT_CACHED;
  // fluxer.js works the permissions out from the roles on every read.
  const permissions = member.permissions;
  if (permissions.has("Administrator")) return SUCCEED_ADMINISTRATOR;
  const manageExpressions = permissions.has("ManageExpressions");
  const roles = guild.roles;
  const roleIds = member.roles.roleIds.filter((id) => id !== guild.id);
  if (roleIds.length > 1) {
    roleIds.sort((a, b) => (roles.get(a)?.position ?? 0) - (roles.get(b)?.position ?? 0));
  }
  return Effect.map(settings, (settings) =>
    new MemberPermissions(null, ruleSets(settings.permissions, { roleIds, manageExpressions })),
  );
}

/**
 * Finds who's signed in by the session cookie, and for a call about a guild,
 * checks they're a member of it.
 */
export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const sessions = yield* Sessions;
    const guilds = yield* Guilds;

    const signedOut = Effect.fail(new SignedOut());
    const notMember = Effect.fail(new NotMember());

    /** The member's permissions in the guild, undefined when they aren't in it. */
    const permissionsIn = (userId: string, guildId: string, context: Context.Context<GuildServices>) =>
      Effect.flatMap(
        cachedPermissionsOf(client.guilds.get(guildId), userId, Context.get(context, Settings).get),
        (cached): Effect.Effect<MemberPermissions | undefined, FluxerError> =>
          cached
            ? Effect.succeed(cached)
            : Context.get(context, GuildAccess)
                .permissionsOf(userId)
                .pipe(Effect.catchTag("UserError", () => NOT_CACHED)),
      );

    return (effect, { headers, payload }) => {
      // Headers keep their names in lowercase.
      const token = cookieValue(headers.cookie, SESSION_COOKIE);
      if (!token) return signedOut;
      return Effect.flatMap(sessions.find(token), (userId) => {
        if (!userId) return signedOut;

        const guildId = guildIdOf(payload);
        if (guildId === undefined) return Effect.provideService(effect, CurrentMember, { userId, guild: undefined });

        if (!client.guilds.has(guildId)) return notMember;
        return guilds.context(guildId).pipe(
          Effect.flatMap((context) =>
            Effect.map(permissionsIn(userId, guildId, context), (permissions) =>
              permissions ? { context, permissions } : undefined,
            ),
          ),
          hide("checking who's signed in"),
          Effect.flatMap((checked) =>
            checked
              ? Effect.provideService(effect, CurrentMember, {
                  userId,
                  guild: {
                    id: guildId,
                    admin: checked.permissions.bypass !== null,
                    permissions: checked.permissions,
                    context: checked.context,
                  },
                })
              : notMember,
          ),
        );
      });
    };
  }),
);

/**
 * Logs each call by name, with its guild, what came of it and how long it
 * took. What went wrong in a call that failed is logged where it failed;
 * `RpcServer` encodes the answer once after this and reports any encoding
 * defect itself.
 */
export const CallLogLive = Layer.effect(
  CallLog,
  Effect.gen(function* () {
    const config = yield* Effect.serviceOption(AppConfig);
    const logLevel = Option.isSome(config) ? config.value.logLevel : "info";
    if (logLevel === "warn" || logLevel === "error") {
      return (effect) => effect;
    }
    return (effect, { rpc, payload }) => {
      const guildId = guildIdOf(payload);
      const call = guildId === undefined ? rpc._tag : `${rpc._tag} in guild ${guildId}`;
      return effect.pipe(
        Effect.exit,
        Effect.timed,
        Effect.flatMap(([duration, exit]) =>
          Effect.logInfo(`${call}: ${outcomeOf(exit)} in ${millis(duration)}`).pipe(Effect.andThen(exit)),
        ),
        tagLogs("rpc"),
      );
    };
  }),
);

/** `ok`, the error the app gets, like `Refused`, or `failed`. */
function outcomeOf(exit: Exit.Exit<unknown, unknown>): string {
  if (Exit.isSuccess(exit)) return "ok";
  if (Cause.hasInterruptsOnly(exit.cause)) return "interrupted";
  const error = Option.getOrUndefined(Exit.findErrorOption(exit));
  return Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag) ? error._tag : "failed";
}

export const HandlersLive = WebRpcs.toLayer(
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const guilds = yield* Guilds;
    const commandList = yield* CommandList;
    // Every guild shares the bot's voice connection and ffmpeg.
    const voice = yield* Voice;
    const audio = yield* Audio;
    const emojiUrl = (id: string, animated: boolean) =>
      cdnEmojiURL(id, animated, { mediaBase: client.instance.endpoints.media });
    /** The picture of a custom emoji, null for a Unicode one. */
    const customEmojiUrl = (emoji: ParsedEmoji | undefined) =>
      emoji && /^\d+$/.test(emoji.key) ? emojiUrl(emoji.key, emoji.text.startsWith("<a:")) : null;
    /** The guild's custom emoji, for the emoji pickers; cached briefly and deduped in-flight. */
    const emojiCache = yield* Cache.makeWith(
      (guildId: string) =>
        request("listing emojis", () =>
          client.rest.get<{ id: string; name: string; animated?: boolean }[]>(Routes.guildEmojis(guildId)),
        ).pipe(
          Effect.map((list) =>
            list.map((e) => ({
              text: `<${e.animated ? "a" : ""}:${e.name}:${e.id}>`,
              name: e.name,
              url: emojiUrl(e.id, e.animated === true),
            })),
          ),
        ),
      {
        capacity: SERVER_EMOJI_CACHE_CAPACITY,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? SERVER_EMOJI_TTL : Duration.zero),
      },
    );
    const serverEmojis = (guildId: string) => Cache.get(emojiCache, guildId);

    /** Synchronous fast-path for hydrated guilds before falling back to Fluxer resolve. */
    const resolveGuild = (guildId: string) => {
      const cached = client.guilds.get(guildId);
      return cached && !cached.partial
        ? Effect.succeed(cached)
        : request("fetching the guild", () => client.guilds.resolve(guildId));
    };

    /** Synchronous fast-path for cached full users before falling back to Fluxer REST. */
    const resolveUser = (userId: string) => {
      const cached = client.users.get(userId);
      return cached && !cached.partial
        ? Effect.succeed(cached)
        : request("fetching a user", () => client.users.fetch(userId));
    };

    /** Live gateway-synced roles when the guild is hydrated, else REST. */
    const guildRoles = (fluxerGuild: Guild) =>
      !fluxerGuild.partial && fluxerGuild.roles.size > 0
        ? Effect.succeed([...fluxerGuild.roles.values()])
        : request("fetching roles", () => fluxerGuild.fetchRoles());

    /** Live gateway-synced channels when the guild is hydrated, else REST. */
    const guildChannels = (fluxerGuild: Guild) =>
      !fluxerGuild.partial && fluxerGuild.channels.size > 0
        ? Effect.succeed([...fluxerGuild.channels.values()])
        : request("listing channels", () => fluxerGuild.fetchChannels());

    /**
     * Members' pictures, until they change one. Working one out is a BigInt
     * division for members without a picture, and the scoreboard and the
     * soundboard ask for the same ones on every call.
     */
    const avatars = new WeakMap<GuildMember, { member: string | null; user: string | null; url: string }>();
    const avatarOf = (member: GuildMember): string => {
      const known = avatars.get(member);
      if (known && known.member === member.avatar && known.user === member.user.avatar) return known.url;
      const url = member.displayAvatarURL({ size: 64 });
      avatars.set(member, { member: member.avatar, user: member.user.avatar, url });
      return url;
    };

    /**
     * Resolves guild members from the local gateway cache synchronously and
     * only calls `KarmaGuild.members` for IDs not cached (or partial).
     */
    const guildMembers = Effect.fnUntraced(function* (guildId: string, userIds: Iterable<string>) {
      const found = new Map<string, KarmaMember>();
      const g = client.guilds.get(guildId);
      let missing: string[] | undefined;
      for (const id of userIds) {
        if (found.has(id)) continue;
        const cached = g?.members.get(id);
        if (cached && !cached.user.partial) {
          found.set(id, { name: cached.displayName, avatarUrl: avatarOf(cached) });
        } else {
          (missing ??= []).push(id);
        }
      }
      if (missing && missing.length > 0) {
        const fetched = yield* (yield* KarmaGuild).members(missing);
        for (const [id, info] of fetched) found.set(id, info);
      }
      return found;
    });

    /** Cached formatted metadata per registered `Command` object (immutable once set). */
    const commandInfoCache = new WeakMap<Command, CommandInfo>();
    const commandInfoOf = (path: string, c: Command): CommandInfo => {
      const cached = commandInfoCache.get(c);
      if (cached && cached.name === path) return cached;
      const built: CommandInfo = {
        name: path,
        description: c.description,
        details: c.details ?? null,
        usage: formatUsage(c.options),
        // In the order CommandInfo lists the fields, since it goes out as it is.
        options: optionHelp(c.options).map(({ name, description, usage }) => ({ name, description, usage })),
        permission: c.permission ?? null,
        adminOnly: c.adminOnly === true,
      };
      commandInfoCache.set(c, built);
      return built;
    };

    const currentMember = Effect.service(CurrentMember);
    const noGuild = () => Effect.die(new Error("a call about a guild came without its guildId"));

    /** Runs a call about a guild with the guild's services. */
    const inGuild = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.flatMap(currentMember, ({ guild }) =>
        guild ? Effect.provideContext(effect, guild.context) : noGuild(),
      );

    /** Each guild's services with voice and audio, which the bot shares between guilds. */
    const soundboardContexts = new WeakMap<
      Context.Context<GuildServices>,
      Context.Context<GuildServices | Voice | Audio>
    >();
    const soundboardContext = (context: Context.Context<GuildServices>) => {
      let found = soundboardContexts.get(context);
      if (!found) {
        found = Context.add(Context.add(context, Voice, voice), Audio, audio);
        soundboardContexts.set(context, found);
      }
      return found;
    };

    /** Runs a soundboard call with the guild's services, and with voice and audio. */
    const inSoundboard = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.flatMap(currentMember, ({ guild }) =>
        guild ? Effect.provideContext(effect, soundboardContext(guild.context)) : noGuild(),
      );

    /** The member and the guild a call is about. */
    const member = Effect.flatMap(currentMember, ({ userId, guild }) =>
      guild
        ? Effect.succeed({ userId, guildId: guild.id, admin: guild.admin, permissions: guild.permissions })
        : noGuild(),
    );

    /** Refuses members who may not change the bot settings, as `!settings` does. */
    const mayAdmin = Effect.gen(function* () {
      const { userId, admin } = yield* member;
      if (!admin) {
        return yield* new Refused({
          message: "Only the server owner and members with Administrator may change the bot settings.",
        });
      }
      return userId;
    });

    /** Turns settings that don't validate into the problems the app shows next to each field. */
    const rejected = (err: { problems: readonly string[] }) => new SettingsRejected({ problems: [...err.problems] });

    /** Turns a sound's problem into the field and message the form marks. */
    const soundRejected = (err: SoundProblem) => new SoundRejected({ field: err.field, message: err.message });

    /** Refuses members without `karma.config`. */
    const mayConfigKarma = Effect.gen(function* () {
      const { userId, permissions } = yield* member;
      if (!permissions.has("karma.config")) {
        return yield* new Refused({ message: "Changing karma takes the karma.config permission." });
      }
      return userId;
    });

    /** Emoji the app was sent, which the same sounds and karma settings send again and again. */
    const emojiInfos = new Map<string, EmojiInfo>();
    /** An emoji from the settings, as the app draws it. */
    const emojiInfo = (text: string): EmojiInfo => {
      let info = emojiInfos.get(text);
      if (info) return info;
      const emoji = parseEmoji(text);
      info = { emoji: emoji?.text ?? text, url: customEmojiUrl(emoji) };
      if (emojiInfos.size >= EMOJI_INFO_CACHE_SIZE) emojiInfos.clear();
      emojiInfos.set(text, info);
      return info;
    };

    /** The members who added these sounds and are still in the server, by ID. */
    const addersOf = Effect.fnUntraced(function* (guildId: string, sounds: readonly SoundSummary[]) {
      const ids = new Set<string>();
      for (let i = 0; i < sounds.length; i++) ids.add(sounds[i]!.addedBy);
      return yield* guildMembers(guildId, ids);
    });

    /** A sound as the app lists it, with the name of who added it. */
    const soundInfo = (
      sound: SoundSummary,
      adders: ReadonlyMap<string, { readonly name: string }>,
      editable: boolean,
    ): SoundInfo => ({
      id: sound.id,
      name: sound.name,
      emoji: sound.emoji === null ? null : emojiInfo(sound.emoji),
      durationMs: sound.durationMs,
      peaks: sound.peaks,
      plays: sound.plays,
      addedBy: { id: sound.addedBy, name: adders.get(sound.addedBy)?.name ?? null },
      addedAt: sound.addedAt.getTime(),
      editable,
    });

    /** The guild as the session lists it, when the user is a member of it. */
    const sharedGuild = (userId: string, guildId: string) =>
      guilds.context(guildId).pipe(
        Effect.flatMap((context) => guildInfo(userId, guildId).pipe(Effect.provideContext(context))),
        // Not a member: not one to show.
        Effect.catchTag("UserError", () => Effect.succeed(undefined)),
      );

    const guildInfo = (userId: string, guildId: string) =>
      Effect.gen(function* () {
        const guild = yield* resolveGuild(guildId);
        const cachedPerms = yield* cachedPermissionsOf(guild, userId, Settings.current);
        const permissions = cachedPerms ?? (yield* (yield* GuildAccess).permissionsOf(userId));
        const { prefix } = yield* Settings.current;
        const info: GuildInfo = {
          id: guild.id,
          name: guild.name,
          iconUrl: guildIconUrl(guild),
          admin: permissions.bypass !== null,
          configKarma: permissions.has("karma.config"),
          manageSoundboard: permissions.has("soundboard.manage"),
          prefix,
        };
        return info;
      });

    /** Scoreboard rows with the members' names and pictures. Members who left drop out. */
    const named = Effect.fnUntraced(function* (rows: readonly { userId: string; value: number; rank: number }[]) {
      if (rows.length === 0) return [];
      const { id: guildId } = yield* CurrentGuild;
      const members = yield* guildMembers(guildId, rows.map((r) => r.userId));
      const entries: KarmaEntry[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        const found = members.get(row.userId);
        // In the order KarmaEntry lists the fields, since it goes out as it is.
        if (found) {
          const { rank, userId, value } = row;
          entries.push({ rank, userId, name: found.name, avatarUrl: found.avatarUrl, value });
        }
      }
      return entries;
    });

    /** The member's karma in the current guild. Fails with a UserError for a non-member. */
    const standingIn = (userId: string, guildId: string) =>
      Effect.gen(function* () {
        const fluxerGuild = yield* resolveGuild(guildId);
        const cachedMember = fluxerGuild.ownerId === userId || (() => {
          const m = fluxerGuild.members.get(userId);
          return m !== undefined && !m.user.partial;
        })();
        if (!cachedMember) yield* (yield* GuildAccess).permissionsOf(userId);
        const { karma: config } = yield* Settings.current;
        const karma = yield* Karma;
        const guild = { id: fluxerGuild.id, name: fluxerGuild.name, iconUrl: guildIconUrl(fluxerGuild) };
        const own = yield* karma.of(userId);
        if (!config) {
          const off: KarmaOff = { guild, own, off: true };
          return off;
        }
        const [ranked] = own === 0 ? [] : yield* karma.ranked({ userIds: [userId] });
        const recent = yield* karma.recentVotes(userId);
        const votesLeft = Math.max(0, config.votesPerHour - recent.length);
        // A vote comes back once enough of the recent ones are an hour old to drop under the limit.
        const freedBy = recent[recent.length - config.votesPerHour];
        const standing: KarmaStanding = {
          guild,
          own,
          rank: ranked?.rank ?? null,
          upvotes: config.upvotes.map(emojiInfo),
          downvotes: config.downvotes.map(emojiInfo),
          votesPerHour: config.votesPerHour,
          votesLeft,
          nextVoteAt: votesLeft === 0 && freedBy ? freedBy.getTime() + HOUR : null,
          blocked: config.blocklist.includes(userId),
          penalty: config.penalty,
        };
        return standing;
      });

    return {
      session: () =>
        Effect.gen(function* () {
          const { userId } = yield* CurrentMember;
          const guildIds = yield* guilds.ids;
          const [user, shared] = yield* Effect.all(
            [
              resolveUser(userId),
              Effect.forEach(
                guildIds,
                (guildId) =>
                  sharedGuild(userId, guildId).pipe(
                    Effect.catch((err) =>
                      Effect.logWarning(`guild ${guildId}: couldn't check membership: ${err.message}`).pipe(
                        Effect.as(undefined),
                      ),
                    ),
                  ),
                { concurrency: 4 },
              ),
            ],
            { concurrency: "unbounded" },
          );
          return {
            guilds: shared
              .filter((g): g is GuildInfo => g !== undefined)
              .sort((a, b) => a.name.localeCompare(b.name)),
            user: {
              id: user.id,
              name: user.globalName ?? user.username,
              tag: tagOf(user),
              avatarUrl: user.displayAvatarURL({ size: 64 }),
            },
            emojiImages: `${client.instance.endpoints.static_cdn.replace(/\/+$/, "")}/emoji`,
          };
        }).pipe(hide("loading the session")),

      adminSetup: () =>
        inGuild(
          Effect.gen(function* () {
            yield* mayAdmin;
            const { id: guildId } = yield* CurrentGuild;
            const fluxerGuild = yield* resolveGuild(guildId);
            // Side by side only when the roles and channels have to be fetched;
            // otherwise the emoji are the only thing that may wait.
            const live = !fluxerGuild.partial && fluxerGuild.roles.size > 0 && fluxerGuild.channels.size > 0;
            const [roles, channels, emojis, settings] = yield* Effect.all(
              [guildRoles(fluxerGuild), guildChannels(fluxerGuild), serverEmojis(guildId), Settings.current],
              { concurrency: live ? 1 : "unbounded" },
            );
            return {
              settings,
              channels: textChannels(channels),
              roles: roles
                .filter((r) => r.id !== guildId)
                .sort((a, b) => b.position - a.position)
                .map(({ id, name, color }) => ({ id, name, color })),
              emojis,
              permissions: [...PERMISSIONS],
            };
          }),
        ).pipe(answer("loading the bot settings")),

      saveSettings: ({ sections }) =>
        inGuild(
          Effect.gen(function* () {
            const userId = yield* mayAdmin;
            return yield* (yield* Settings)
              .update((current) => {
                const next: Record<string, unknown> = { ...current };
                for (const [key, value] of Object.entries(sections)) {
                  if (value === null) delete next[key];
                  else next[key] = value;
                }
                return Effect.succeed(next);
              }, userId)
              .pipe(Effect.catchTag("InvalidSettings", (err) => Effect.fail(rejected(err))));
          }),
        ).pipe(answer("saving the bot settings")),

      importSettings: ({ document }) =>
        inGuild(
          Effect.gen(function* () {
            const userId = yield* mayAdmin;
            return yield* (yield* Settings).replace(document, userId).pipe(Effect.catchTag("InvalidSettings", (err) => Effect.fail(rejected(err))));
          }),
        ).pipe(answer("importing the bot settings")),

      settingsLog: () =>
        inGuild(
          Effect.gen(function* () {
            yield* mayAdmin;
            const changes = yield* (yield* Settings).history(LOG_SIZE);
            const names = new Map<string, string>();
            const uncached: string[] = [];
            for (const c of changes) {
              const id = c.changedBy;
              if (!id || names.has(id)) continue;
              const cached = client.users.get(id);
              if (cached && !cached.partial) {
                names.set(id, cached.globalName ?? cached.username);
              } else {
                uncached.push(id);
              }
            }
            if (uncached.length > 0) {
              yield* Effect.forEach(
                new Set(uncached),
                (id) =>
                  request("fetching a user", () => client.users.fetch(id)).pipe(
                    Effect.map((user) => {
                      names.set(id, user.globalName ?? user.username);
                    }),
                    Effect.ignore,
                  ),
                { concurrency: 4, discard: true },
              );
            }
            return changes.map((c) => ({
              at: c.changedAt.getTime(),
              by: c.changedBy ? { id: c.changedBy, name: names.get(c.changedBy) ?? null } : null,
              source: c.source,
              sections: c.sections,
            }));
          }),
        ).pipe(answer("loading the settings log")),

      commands: () =>
        Effect.gen(function* () {
          const { guildId, permissions } = yield* member;
          const general: CommandInfo[] = [];
          // By title. A group and the commands that name it as their section share one.
          const features = new Map<string, CommandInfo[]>();
          const feature = (title: string) => {
            let commands = features.get(title);
            if (!commands) features.set(title, (commands = []));
            return commands;
          };
          const entries = (yield* Ref.get(commandList)).get(guildId);
          if (entries) {
            for (const entry of entries.values()) {
              if (!isGroup(entry)) {
                if (!mayRun(entry, permissions)) continue;
                (entry.section === undefined ? general : feature(entry.section)).push(commandInfoOf(entry.name, entry));
                continue;
              }
              const commands: CommandInfo[] = [];
              if (entry.default && mayRun(entry.default, permissions)) {
                commands.push(commandInfoOf(entry.name, entry.default));
              }
              for (let i = 0; i < entry.subcommands.length; i++) {
                const sub = entry.subcommands[i]!;
                if (mayRun(sub, permissions)) commands.push(commandInfoOf(`${entry.name} ${sub.name}`, sub));
              }
              if (commands.length === 0) continue;
              feature(entry.name[0]!.toUpperCase() + entry.name.slice(1)).push(...commands);
            }
          }
          // General first, then the features by name, then the ones only admins
          // may run anything in, like the settings.
          const adminOnly = (s: { commands: readonly CommandInfo[] }) => s.commands.every((c) => c.adminOnly);
          const sections: CommandSection[] = [...features]
            .map(([title, commands]) => ({ title, commands }))
            .sort((a, b) => Number(adminOnly(a)) - Number(adminOnly(b)) || a.title.localeCompare(b.title));
          return general.length > 0 ? [{ title: "General", commands: general }, ...sections] : sections;
        }).pipe(hide("listing the commands")),

      karma: () =>
        inGuild(
          Effect.gen(function* () {
            if (!(yield* Settings.current).karma) return null;
            return { top: yield* named(yield* (yield* Karma).ranked({ limit: SCOREBOARD_SIZE })) };
          }),
        ).pipe(hide("loading karma")),

      karmaSearch: ({ query }) =>
        inGuild(
          Effect.gen(function* () {
            const trimmed = query.trim();
            if (!trimmed || !(yield* Settings.current).karma) return [];
            const userIds = yield* (yield* KarmaGuild).search(trimmed);
            return yield* named(yield* (yield* Karma).ranked({ userIds }));
          }),
        ).pipe(hide("searching karma")),

      myKarma: () =>
        Effect.gen(function* () {
          const { userId } = yield* CurrentMember;
          const standings = yield* Effect.forEach(
            yield* guilds.ids,
            (guildId) =>
              guilds.context(guildId).pipe(
                Effect.flatMap((context) => standingIn(userId, guildId).pipe(Effect.provideContext(context))),
                // Not a member: not one to show.
                Effect.catchTag("UserError", () => Effect.succeed(undefined)),
                Effect.catch((err) =>
                  Effect.logWarning(`guild ${guildId}: couldn't load karma: ${err.message}`).pipe(Effect.as(undefined)),
                ),
              ),
            { concurrency: 4 },
          );
          return standings
            .filter((s): s is KarmaStanding | KarmaOff => s !== undefined)
            .sort((a, b) => a.guild.name.localeCompare(b.guild.name));
        }).pipe(hide("loading your karma")),

      karmaSetup: () =>
        inGuild(
          Effect.gen(function* () {
            yield* mayConfigKarma;
            const { id: guildId } = yield* CurrentGuild;
            const settings = yield* Settings.current;
            const config = settings.karma ?? KARMA_DEFAULTS;
            const fluxerGuild = yield* resolveGuild(guildId);
            const [roles, blocked, emojis] = yield* Effect.all(
              [
                guildRoles(fluxerGuild),
                config.blocklist.length > 0
                  ? guildMembers(guildId, config.blocklist)
                  : Effect.succeed(new Map<string, { readonly name: string }>()),
                serverEmojis(guildId),
              ],
              { concurrency: "unbounded" },
            );
            return {
              on: settings.karma !== undefined,
              config,
              blocked: Object.fromEntries([...blocked].map(([id, { name }]) => [id, name])),
              roles: roles
                .filter((r) => r.id !== guildId)
                .sort((a, b) => b.position - a.position)
                .map(({ id, name }) => ({ id, name })),
              emojis,
            };
          }),
        ).pipe(answer("loading the karma settings")),

      setKarma: ({ karma }) =>
        inGuild(
          Effect.gen(function* () {
            const userId = yield* mayConfigKarma;
            yield* setKarma(karma, userId).pipe(Effect.catchTag("InvalidSettings", (err) => Effect.fail(rejected(err))));
          }),
        ).pipe(answer("setting karma")),

      disableKarma: () =>
        inGuild(
          Effect.gen(function* () {
            const userId = yield* mayConfigKarma;
            yield* disableKarma(userId);
          }),
        ).pipe(answer("disabling karma")),

      soundboard: () =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, guildId, permissions } = yield* member;
            const config = (yield* Settings.current).soundboard;
            const canAdd = permissions.has("soundboard.add");
            const canManage = permissions.has("soundboard.manage");
            const sounds = config ? yield* (yield* Sounds).list : [];
            const needAdders = sounds.length > 0;
            const needEmojis = canAdd || canManage;
            // Only both together are worth running side by side.
            const [adders, emojis] =
              needAdders && needEmojis
                ? yield* Effect.all([addersOf(guildId, sounds), serverEmojis(guildId)], { concurrency: "unbounded" })
                : [
                    needAdders ? yield* addersOf(guildId, sounds) : new Map<string, { readonly name: string }>(),
                    needEmojis ? yield* serverEmojis(guildId) : [],
                  ];
            const soundboard: Soundboard = {
              on: config !== undefined,
              config: config ?? SOUNDBOARD_DEFAULTS,
              sounds: sounds.map((sound) =>
                soundInfo(sound, adders, (sound.addedBy === userId && canAdd) || canManage),
              ),
              canPlay: permissions.has("soundboard.play"),
              canAdd,
              canManage,
              emojis,
            };
            return soundboard;
          }),
        ).pipe(hide("loading the soundboard")),

      soundboardVoice: () =>
        Effect.gen(function* () {
          const { userId, guildId } = yield* member;
          return {
            voice: yield* voice.channelOf(guildId, userId),
            playing: yield* voice.playing(guildId),
          };
        }).pipe(hide("checking who's in voice")),

      playSound: ({ id }) =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, permissions } = yield* member;
            const sound = yield* (yield* Sounds).byId(id);
            if (!sound) return yield* refuse("There's no such sound.");
            yield* playSound(userId, sound, permissions);
          }),
        ).pipe(answer("playing a sound")),

      previewSound: ({ file }) =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, permissions } = yield* member;
            return yield* previewSound(userId, file, permissions).pipe(
              Effect.catchTag("SoundProblem", (err) => Effect.fail(soundRejected(err))),
            );
          }),
        ).pipe(answer("previewing a sound")),

      addSound: ({ name, emoji, file, startMs, endMs, volume, fadeInMs, fadeOutMs, trimSilence, normalize }) =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, guildId, permissions } = yield* member;
            const { sound } = yield* addSound(
              userId,
              {
                name,
                emoji,
                file,
                startMs,
                endMs,
                volume,
                fadeInMs,
                fadeOutMs,
                trimSilence,
                normalize,
              },
              permissions,
            ).pipe(Effect.catchTag("SoundProblem", (err) => Effect.fail(soundRejected(err))));
            // They may change what they just added.
            return soundInfo(sound, yield* addersOf(guildId, [sound]), true);
          }),
        ).pipe(answer("adding a sound")),

      editSound: ({ id, name, emoji, audio: audioEdit }) =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, guildId, permissions } = yield* member;
            const sound = yield* editSound(userId, id, { name, emoji, audio: audioEdit }, permissions).pipe(
              Effect.catchTag("SoundProblem", (err) => Effect.fail(soundRejected(err))),
            );
            // It's theirs or they manage the soundboard, or they couldn't have changed it.
            return soundInfo(sound, yield* addersOf(guildId, [sound]), true);
          }),
        ).pipe(answer("changing a sound")),

      removeSound: ({ id }) =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, permissions } = yield* member;
            yield* removeSound(userId, id, permissions);
          }),
        ).pipe(answer("removing a sound")),

      setSoundboard: ({ soundboard: config }) =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, permissions } = yield* member;
            yield* setSoundboard(config, userId, permissions).pipe(
              Effect.catchTag("InvalidSettings", (err) => Effect.fail(rejected(err))),
            );
          }),
        ).pipe(answer("setting the soundboard")),

      disableSoundboard: () =>
        inSoundboard(
          Effect.gen(function* () {
            const { userId, permissions } = yield* member;
            yield* disableSoundboard(userId, permissions);
          }),
        ).pipe(answer("disabling the soundboard")),
    };
  }),
);
