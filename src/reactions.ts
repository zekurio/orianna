import { Events } from "@fluxerjs/core";
import { Effect } from "effect";
import type { ReactionEmoji } from "./emoji.ts";
import { Fluxer, listen } from "./fluxer.ts";

/** Something that acts on reactions to its own messages and ignores the rest. */
export interface ReactionListener<E = never> {
  /** Synchronous pre-filter; when present, reactions on other messages skip spawning a fiber. */
  tracksMessage?(messageId: string): boolean;
  reactionAdded(messageId: string, userId: string, emoji: ReactionEmoji): Effect.Effect<void, E>;
  reactionRemoved(messageId: string, userId: string, emoji: ReactionEmoji): Effect.Effect<void, E>;
  /** All reactions, or all reactions of one emoji, were removed at once. */
  reactionsCleared(messageId: string, emoji?: ReactionEmoji): Effect.Effect<void, E>;
}

/**
 * Feeds reaction events to `listener` until the scope closes, skipping bots,
 * this one included. With `guildId`, only reactions in that guild.
 */
export const attachReactions = Effect.fnUntraced(function* <E>(
  listener: ReactionListener<E>,
  label: string,
  guildId?: string,
) {
  const { client } = yield* Fluxer;
  const isBot = (userId: string, bot: boolean | undefined) =>
    bot === true || userId === client.user?.id;
  const tracks = listener.tracksMessage;
  const accepts = (id: string | null | undefined, messageId: string) =>
    (guildId === undefined || id === guildId) && (!tracks || tracks(messageId));
  const failed = `${label} reaction handling`;

  yield* listen(
    Events.MessageReactionAdd,
    failed,
    (p) => listener.reactionAdded(p.messageId, p.userId, p.emoji),
    (p) => accepts(p.reaction.guildId, p.messageId) && !isBot(p.userId, p.user?.bot),
  );
  yield* listen(
    Events.MessageReactionAddMany,
    failed,
    (p) =>
      Effect.forEach(
        p.reactions.filter((r) => !isBot(r.userId, r.member?.user.bot)),
        (r) => listener.reactionAdded(p.messageId, r.userId, r.emoji),
        { discard: true },
      ),
    (p) => accepts(p.guildId, p.messageId) && p.reactions.some((r) => !isBot(r.userId, r.member?.user.bot)),
  );
  yield* listen(
    Events.MessageReactionRemove,
    failed,
    (p) => listener.reactionRemoved(p.messageId, p.userId, p.emoji),
    (p) => accepts(p.reaction.guildId, p.messageId) && !isBot(p.userId, p.user?.bot),
  );
  yield* listen(
    Events.MessageReactionRemoveAll,
    failed,
    (p) => listener.reactionsCleared(p.messageId),
    (p) => accepts(p.guildId, p.messageId),
  );
  yield* listen(
    Events.MessageReactionRemoveEmoji,
    failed,
    (p) => listener.reactionsCleared(p.messageId, p.emoji),
    (p) => accepts(p.guildId, p.messageId),
  );
});
