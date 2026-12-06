import { getVoiceManager, LiveKitRtcConnection, type VoiceConnectionLike } from "@fluxerjs/voice";
import { Context, Deferred, Duration, Effect, FiberMap, FiberSet, FileSystem, Layer, Semaphore } from "effect";
import { refuse, UserError } from "../commands/command.ts";
import { Fluxer, request } from "../fluxer.ts";
import { tagLogs } from "../log.ts";

// The bot in voice, for the soundboard: one connection per guild, through
// @fluxerjs/voice. Every guild shares it, since fluxer.js keeps one voice
// manager per client, and it has to be there before the bot logs in to learn
// who's in which channel.
//
// A sound plays in a fiber of its guild's, which waits out the sound and
// then the idle time before leaving. The next sound replaces the fiber, so
// it cuts off the last one and starts the wait over; stopping interrupts it
// and leaves. fluxer.js gets muddled when a sound starts while the last one
// is still starting, so a sound only starts once the fiber before it is gone,
// and a fiber can't be interrupted while its sound starts. The patch in
// patches/ fixes the rest: a sound winding down used to close the track of
// the one that cut it off.

/** A voice channel, by name. */
export interface VoiceChannelInfo {
  readonly id: string;
  readonly name: string;
}

/** What the bot is playing in a guild. */
export interface NowPlaying {
  readonly soundId: number;
  readonly channelId: string;
  /** In ms since the epoch. */
  readonly startedAt: number;
}

/** A sound as voice plays it. */
export interface PlayableSound {
  readonly id: number;
  /** WebM with one Opus track, mono at 48 kHz. */
  readonly audio: Uint8Array;
  readonly durationMs: number;
}

/**
 * fluxer.js reads the file as it plays, and hands audio to LiveKit a little
 * ahead, so the sound is over a moment after its length.
 */
const TAIL = Duration.millis(300);

const COULD_NOT_PLAY = new UserError({ message: "Couldn't play the sound. Try again in a moment." });

export class Voice extends Context.Service<
  Voice,
  {
    /** The voice channel the user is in in the guild; null when they're in none. */
    readonly channelOf: (guildId: string, userId: string) => Effect.Effect<VoiceChannelInfo | null>;
    /**
     * Plays `sound` in the channel, joining it first, or moving there from
     * another of the guild's channels, and cutting off what played before.
     * Succeeds once it starts; the bot leaves `idleMinutes` after the last
     * sound ends. Fails with a UserError when it can't join or play.
     */
    readonly play: (
      guildId: string,
      channelId: string,
      sound: PlayableSound,
      idleMinutes: number,
    ) => Effect.Effect<void, UserError>;
    /** Stops what plays in the guild and leaves its voice channel. Does nothing when the bot isn't in one. */
    readonly stop: (guildId: string) => Effect.Effect<void>;
    readonly playing: (guildId: string) => Effect.Effect<NowPlaying | null>;
  }
