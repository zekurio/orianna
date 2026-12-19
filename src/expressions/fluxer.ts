import { GuildChannel, Routes } from "@fluxerjs/core";
import { Effect, Layer } from "effect";
import { Fluxer, type FluxerError, orNotFound, request } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { channelViewer } from "../permissions/fluxer.ts";
import { ExpressionGuild, ExpressionRejected } from "./proposals.ts";

/** Expressions through fluxer.js. */
export const FluxerExpressionGuild = Layer.effect(
  ExpressionGuild,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const { id: guildId } = yield* CurrentGuild;
    const guild = request("fetching the guild", () => client.guilds.resolve(guildId));

    /**
     * fluxer.js HTTP errors carry `isRetryable` (429 and 5xx). Anything else from
     * the API is final, so trying again won't help. The member only sees the
     * reply, so the refusal is logged too: a missing permission is for the
     * server's admins to fix.
     */
    const rejected = (err: FluxerError) =>
      Effect.logWarning(
        `guild ${guildId}: Fluxer refused ${err.action}` +
          (err.status === undefined ? "" : ` (HTTP ${err.status})`) +
          `: ${err.reason}`,
      ).pipe(Effect.andThen(Effect.fail(new ExpressionRejected({ message: err.reason }))));

    return {
      list: (type) =>
        Effect.gen(function* () {
          // fetchEmojis() and fetchStickers() drop `user`, who added each one.
          const route = type === "emoji" ? Routes.guildEmojis(guildId) : Routes.guildStickers(guildId);
          const items = yield* request(`listing ${type}s`, () =>
            client.rest.get<{ id: string; name: string; user?: { id: string } }[]>(route),
          );
          const botId = client.user?.id;
          return items.map((e) => ({ id: e.id, name: e.name, mine: !!botId && e.user?.id === botId }));
        }),

      voters: (channelId) =>
        Effect.gen(function* () {
          const [g, channel] = yield* Effect.all(
            [
              guild,
              request("fetching the polls channel", () => client.channels.resolve(channelId)),
            ],
            { concurrency: "unbounded" },
          );
          if (!(channel instanceof GuildChannel)) {
            return yield* Effect.die(new Error(`channel ${channelId} is not a guild channel`));
          }

          const viewable = channelViewer(channel);
          const ids: string[] = [];
          let after: string | undefined;
          for (;;) {
            const page = yield* request("listing members", () => g.members.fetch({ limit: 1000, after }));
            for (const m of page) {
              if (!m.user.bot && viewable(m)) ids.push(m.id);
            }
            if (page.length < 1000) break;
            after = page.at(-1)!.id;
          }
          return ids;
        }),

      create: (type, { name, image, description, tags, reason }) =>
        Effect.gen(function* () {
          const g = yield* guild;
          if (type === "emoji") {
            const emoji = yield* request(`adding the emoji :${name}:`, () => g.createEmoji({ name, image, reason }));
            return { id: emoji.id, mention: emoji.toString() };
          }
          const sticker = yield* request(`adding the sticker ${name}`, () =>
            g.createSticker({ name, image, description, tags, reason }),
          );
          return { id: sticker.id };
        }).pipe(Effect.catchIf((err) => err.refused, rejected)),

      remove: (type, id, reason) =>
        Effect.gen(function* () {
          const g = yield* guild;
          const expression = yield* request(`fetching the ${type}`, (): Promise<{
            delete(reason: string): Promise<void>;
          }> => (type === "emoji" ? g.fetchEmoji(id) : g.fetchSticker(id)));
          yield* request(`deleting the ${type} ${id}`, () => expression.delete(reason));
        }).pipe(
          orNotFound(() => undefined),
          Effect.catchIf((err) => err.refused, rejected),
        ),

      send: (channelId, content, notify, replyTo) =>
        request("sending a message", () =>
          client.channels.send(channelId, {
            content,
            replyTo: replyTo ? { channelId, messageId: replyTo, guildId } : undefined,
            allowedMentions: { parse: [], users: [...notify] },
          }),
        ).pipe(Effect.asVoid),
    };
  }),
);
