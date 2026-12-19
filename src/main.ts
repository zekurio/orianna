import { BunRuntime, BunServices } from "@effect/platform-bun";
import * as BunDns from "@effect/platform-bun/BunDns";
import { Events } from "@fluxerjs/core";
import { Cause, Effect, Exit, Layer, Queue, SubscriptionRef } from "effect";
import { FetchHttpClient } from "effect/http";
import type { CommandEntry } from "./commands/command.ts";
import { help, ping } from "./commands/general.ts";
import { CommandList, makeCommandRouter } from "./commands/router.ts";
import { AppConfig, ConfigError } from "./config.ts";
import { Database } from "./db/index.ts";
import { ImageMagick } from "./expressions/process.ts";
import { type Milestones, serveGuilds } from "./features.ts";
import { Fluxer, listen, logFailure, login } from "./fluxer.ts";
import { Guilds } from "./guilds.ts";
import { MinimumLogLevel, PrettyLogger, tagLogs } from "./log.ts";
import { perms } from "./permissions/commands.ts";
import { FluxerPollTransport } from "./polls/fluxer.ts";
import { PollService } from "./polls/service.ts";
import { attachReactions } from "./reactions.ts";
import { settingsCommands } from "./settings/commands.ts";
import { SettingsStore } from "./settings/settings.ts";
import { Audio } from "./soundboard/audio.ts";
import { Voice } from "./soundboard/voice.ts";
import { WebListener, WebServer } from "./web/server.ts";

const Platform = Layer.mergeAll(BunServices.layer, BunDns.layer, FetchHttpClient.layer);

const Config = MinimumLogLevel.pipe(Layer.provideMerge(AppConfig.layer), Layer.provideMerge(Platform));

/**
 * Reaching Fluxer, opening the database and listening for the web interface
 * don't wait for each other, so they start together once the config file is
 * read. The bot is ready when the slowest is, which is usually Fluxer.
 */
const Core = Layer.mergeAll(
  Fluxer.layer,
  SettingsStore.layer.pipe(Layer.provideMerge(Database.layer)),
  WebListener.layer,
).pipe(Layer.provideMerge(Config));

/**
 * What every guild shares; each guild's own services come from Guilds. Voice
 * is built before the bot logs in, to hear who's in voice from the start.
 */
const Shared = Layer.mergeAll(CommandList.layer, FluxerPollTransport, ImageMagick.layer, Audio.layer, Voice.layer).pipe(
  Layer.provideMerge(Core),
);

const App = Layer.mergeAll(PollService.layer, WebServer).pipe(
  Layer.provideMerge(Guilds.layer),
  Layer.provideMerge(Shared),
);

/**
 * Without a handler SIGHUP would end the process, and systemd doesn't restart
 * a service that SIGHUP ended, so this goes in before anything else.
 */
const hangups = Effect.gen(function* () {
  const queue = yield* Queue.sliding<void>(1);
  const onHangup = () => Queue.offerUnsafe(queue, undefined);
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on("SIGHUP", onHangup)),
    () => Effect.sync(() => process.off("SIGHUP", onHangup)),
  );
  return queue;
});

const run = Effect.fnUntraced(function* (hangups: Queue.Queue<void>) {
  const { instance } = yield* AppConfig.current;
  const polls = yield* PollService;
  const milestones: Milestones = {
    logins: yield* SubscriptionRef.make(0),
    pollCatchUps: yield* SubscriptionRef.make(0),
  };

  // The router, the poll service and its reactions serve every guild and
  // outlive changes to the settings; each guild's features come and go with
  // its settings, and with the guild.
  const base: CommandEntry[] = [ping, help, perms, yield* settingsCommands()];
  const router = yield* makeCommandRouter();

  // Catch up on votes from while offline before deadlines are processed.
  const catchUpPolls = polls.reconcile().pipe(
    Effect.catchCause(logFailure("poll reconcile")),
    Effect.andThen(SubscriptionRef.update(milestones.pollCatchUps, (n) => n + 1)),
    Effect.andThen(polls.start),
  );

  yield* listen(Events.Ready, "startup", () =>
    Effect.gen(function* () {
      const { client } = yield* Fluxer;
      yield* Effect.logInfo(`logged in as ${client.user?.username} on ${instance}`).pipe(tagLogs("fluxer"));
      // Run poll catch-up before kicking off per-guild role-menu syncs so the
      // two startup REST bursts don't overlap and double peak startup memory.
      yield* catchUpPolls.pipe(Effect.ensuring(SubscriptionRef.update(milestones.logins, (n) => n + 1)));
    }),
  );
  // fluxer.js reconnects on its own; a resume picks up where the connection
  // left off, and anything else ends in a new Ready.
  yield* listen(Events.ShardDisconnect, "logging a disconnect", (_shard, code) =>
    Effect.logWarning(`lost the gateway connection (close code ${code})`).pipe(tagLogs("fluxer")),
  );
  yield* listen(Events.ShardResumed, "logging a resume", () =>
    Effect.logInfo("resumed the gateway connection").pipe(tagLogs("fluxer")),
  );
  yield* listen(Events.MessageCreate, "handling a message", router.handleMessage);
  yield* attachReactions(polls, "poll");

  // Each guild's features start once Fluxer says the bot is in it.
  yield* serveGuilds(router, base, milestones);

  // Polls and role menus work without ImageMagick, so this only warns.
  yield* (yield* ImageMagick).check.pipe(
    Effect.flatMap((problems) =>
      Effect.forEach(problems, (problem) =>
        Effect.logError(`emoji and sticker images won't work: ${problem}`),
      ),
    ),
    Effect.forkScoped,
  );

  // So does the soundboard, so ffmpeg being missing only warns too.
  yield* (yield* Audio).check.pipe(
    Effect.flatMap((problems) =>
      Effect.forEach(problems, (problem) => Effect.logError(`sounds can't be added: ${problem}`)),
    ),
    Effect.forkScoped,
  );

  // Bot settings apply as soon as they change, and the config file only has
  // what takes a restart, so there's nothing left to reload.
  yield* Effect.gen(function* () {
    for (;;) {
      yield* Queue.take(hangups);
      yield* Effect.logInfo(
        "got SIGHUP, but nothing reloads: bot settings apply when they change, and the config file needs a restart",
      );
    }
  }).pipe(Effect.forkScoped);

  // Finalizers run last to first, so this is logged before anything stops.
  yield* Effect.addFinalizer((exit) =>
    Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) ? Effect.logInfo("shutting down") : Effect.void,
  );
  yield* login;
  return yield* Effect.never;
});

const main = Effect.gen(function* () {
  const queue = yield* hangups;
  // The handlers' scope closes before the layers are released, so nothing
  // still running can reach a closed database or client.
  yield* run(queue).pipe(Effect.scoped, Effect.provide(App));
}).pipe(
  Effect.scoped,
  Effect.tapCause((cause) => {
    if (Cause.hasInterruptsOnly(cause)) return Effect.void;
    const error = Cause.squash(cause);
    return Effect.logError(error instanceof ConfigError ? error.message : cause);
  }),
  // Everything logs through PrettyLogger, from the first line to the last.
  Effect.provide(PrettyLogger),
);

BunRuntime.runMain(main, {
  disableErrorReporting: true,
  // SIGINT and SIGTERM interrupt the bot; stopping that way is a clean exit.
  teardown: (exit, onExit) =>
    onExit(Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause) ? 0 : 1),
});
