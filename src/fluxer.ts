import { Client, type ClientEventName, type ClientEvents, EmbedBuilder, Routes } from "@fluxerjs/core";
import { Cause, Context, Data, Effect, Exit, FiberSet, Layer, Option, Redacted, type Scope } from "effect";
import { AppConfig, readToken } from "./config.ts";
import { parseEmoji } from "./emoji.ts";
import { fluxerLogger, millis, tagLogs } from "./log.ts";
import type { MessageBody } from "./messages/body.ts";
import { editOptions, NO_MENTIONS } from "./messages/fluxer.ts";

// Every call into fluxer.js goes through `request`, so failures arrive as a
// FluxerError instead of a rejected promise. fluxer.js already waits out rate
// limits and retries idempotent requests, so nothing here retries on top.

/** A request to Fluxer failed. */
export class FluxerError extends Data.TaggedError("FluxerError")<{
  /** What the bot was doing, e.g. "posting a poll". */
  readonly action: string;
  readonly cause: unknown;
}> {
  /** The HTTP status, when Fluxer answered. */
  get status(): number | undefined {
    const { statusCode } = (this.cause ?? {}) as { statusCode?: unknown };
    return typeof statusCode === "number" ? statusCode : undefined;
  }

  /** fluxer.js reports a 404 as `*_NOT_FOUND`; raw REST calls carry the API's `UNKNOWN_*`. */
  get notFound(): boolean {
    if (this.status === 404) return true;
    const { code } = (this.cause ?? {}) as { code?: unknown };
    return typeof code === "string" && (code.endsWith("_NOT_FOUND") || code.startsWith("UNKNOWN_"));
  }

  /**
   * fluxer.js HTTP errors carry `isRetryable` (429 and 5xx). Anything else from
   * the API is final; network errors have no flag and may work next time.
   */
  get refused(): boolean {
    return (this.cause as { isRetryable?: unknown } | undefined)?.isRetryable === false;
  }

  /** What went wrong, without the action. */
  get reason(): string {
    return this.cause instanceof Error ? this.cause.message : String(this.cause);
  }

  override get message(): string {
    return `${this.action}: ${this.reason}`;
  }
}

/**
 * Runs a fluxer.js call, turning a rejection into a FluxerError. At the
 * `debug` log level it logs how the call went and how long it took.
 */
export function request<A>(action: string, call: () => Promise<A>): Effect.Effect<A, FluxerError> {
  return Effect.tryPromise({ try: call, catch: (cause) => new FluxerError({ action, cause }) }).pipe(
    Effect.exit,
    Effect.timed,
    Effect.flatMap(([duration, exit]) => {
      const took = millis(duration);
      const outcome = Exit.isSuccess(exit)
        ? took
        : Option.match(Exit.findErrorOption(exit), {
            onNone: () => `interrupted after ${took}`,
            onSome: (err) => `failed after ${took}: ${err.reason}`,
          });
      return Effect.logDebug(`${action}: ${outcome}`).pipe(tagLogs("fluxer"), Effect.andThen(exit));
    }),
  );
}

const isNotFound = (err: unknown): err is FluxerError => err instanceof FluxerError && err.notFound;

/** Turns a 404 into `fallback()`, for things that may already be gone. */
export const orNotFound =
  <B>(fallback: () => B) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A | B, E, R> =>
    Effect.catchIf(self, isNotFound, () => Effect.sync(fallback));

/** The client. */
export class Fluxer extends Context.Service<
  Fluxer,
  {
    readonly client: Client;
    readonly token: Redacted.Redacted<string>;
  }
>()("orianna/Fluxer") {
  /**
   * Reads the token and discovers the instance; the client disconnects when
   * the layer is released. It logs in with {@link login}.
   */
  static readonly layer = Layer.effect(
    Fluxer,
    Effect.gen(function* () {
      const { instance, logLevel } = yield* AppConfig.current;
      const token = yield* readToken;
      const client = yield* Effect.acquireRelease(
        request(`reaching ${instance}`, () =>
          Client.fromDiscovery(instance, {
            logger: fluxerLogger(logLevel),
            // fluxer.js keeps the last 50 messages of every channel by default,
            // and nothing here reads them: messages are fetched by ID.
            cache: { messages: false },
          }),
        ),
        (client) =>
          request("disconnecting", () => client.destroy()).pipe(
            Effect.catch((err) => Effect.logWarning(err.message)),
          ),
      );
      return { client, token };
    }),
  );
}

/** How Fluxer reaction routes expect an emoji path segment (before URI encoding). */
function emojiWire(emoji: string): string {
  return parseEmoji(emoji)?.api ?? emoji;
}

