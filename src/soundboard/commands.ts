import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import type { Dns } from "effect/net";
import { type CommandGroup, defineCommand, refuse } from "../commands/command.ts";
import { downloadFile } from "../download.ts";
import { Fluxer } from "../fluxer.ts";
import { ACCENT, type MessageBody } from "../messages/body.ts";
import { Settings } from "../settings/settings.ts";
import { Audio } from "./audio.ts";
import {
  addSound,
  currentSoundboard,
  editSound,
  playSound,
  removeSound,
  type SoundboardServices,
  stopSounds,
} from "./manage.ts";
import { type SoundSummary, Sounds } from "./sounds.ts";
import { soundKey } from "../web/rpc.ts";
import { Voice } from "./voice.ts";

// `!sound`: play a sound in the voice channel the member is in, and the
// commands that keep the server's sounds.

/** As many sounds as a page of `!sound list` shows. */
const PAGE_SIZE = 20;

const OFF = "The soundboard is off in this server.";

/** A length, like "2.1". */
const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** No sound goes by `name`. */
const noSuchSound = (name: string, prefix: string) =>
  `There's no sound called ${name}. \`${prefix}sound list\` shows them.`;

/** One line of `!sound list`. */
const describe = (sound: SoundSummary) =>
  `\`${sound.name}\`${sound.emoji ? ` ${sound.emoji}` : ""} · ${seconds(sound.durationMs)} s`;

