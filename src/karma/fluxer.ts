import { Events, Routes } from "@fluxerjs/core";
import { Effect, Layer } from "effect";
import { Fluxer, listen, orNotFound, request } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { NO_MENTIONS, sendOptions } from "../messages/fluxer.ts";
import { type Karma, KarmaGuild, type KarmaMember } from "./karma.ts";

/** How many members a search of the scoreboard looks through. Those without karma drop out after. */
const SEARCH_LIMIT = 50;
/** Bounded LRU capacity for messageId -> author lookups on popular messages. */
const AUTHOR_CACHE_MAX = 500;

type MessageAuthor = { readonly id: string; readonly bot: boolean } | null;

/** Karma through fluxer.js. */
export const FluxerKarmaGuild = Layer.effect(
  KarmaGuild,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const { id: guildId } = yield* CurrentGuild;
    const guild = request("fetching the guild", () => client.guilds.resolve(guildId));
    const authors = new Map<string, MessageAuthor>();

    const cacheAuthor = (messageId: string, author: MessageAuthor) => {
      if (authors.has(messageId)) {
        authors.delete(messageId);
      } else if (authors.size >= AUTHOR_CACHE_MAX) {
        const oldest = authors.keys().next().value;
        if (oldest !== undefined) authors.delete(oldest);
      }
      authors.set(messageId, author);
    };

    return {
      author: (channelId, messageId) =>
        Effect.suspend(() => {
          if (authors.has(messageId)) {
            const cached = authors.get(messageId)!;
            authors.delete(messageId);
            authors.set(messageId, cached);
            return Effect.succeed(cached);
          }
          return request("fetching a message", () =>
            client.rest.get<{ author: { id: string; bot?: boolean } }>(
              Routes.channelMessage(channelId, messageId),
            ),
          ).pipe(
            Effect.map((m): MessageAuthor => ({ id: m.author.id, bot: Boolean(m.author.bot) })),
            orNotFound((): MessageAuthor => null),
            Effect.tap((value) => Effect.sync(() => cacheAuthor(messageId, value))),
          );
        }),

      name: guild.pipe(Effect.map((g) => g.name)),

      dm: (userId, body) =>
        request("fetching a user", () => client.users.fetch(userId)).pipe(
          Effect.flatMap((user) => request("sending a DM", () => user.send(sendOptions(body, NO_MENTIONS)))),
          Effect.asVoid,
        ),

      kick: (userId, reason) =>
        guild.pipe(Effect.flatMap((g) => request("kicking a member", () => g.kick(userId, reason)))),

      ban: (userId, reason) =>
        guild.pipe(Effect.flatMap((g) => request("banning a member", () => g.ban(userId, { reason })))),

      members: (userIds) =>
        Effect.gen(function* () {
          const g = yield* guild;
          const found = new Map<string, KarmaMember>();
          yield* Effect.forEach(
            userIds,
            (id) =>
              request("fetching a member", () => g.members.fetch(id)).pipe(
                Effect.map((member) => {
                  found.set(id, { name: member.displayName, avatarUrl: member.displayAvatarURL({ size: 64 }) });
                }),
                orNotFound(() => undefined),
              ),
            { concurrency: 4, discard: true },
          );
          return found;
        }),

      search: (query) =>
        guild.pipe(
          Effect.flatMap((g) =>
            request("searching members", () => g.members.search({ query, limit: SEARCH_LIMIT, isBot: false })),
          ),
          Effect.map(({ members }) => members.map((m) => m.userId)),
        ),
    };
  }),
);

/** Feeds members' reactions in the guild to karma, until the scope closes. Bots don't vote. */
export const attachKarmaEvents = Effect.fnUntraced(function* (karma: Karma["Service"]) {
  const { client } = yield* Fluxer;
  const { id: guildId } = yield* CurrentGuild;
  const isBot = (userId: string, bot: boolean | undefined) => bot === true || userId === client.user?.id;
  const failed = "karma vote handling";
  yield* listen(
    Events.MessageReactionAdd,
    failed,
    (p) => karma.reacted(p.channelId, p.messageId, p.userId, p.emoji),
    (p) => p.reaction.guildId === guildId && !isBot(p.userId, p.user?.bot),
  );
  yield* listen(
    Events.MessageReactionAddMany,
    failed,
    (p) =>
      Effect.forEach(
        p.reactions.filter((r) => !isBot(r.userId, r.member?.user.bot)),
        (r) => karma.reacted(p.channelId, p.messageId, r.userId, r.emoji),
        { discard: true },
      ),
    (p) => p.guildId === guildId && p.reactions.some((r) => !isBot(r.userId, r.member?.user.bot)),
  );
});
