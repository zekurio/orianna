import { Data, Effect } from "effect";
import { refuse, type UserError } from "../commands/command.ts";
import type { InvalidSettings, SoundboardConfig } from "../config.ts";
import { parseEmoji } from "../emoji.ts";
import type { FluxerError } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { GuildAccess, type Permission } from "../permissions/rules.ts";
import { Settings } from "../settings/settings.ts";
import { MAX_SOUND_FILE_BYTES, SOUND_NAME } from "../web/rpc.ts";
import { Audio } from "./audio.ts";
import { type SoundSummary, Sounds } from "./sounds.ts";
import { Voice } from "./voice.ts";

// What members do with the soundboard, for `!sound` and the web interface
// alike: each checks that the soundboard is on, the member's permission, and
// what they gave, and refuses with a message they read.

/** A problem with one field of a new or changed sound, for the web form to mark. Commands show the message. */
export class SoundProblem extends Data.TaggedError("SoundProblem")<{
  readonly field: "name" | "emoji" | "file";
  readonly message: string;
}> {}

/** What these need besides the guild's settings and access. */
export type SoundboardServices = CurrentGuild | Settings | GuildAccess | Sounds | Voice;

const OFF = "The soundboard is off in this server.";
const PLAY = "Playing sounds takes the soundboard.play permission.";
const ADD = "Adding sounds takes the soundboard.add permission.";
const MANAGE = "Changing the soundboard takes the soundboard.manage permission.";
const EDIT = "Only the member who added that sound, or members with soundboard.manage, may change it.";
const NO_SUCH_SOUND = "There's no such sound.";

/** The `!sound` subcommands, which a sound can't be called. */
const RESERVED = new Set(["list", "add", "rename", "emoji", "remove", "stop"]);

/** The soundboard as it's set now; undefined while it's off. */
export const currentSoundboard: Effect.Effect<SoundboardConfig | undefined, never, Settings> =
  Settings.current.pipe(Effect.map((settings) => settings.soundboard));

/** Fails unless the soundboard is on, and answers its settings. */
const whileOn: Effect.Effect<SoundboardConfig, UserError, Settings> = currentSoundboard.pipe(
  Effect.flatMap((config) => (config ? Effect.succeed(config) : refuse(OFF))),
);

/** Fails with `message` unless the member has `permission`. */
const allow = (
  userId: string,
  permission: Permission,
  message: string,
): Effect.Effect<void, UserError | FluxerError, GuildAccess> =>
  Effect.gen(function* () {
    if (!(yield* (yield* GuildAccess).can(userId, permission))) return yield* refuse(message);
  });

/** The name as it's stored, or why it can't be used. */
const checkName = (input: string): Effect.Effect<string, SoundProblem, Settings> =>
  Effect.gen(function* () {
    const name = input.trim().toLowerCase();
    if (!SOUND_NAME.test(name)) {
      return yield* new SoundProblem({
        field: "name",
        message: "Use up to 32 lowercase letters, digits, - and _, starting with a letter or digit.",
      });
    }
    if (RESERVED.has(name)) {
      const { prefix } = yield* Settings.current;
      return yield* new SoundProblem({
        field: "name",
        message: `\`${name}\` is one of the ${prefix}sound commands; pick another name.`,
      });
    }
    return name;
  });

/** The emoji as it's stored, or why it can't be used. */
const checkEmoji = (input: string | null): Effect.Effect<string | null, SoundProblem> => {
  if (input === null) return Effect.succeed(null);
  const parsed = parseEmoji(input);
  if (!parsed) {
    return Effect.fail(
      new SoundProblem({
        field: "emoji",
        message: "That isn't an emoji; use a Unicode emoji or one of the server's.",
      }),
    );
  }
  return Effect.succeed(parsed.text);
};

/** What a taken name is to a member. */
const taken = (name: string) =>
  new SoundProblem({ field: "name", message: `There's already a sound called ${name}.` });

/** Whether the member may rename or delete `sound`: theirs with `soundboard.add`, or anyone's with `soundboard.manage`. */
export const mayEdit = (
  userId: string,
  sound: SoundSummary,
): Effect.Effect<boolean, UserError | FluxerError, GuildAccess> =>
  Effect.gen(function* () {
    const access = yield* GuildAccess;
    if (yield* access.can(userId, "soundboard.manage")) return true;
    if (sound.addedBy !== userId) return false;
    return yield* access.can(userId, "soundboard.add");
  });

export interface NewSound {
  readonly name: string;
  readonly emoji: string | null;
  readonly file: Uint8Array;
  readonly startMs: number;
  readonly endMs: number | null;
}

/** Adds a sound. `cut` says it was cut to `maxSeconds`. */
export const addSound = (
  userId: string,
  sound: NewSound,
): Effect.Effect<
  { readonly sound: SoundSummary; readonly cut: boolean },
  UserError | SoundProblem | FluxerError,
  SoundboardServices | Audio