/** `!sound` and its subcommands. Built while the soundboard is off too, so `!sound` says it's off. */
export const soundCommands = Effect.fnUntraced(function* () {
  // Commands only get the services every command gets, so these come along.
  const sounds = yield* Sounds;
  const voice = yield* Voice;
  const audio = yield* Audio;
  const http = yield* Effect.context<HttpClient.HttpClient | Dns.Dns>();

  /** Runs a soundboard operation with the services commands don't get. */
  const serve = <A, E>(effect: Effect.Effect<A, E, SoundboardServices | Audio>) =>
    effect.pipe(
      Effect.provideService(Sounds, sounds),
      Effect.provideService(Voice, voice),
      Effect.provideService(Audio, audio),
    );

  const play = defineCommand({
    name: "sound",
    description: "Play a sound in the voice channel you're in.",
    options: [{ name: "name", description: "The sound to play", type: "string", rest: true }] as const,
    permission: "soundboard.play",
    run: (ctx) =>
      Effect.gen(function* () {
        const { prefix } = yield* Settings.current;
        const name = soundKey(ctx.options.name);
        const sound = yield* sounds.byName(name);
        if (!sound) return yield* refuse(noSuchSound(name, prefix));
        const played = yield* serve(playSound(ctx.userId, sound));
        yield* ctx.reply(`🔊 **${sound.name}** in <#${played.channelId}>`);
      }),
  });

  const list = defineCommand({
    name: "list",
    description: "List the server's sounds.",
    run: (ctx) =>
      Effect.gen(function* () {
        const config = yield* currentSoundboard;
        if (!config) return yield* refuse(OFF);
        const { prefix } = yield* Settings.current;
        const all = yield* sounds.list;
        if (all.length === 0) {
          return yield* Effect.asVoid(
            ctx.reply(`*No sounds yet.* Add one with \`${prefix}sound add <name> <file>\`.`),
          );
        }

        const lines = all.map(describe);
        const pages: MessageBody[] = [];
        for (let i = 0; i < lines.length; i += PAGE_SIZE) {
          pages.push({
            embeds: [
              {
                title: "Sounds",
                description: lines.slice(i, i + PAGE_SIZE).join("\n"),
                color: ACCENT,
                footer:
                  config.maxSounds > 0
                    ? `${all.length} of ${config.maxSounds} sounds`
                    : `${all.length} ${all.length === 1 ? "sound" : "sounds"}`,
              },
            ],
          });
        }
        yield* ctx.replyPages(pages);
      }),
  });

  const add = defineCommand({
    name: "add",
    description: "Add a sound from an audio file. Longer files are cut to the soundboard's length.",
    options: [
      { name: "name", description: "What to call the sound, in quotes if it has spaces", type: "string" },
      { name: "file", description: "The audio file, or a link to one", type: "attachment" },
      { name: "emoji", description: "An emoji to show with the sound", type: "string", required: false },
    ] as const,
    permission: "soundboard.add",
    run: (ctx) =>
      Effect.gen(function* () {
        const config = yield* currentSoundboard;
        if (!config) return yield* refuse(OFF);

        // On a self-hosted instance, the media host and wherever Fluxer keeps
        // attachments may be on a private network. Fluxer picks an
        // attachment's URL, so its host is trusted; a pasted link is trusted
        // only when it points at the media host.
        const { file } = ctx.options;
        const { client } = yield* Fluxer;
        const media = client.instance.endpoints.media;
        const trusted = file.linked ? [media] : [media, file.url];
        const data = yield* downloadFile(file.url, {
          noun: "sound",
          maxBytes: config.maxFileBytes > 0 ? config.maxFileBytes : undefined,
          trusted,
        }).pipe(Effect.provideContext(http));

        const { sound, cut } = yield* serve(
          addSound(ctx.userId, {
            name: ctx.options.name,
            emoji: ctx.options.emoji ?? null,
            file: data,
            startMs: 0,
            endMs: null,
          }),
        ).pipe(Effect.catchTag("SoundProblem", (err) => refuse(err.message)));

        const { prefix } = yield* Settings.current;
        const trimmed = cut ? ` It was cut to the first ${config.maxSeconds} seconds.` : "";
        yield* ctx.reply(
          `Added **${sound.name}** (${seconds(sound.durationMs)} s). Play it with \`${prefix}sound ${sound.name}\`.${trimmed}`,
        );
      }),
  });

  const rename = defineCommand({
    name: "rename",
    description: "Rename a sound.",
    options: [
      { name: "name", description: "The sound's name, in quotes if it has spaces", type: "string" },
      { name: "new", description: "The new name, in quotes if it has spaces", type: "string" },
    ] as const,
    permission: "soundboard.add",
    run: (ctx) =>
      Effect.gen(function* () {
        const { prefix } = yield* Settings.current;
        const name = soundKey(ctx.options.name);
        const sound = yield* sounds.byName(name);
        if (!sound) return yield* refuse(noSuchSound(name, prefix));
        const edited = yield* serve(
          editSound(ctx.userId, sound.id, { name: ctx.options.new, emoji: sound.emoji }),
        ).pipe(Effect.catchTag("SoundProblem", (err) => refuse(err.message)));
        yield* ctx.reply(`Renamed \`${sound.name}\` to \`${edited.name}\`.`);
      }),
  });

  const emoji = defineCommand({
    name: "emoji",
    description: "Set the emoji a sound shows, or take it off.",
    options: [
      { name: "name", description: "The sound's name, in quotes if it has spaces", type: "string" },
      {
        name: "emoji",
        description: "The emoji; leave it out to take the current one off",
        type: "string",
        required: false,
      },
    ] as const,
    permission: "soundboard.add",
    run: (ctx) =>
      Effect.gen(function* () {
        const { prefix } = yield* Settings.current;
        const name = soundKey(ctx.options.name);
        const sound = yield* sounds.byName(name);
        if (!sound) return yield* refuse(noSuchSound(name, prefix));
        const edited = yield* serve(
          editSound(ctx.userId, sound.id, { name: sound.name, emoji: ctx.options.emoji ?? null }),
        ).pipe(Effect.catchTag("SoundProblem", (err) => refuse(err.message)));
        yield* ctx.reply(
          edited.emoji ? `\`${edited.name}\` shows as ${edited.emoji}.` : `\`${edited.name}\` has no emoji anymore.`,
        );
      }),
  });

  const remove = defineCommand({
    name: "remove",
    description: "Delete a sound.",
    options: [{ name: "name", description: "The sound's name", type: "string", rest: true }] as const,
    permission: "soundboard.add",
    run: (ctx) =>
      Effect.gen(function* () {
        const { prefix } = yield* Settings.current;
        const name = soundKey(ctx.options.name);
        const sound = yield* sounds.byName(name);
        if (!sound) return yield* refuse(noSuchSound(name, prefix));
        yield* serve(removeSound(ctx.userId, sound.id));
        yield* ctx.reply(`Deleted \`${sound.name}\`.`);
      }),
  });

  const stop = defineCommand({
    name: "stop",
    description: "Stop the sound and have the bot leave voice.",
    permission: "soundboard.play",
    run: (ctx) =>
      Effect.gen(function* () {
        yield* serve(stopSounds(ctx.userId));
        yield* ctx.reply("Stopped the sound and left voice.");
      }),
  });

  const group: CommandGroup = {
    name: "sound",
    description: "Play a sound, or change the server's sounds.",
    default: play,
    subcommands: [list, add, rename, emoji, remove, stop],
  };
  return group;
});