/** Edits a message directly over REST without fetching it first. */
export function editMessage(
  client: Client,
  channelId: string,
  messageId: string,
  body: MessageBody,
  action: string,
): Effect.Effect<void, FluxerError> {
  return request(action, () => {
    const options = editOptions(body, NO_MENTIONS);
    return client.rest.patch(Routes.channelMessage(channelId, messageId), {
      body: {
        content: options.content ?? null,
        embeds: options.embeds?.map((e) => (e instanceof EmbedBuilder ? e.toJSON() : e)) ?? [],
        allowed_mentions: { parse: [] as string[] },
      },
    });
  }).pipe(Effect.asVoid);
}

/** Adds the bot's reaction directly over REST without fetching the message. */
export function reactToMessage(
  client: Client,
  channelId: string,
  messageId: string,
  emoji: string,
): Effect.Effect<void, FluxerError> {
  return request("adding a reaction", () =>
    client.rest.put(Routes.channelMessageReactionMe(channelId, messageId, emojiWire(emoji))),
  ).pipe(Effect.asVoid);
}

/** Removes a user's reaction directly over REST without fetching the message. */
export function removeMessageReaction(
  client: Client,
  channelId: string,
  messageId: string,
  emoji: string,
  userId: string,
): Effect.Effect<void, FluxerError> {
  return request("removing a reaction", () =>
    client.rest.delete(Routes.channelMessageReactionUser(channelId, messageId, emojiWire(emoji), userId)),
  ).pipe(Effect.asVoid);
}

/** Clears every reaction of `emoji` directly over REST without fetching the message. */
export function clearMessageReaction(
  client: Client,
  channelId: string,
  messageId: string,
  emoji: string,
): Effect.Effect<void, FluxerError> {
  return request("clearing a reaction", () =>
    client.rest.delete(Routes.channelMessageReaction(channelId, messageId, emojiWire(emoji))),
  ).pipe(Effect.asVoid);
}

interface ReactionUser {
  readonly id: string;
  readonly bot?: boolean;
}

type ReactionUsersResponse =
  | ReactionUser[]
  | {
      readonly items?: readonly ReactionUser[];
      readonly users?: readonly ReactionUser[];
      readonly has_more?: boolean;
      readonly next_after?: string | null;
    };

/** Every non-bot user who reacted to a message with `emoji`, directly over REST. */
export const reactionUsers = Effect.fnUntraced(function* (
  client: Client,
  channelId: string,
  messageId: string,
  emoji: string,
) {
  const base = Routes.channelMessageReactionUsers(channelId, messageId, emojiWire(emoji));
  const userIds: string[] = [];
  let after: string | undefined;
  for (;;) {
    const route = after ? `${base}?limit=100&after=${encodeURIComponent(after)}` : `${base}?limit=100`;
    const data = yield* request("listing reactions", () => client.rest.get<ReactionUsersResponse>(route));
    const users = Array.isArray(data) ? data : (data.items ?? data.users ?? []);
    for (const u of users) {
      if (!u.bot) userIds.push(u.id);
    }
    if (Array.isArray(data) || !data.has_more || !data.next_after) return userIds;
    after = data.next_after;
  }
});

/** Connects to the gateway. Event handlers should be attached first. */
export const login = Effect.gen(function* () {
  const { client, token } = yield* Fluxer;
  yield* request("logging in", () => client.login(Redacted.value(token)));
});

/**
 * Runs `handle` for each `event` until the scope closes. Each event gets a
 * fiber of its own, and what fails is logged; closing the scope stops
 * listening and interrupts handlers still running. When `filter` returns false
 * or `handle` returns `Effect.void`, no fiber is forked.
 */
export const listen = <K extends ClientEventName, E, R>(
  event: K,
  label: string,
  handle: (...args: ClientEvents[K]) => Effect.Effect<void, E, R>,
  filter?: (...args: ClientEvents[K]) => boolean,
): Effect.Effect<void, never, Fluxer | Scope.Scope | R> =>
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const run = yield* FiberSet.makeRuntime<R>();
    const listener = (...args: ClientEvents[K]) => {
      if (filter && !filter(...args)) return;
      const effect = handle(...args);
      if (effect === Effect.void) return;
      run(effect.pipe(Effect.catchCause(logFailure(label))));
    };
    client.on(event, listener);
    yield* Effect.addFinalizer(() => Effect.sync(() => client.off(event, listener)));
  });

/** Logs why `what` failed, unless it was only interrupted by a shutdown. */
export const logFailure =
  (what: string) =>
  <E>(cause: Cause.Cause<E>): Effect.Effect<void> =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(`${what} failed`, cause);

/**
 * `name#0001`, or the bare username. An instance can make usernames unique
 * instead, and then every discriminator is zeros.
 */
export function tagOf({ username, discriminator }: { username: string; discriminator: string }): string {
  return /^0*$/.test(discriminator) ? username : `${username}#${discriminator}`;
}