> =>
  Effect.gen(function* () {
    const config = yield* whileOn;
    yield* allow(userId, "soundboard.add", ADD);
    const name = yield* checkName(sound.name);
    const emoji = yield* checkEmoji(sound.emoji);

    const sounds = yield* Sounds;
    const count = yield* sounds.count;
    if (count >= config.maxSounds) {
      return yield* refuse(`The server has as many sounds as it keeps (${config.maxSounds}). Delete one first.`);
    }
    if (sound.file.length === 0) {
      return yield* new SoundProblem({ field: "file", message: "That file is empty." });
    }
    if (sound.file.length > MAX_SOUND_FILE_BYTES) {
      return yield* new SoundProblem({ field: "file", message: "That file is larger than 8 MiB." });
    }

    const prepared = yield* (yield* Audio)
      .prepare(sound.file, { startMs: sound.startMs, endMs: sound.endMs, maxSeconds: config.maxSeconds })
      .pipe(Effect.catchTag("UserError", (err) => new SoundProblem({ field: "file", message: err.message })));

    const added = yield* sounds
      .add({
        name,
        emoji,
        audio: prepared.audio,
        durationMs: prepared.durationMs,
        peaks: prepared.peaks,
        addedBy: userId,
      })
      .pipe(Effect.catchTag("SoundNameTaken", () => taken(name)));
    return { sound: added, cut: prepared.cut };
  });

/** Renames a sound and sets its emoji. */
export const editSound = (
  userId: string,
  id: number,
  change: { readonly name: string; readonly emoji: string | null },
): Effect.Effect<SoundSummary, UserError | SoundProblem | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* whileOn;
    const sounds = yield* Sounds;
    const sound = yield* sounds.byId(id);
    if (!sound) return yield* refuse(NO_SUCH_SOUND);
    if (!(yield* mayEdit(userId, sound))) return yield* refuse(EDIT);

    const name = yield* checkName(change.name);
    const emoji = yield* checkEmoji(change.emoji);
    const edited = yield* sounds
      .edit(id, { name, emoji })
      .pipe(Effect.catchTag("SoundNameTaken", () => taken(name)));
    if (!edited) return yield* refuse(NO_SUCH_SOUND);
    return edited;
  });

export const removeSound = (
  userId: string,
  id: number,
): Effect.Effect<SoundSummary, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* whileOn;
    const sounds = yield* Sounds;
    const sound = yield* sounds.byId(id);
    if (!sound) return yield* refuse(NO_SUCH_SOUND);
    if (!(yield* mayEdit(userId, sound))) return yield* refuse(EDIT);
    if (!(yield* sounds.remove(id))) return yield* refuse(NO_SUCH_SOUND);
    return sound;
  });

/** Plays a sound in the member's voice channel. Answers the channel. */
export const playSound = (
  userId: string,
  sound: SoundSummary,
): Effect.Effect<{ readonly channelId: string; readonly channel: string }, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    const config = yield* whileOn;
    yield* allow(userId, "soundboard.play", PLAY);
    const { id: guildId } = yield* CurrentGuild;
    const voice = yield* Voice;
    const channel = yield* voice.channelOf(guildId, userId);
    if (!channel) return yield* refuse("Join a voice channel first, then play the sound.");

    const sounds = yield* Sounds;
    const full = yield* sounds.withAudio(sound.id);
    if (!full) return yield* refuse(NO_SUCH_SOUND);
    yield* voice.play(
      guildId,
      channel.id,
      { id: full.id, audio: full.audio, durationMs: full.durationMs },
      config.idleMinutes,
    );
    yield* sounds.played(full.id);
    return { channelId: channel.id, channel: channel.name };
  });

/** Stops what plays and leaves voice. */
export const stopSounds = (userId: string): Effect.Effect<void, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* whileOn;
    yield* allow(userId, "soundboard.play", PLAY);
    const { id: guildId } = yield* CurrentGuild;
    yield* (yield* Voice).stop(guildId);
  });

/** Turns the soundboard on with `config`, or replaces it. */
export const setSoundboard = (
  config: unknown,
  userId: string,
): Effect.Effect<void, UserError | InvalidSettings | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* allow(userId, "soundboard.manage", MANAGE);
    yield* (yield* Settings).update((current) => Effect.succeed({ ...current, soundboard: config }), userId);
  });

/** Turns the soundboard off, keeping the sounds. */
export const disableSoundboard = (userId: string): Effect.Effect<void, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* allow(userId, "soundboard.manage", MANAGE);
    yield* (yield* Settings).update(({ soundboard: _soundboard, ...rest }) => Effect.succeed(rest), userId).pipe(
      // Nothing else refers to the soundboard, so this is down to the settings as a whole.
      Effect.catchTag("InvalidSettings", (err) =>
        refuse(`The settings would be invalid, so nothing changed:\n${err.problems.join("\n")}`),
      ),
    );
    const { id: guildId } = yield* CurrentGuild;
    yield* (yield* Voice).stop(guildId);
  });
