import { Events } from "@fluxerjs/core";
import { Effect, Layer } from "effect";
import {
  clearMessageReaction,
  editMessage,
  Fluxer,
  listen,
  reactionUsers,
  reactToMessage,
  removeMessageReaction,
  request,
} from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { EVERYONE_MENTIONS, NO_MENTIONS, sendOptions } from "../messages/fluxer.ts";
import { CommunityPollChat, type CommunityPolls } from "./community.ts";
import { PollTransport } from "./transport.ts";

/** Polls through fluxer.js, for every guild. */
export const FluxerPollTransport = Layer.effect(
  PollTransport,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    return {
      post: (channelId, body, options = {}) =>
        request("posting a poll", () =>
          client.channels.send(channelId, {
            ...sendOptions(body, options.everyone ? EVERYONE_MENTIONS : NO_MENTIONS),
            files: options.files?.map((f) => ({ name: f.name, data: f.data })),
          }),
        ).pipe(Effect.map((m) => m.id)),

      edit: (channelId, messageId, body) => editMessage(client, channelId, messageId, body, "editing a poll"),

      react: (channelId, messageId, emoji) => reactToMessage(client, channelId, messageId, emoji),

      removeReaction: (channelId, messageId, emoji, userId) =>
        removeMessageReaction(client, channelId, messageId, emoji, userId),

      reactionUsers: (channelId, messageId, emoji) => reactionUsers(client, channelId, messageId, emoji),
    };
  }),
);

/** Community polls of the current guild through fluxer.js, on top of the poll transport. */
export const FluxerCommunityPollChat = Layer.effect(
  CommunityPollChat,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const { id: guildId } = yield* CurrentGuild;
    const transport = yield* PollTransport;
    return {
      react: transport.react,
      removeReaction: transport.removeReaction,
      reactionUsers: transport.reactionUsers,

      reply: (channelId, messageId, content, notify) =>
        request("replying to a poll", () =>
          client.channels.send(channelId, {
            content,
            replyTo: { channelId, messageId, guildId },
            allowedMentions: { parse: [], users: [...notify] },
          }),
        ).pipe(Effect.asVoid),

      clearReaction: (channelId, messageId, emoji) =>
        clearMessageReaction(client, channelId, messageId, emoji),

      emojiIds: Effect.gen(function* () {
        const guild = yield* request("fetching the guild", () => client.guilds.resolve(guildId));
        const emojis = yield* request("listing emojis", () => guild.fetchEmojis());
        return emojis.map((e) => e.id);
      }),

      /** The same link the Fluxer app copies for a message. */
      messageLink: (channelId, messageId) => {
        const webapp = client.instance.endpoints.webapp.replace(/\/+$/, "");
        return `${webapp}/channels/${guildId}/${channelId}/${messageId}`;
      },
    };
  }),
);

/** Calls off community polls whose message is deleted, until the scope closes. */
export const attachPollMessageDeletes = Effect.fnUntraced(function* (community: CommunityPolls) {
  const { id: guildId } = yield* CurrentGuild;
  const failed = "poll message delete handling";
  yield* listen(
    Events.MessageDelete,
    failed,
    (message) => community.messageDeleted(message.id),
    (message) => message.guildId === guildId,
  );
  yield* listen(
    Events.MessageDeleteBulk,
    failed,
    (p) => Effect.forEach(p.ids, (id) => community.messageDeleted(id), { discard: true }),
    (p) => p.guildId === guildId,
  );
});