>()("orianna/Voice") {
  static readonly layer = Layer.effect(
    Voice,
    Effect.gen(function* () {
      const { client } = yield* Fluxer;
      const fs = yield* FileSystem.FileSystem;
      const manager = getVoiceManager(client);
      /** For what fluxer.js reports with events, logged like everything else. */
      const runFork = yield* FiberSet.makeRuntime<never>();
      /** Each guild's sound and the wait after it. */
      const sessions = yield* FiberMap.make<string>();
      const nowPlaying = new Map<string, NowPlaying>();
      /** Joining and moving take a while, and only one should happen in a guild at a time. */
      const locks = new Map<string, Semaphore.Semaphore>();
      const lockOf = (guildId: string) => {
        let lock = locks.get(guildId);
        if (!lock) locks.set(guildId, (lock = Semaphore.makeUnsafe(1)));
        return lock;
      };

      const leave = (guildId: string) =>
        Effect.sync(() => {
          nowPlaying.delete(guildId);
          if (manager.getConnection(guildId)) manager.leave(guildId);
        });

      // Without this the bot would sit in voice after it shuts down, until
      // Fluxer notices it's gone.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const guildId of client.guilds.keys()) {
            if (manager.getConnection(guildId)) manager.leave(guildId);
          }
        }),
      );

      /** The connection in `channelId`, joining it, or moving there from elsewhere in the guild. */
      const connect = Effect.fnUntraced(function* (guildId: string, channelId: string) {
        const current = manager.getConnection(guildId);
        const connected = current instanceof LiveKitRtcConnection ? current.isConnected() : current !== undefined;
        if (current && connected && current.channel.id === channelId) return current;
        if (current) manager.leave(guildId);

        const cannotJoin = refuse(`Couldn't join <#${channelId}>. The bot needs View Channel, Connect and Speak there.`);
        const channel = yield* request("finding a voice channel", () => client.channels.resolve(channelId)).pipe(
          Effect.catch((err) => Effect.logWarning(err.message).pipe(Effect.andThen(cannotJoin))),
        );
        if (!channel.isVoice()) return yield* refuse(`<#${channelId}> isn't a voice channel.`);
        const connection = yield* request("joining a voice channel", () => manager.join(channel)).pipe(
          Effect.catch((err) => Effect.logWarning(`guild ${guildId}: ${err.message}`).pipe(Effect.andThen(cannotJoin))),
        );
        connection.on("error", (err) => {
          runFork(Effect.logWarning(`guild ${guildId}: voice: ${err.message}`).pipe(tagLogs("voice")));
        });
        return connection;
      });

      /**
       * Plays the sound and waits it out, then the idle time, then leaves.
       * `started` says whether it got going. The file fluxer.js reads goes
       * when the fiber ends, however it ends.
       */
      const session = (
        guildId: string,
        connection: VoiceConnectionLike,
        sound: PlayableSound,
        idleMinutes: number,
        started: Deferred.Deferred<void, UserError>,
      ) =>
        Effect.gen(function* () {
          const file = yield* fs.makeTempFileScoped({ prefix: "orianna-sound-", suffix: ".webm" });
          // Cut off, it stops before its file goes.
          yield* Effect.addFinalizer(() => Effect.sync(() => connection.stop()));
          yield* fs.writeFile(file, sound.audio);
          yield* Effect.uninterruptible(Effect.tryPromise(() => connection.play(file)));
          // fluxer.js tells of a failure to play only with an `error` event.
          if (!connection.playing) {
            yield* Deferred.fail(started, COULD_NOT_PLAY);
            return;
          }
          nowPlaying.set(guildId, { soundId: sound.id, channelId: connection.channel.id, startedAt: Date.now() });
          yield* Deferred.succeed(started, undefined);
          yield* Effect.sleep(Duration.sum(Duration.millis(sound.durationMs), TAIL));
          nowPlaying.delete(guildId);
          yield* Effect.sleep(Duration.minutes(idleMinutes));
          yield* leave(guildId);
        }).pipe(
          Effect.scoped,
          Effect.catch((err) =>
            Effect.logWarning(`guild ${guildId}: playing a sound failed: ${err.message}`).pipe(
              Effect.andThen(Deferred.fail(started, COULD_NOT_PLAY)),
            ),
          ),
          // Stopped before it started, the caller gets an answer all the same.
          Effect.onInterrupt(() =>
            Effect.sync(() => nowPlaying.delete(guildId)).pipe(
              Effect.andThen(Deferred.fail(started, new UserError({ message: "The sound was stopped." }))),
            ),
          ),
          tagLogs("voice"),
        );

      return {
        channelOf: (guildId, userId) =>
          Effect.sync(() => {
            const channelId = manager.getVoiceChannelId(guildId, userId);
            if (!channelId) return null;
            const channel = client.channels.get(channelId);
            return { id: channelId, name: (channel && "name" in channel && channel.name) || channelId };
          }),

        play: (guildId, channelId, sound, idleMinutes) =>
          lockOf(guildId).withPermits(1)(
            Effect.gen(function* () {
              // Unlike replacing it, removing it waits until it's over.
              yield* FiberMap.remove(sessions, guildId);
              const connection = yield* connect(guildId, channelId);
              const started = yield* Deferred.make<void, UserError>();
              yield* FiberMap.run(sessions, guildId, session(guildId, connection, sound, idleMinutes, started));
              yield* Deferred.await(started);
            }),
          ),

        stop: (guildId) => FiberMap.remove(sessions, guildId).pipe(Effect.andThen(leave(guildId))),

        playing: (guildId) => Effect.sync(() => nowPlaying.get(guildId) ?? null),
      };
    }),
  );
}
