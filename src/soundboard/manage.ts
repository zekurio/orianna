import { Data, Effect } from "effect";
import { refuse, type UserError } from "../commands/command.ts";
import type { InvalidSettings, SoundboardConfig } from "../config.ts";
import { parseEmoji } from "../emoji.ts";
import type { FluxerError } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { GuildAccess, type MemberPermissions, type Permission } from "../permissions/rules.ts";
import { Settings } from "../settings/settings.ts";
import { isSoundName, SOUND_NAME_RULE, soundKey } from "../web/rpc.ts";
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

/** The `!sound` subcommands, which a sound's name can't start with, since `!sound stop it` stops. */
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
  permissions?: MemberPermissions,
): Effect.Effect<void, UserError | FluxerError, GuildAccess> =>
  permissions
    ? permissions.has(permission)
      ? Effect.void
      : refuse(message)
    : Effect.gen(function* () {
        if (!(yield* (yield* GuildAccess).can(userId, permission))) return yield* refuse(message);
      });

/** The name as it's stored, or why it can't be used. */
const checkName = (input: string): Effect.Effect<string, SoundProblem, Settings> =>
  Effect.gen(function* () {
    const name = soundKey(input);
    if (!isSoundName(name)) return yield* new SoundProblem({ field: "name", message: SOUND_NAME_RULE });
    const first = name.split(" ")[0]!;
    if (RESERVED.has(first)) {
      const { prefix } = yield* Settings.current;
      return yield* new SoundProblem({
        field: "name",
        message: `\`${prefix}sound ${first}\` is a command, so a sound's name can't start with ${first}.`,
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
  permissions?: MemberPermissions,
): Effect.Effect<boolean, UserError | FluxerError, GuildAccess> => {
  const check = (perms: MemberPermissions) =>
    perms.has("soundboard.manage") || (sound.addedBy === userId && perms.has("soundboard.add"));
  if (permissions) return Effect.succeed(check(permissions));
  return Effect.gen(function* () {
    return check(yield* (yield* GuildAccess).permissionsOf(userId));
  });
};

/** Human-readable file size, e.g. "8 MiB" or "512 KiB". */
function formatBytes(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  if (mib >= 1) return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
  return `${Math.ceil(bytes / 1024)} KiB`;
}

/** Checks that a file is non-empty and fits within the guild's limit, if set. */
const checkFile = (file: Uint8Array, maxFileBytes: number): Effect.Effect<void, SoundProblem> => {
  if (file.length === 0) {
    return Effect.fail(new SoundProblem({ field: "file", message: "That file is empty." }));
  }
  if (maxFileBytes > 0 && file.length > maxFileBytes) {
    return Effect.fail(
      new SoundProblem({ field: "file", message: `That file is larger than ${formatBytes(maxFileBytes)}.` }),
    );
  }
  return Effect.void;
};

/** How a sound's audio is cut and adjusted. */
export interface AudioEdit {
  readonly startMs: number;
  readonly endMs: number | null;
  readonly volume?: number;
  readonly fadeInMs?: number;
  readonly fadeOutMs?: number;
  readonly trimSilence?: boolean;
  readonly normalize?: boolean;
}

export interface NewSound extends AudioEdit {
  readonly name: string;
  readonly emoji: string | null;
  readonly file: Uint8Array;
}

export interface EditSoundChange {
  readonly name: string;
  readonly emoji: string | null;
  /** Present when replacing or re-editing the sound's audio. */
  readonly audio?: AudioEdit & {
    /** New file bytes; omit or null to re-edit the sound's current audio. */
    readonly file?: Uint8Array | null;
  };
}

/** Transcodes `file` to a browser-playable MP3 preview for members who can add or edit sounds. */
export const previewSound = (
  userId: string,
  file: Uint8Array,
  permissions?: MemberPermissions,
): Effect.Effect<Uint8Array, UserError | SoundProblem | FluxerError, SoundboardServices | Audio> =>
  Effect.gen(function* () {
    const config = yield* whileOn;
    const perms = permissions ?? (yield* (yield* GuildAccess).permissionsOf(userId));
    if (!perms.has("soundboard.add") && !perms.has("soundboard.manage")) return yield* refuse(ADD);
    yield* checkFile(file, config.maxFileBytes);
    return yield* (yield* Audio)
      .preview(file)
      .pipe(Effect.catchTag("UserError", (err) => new SoundProblem({ field: "file", message: err.message })));
  });

/** Adds a sound. `cut` says it was cut to `maxSeconds`. */
export const addSound = (
  userId: string,
  sound: NewSound,
  permissions?: MemberPermissions,
): Effect.Effect<
  { readonly sound: SoundSummary; readonly cut: boolean },
  UserError | SoundProblem | FluxerError,
  SoundboardServices | Audio
> =>
  Effect.gen(function* () {
    const config = yield* whileOn;
    yield* allow(userId, "soundboard.add", ADD, permissions);
    const name = yield* checkName(sound.name);
    const emoji = yield* checkEmoji(sound.emoji);

    const sounds = yield* Sounds;
    const count = yield* sounds.count;
    if (config.maxSounds > 0 && count >= config.maxSounds) {
      return yield* refuse(`The server has as many sounds as it keeps (${config.maxSounds}). Delete one first.`);
    }
    yield* checkFile(sound.file, config.maxFileBytes);

    const prepared = yield* (yield* Audio)
      .prepare(sound.file, {
        startMs: sound.startMs,
        endMs: sound.endMs,
        maxSeconds: config.maxSeconds,
        volume: sound.volume,
        fadeInMs: sound.fadeInMs,
        fadeOutMs: sound.fadeOutMs,
        trimSilence: sound.trimSilence,
        normalize: sound.normalize,
      })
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

/** Renames a sound, sets its emoji, and optionally edits or replaces its audio. */
export const editSound = (
  userId: string,
  id: number,
  change: EditSoundChange,
  permissions?: MemberPermissions,
): Effect.Effect<SoundSummary, UserError | SoundProblem | FluxerError, SoundboardServices | Audio> =>
  Effect.gen(function* () {
    const config = yield* whileOn;
    const sounds = yield* Sounds;
    const sound = yield* sounds.byId(id);
    if (!sound) return yield* refuse(NO_SUCH_SOUND);
    if (!(yield* mayEdit(userId, sound, permissions))) return yield* refuse(EDIT);

    const name = yield* checkName(change.name);
    const emoji = yield* checkEmoji(change.emoji);

    let preparedAudio: { readonly audio: Uint8Array; readonly durationMs: number; readonly peaks: readonly number[] } | undefined;
    if (change.audio) {
      let source: Uint8Array;
      if (change.audio.file) {
        yield* checkFile(change.audio.file, config.maxFileBytes);
        source = change.audio.file;
      } else {
        const full = yield* sounds.withAudio(id);
        if (!full) return yield* refuse(NO_SUCH_SOUND);
        source = new Uint8Array(full.audio);
      }
      const prepared = yield* (yield* Audio)
        .prepare(source, {
          startMs: change.audio.startMs,
          endMs: change.audio.endMs,
          maxSeconds: config.maxSeconds,
          volume: change.audio.volume,
          fadeInMs: change.audio.fadeInMs,
          fadeOutMs: change.audio.fadeOutMs,
          trimSilence: change.audio.trimSilence,
          normalize: change.audio.normalize,
        })
        .pipe(Effect.catchTag("UserError", (err) => new SoundProblem({ field: "file", message: err.message })));
      preparedAudio = { audio: prepared.audio, durationMs: prepared.durationMs, peaks: prepared.peaks };
    }

    const edited = yield* sounds
      .edit(id, { name, emoji, audio: preparedAudio })
      .pipe(Effect.catchTag("SoundNameTaken", () => taken(name)));
    if (!edited) return yield* refuse(NO_SUCH_SOUND);
    return edited;
  });

export const removeSound = (
  userId: string,
  id: number,
  permissions?: MemberPermissions,
): Effect.Effect<SoundSummary, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* whileOn;
    const sounds = yield* Sounds;
    const sound = yield* sounds.byId(id);
    if (!sound) return yield* refuse(NO_SUCH_SOUND);
    if (!(yield* mayEdit(userId, sound, permissions))) return yield* refuse(EDIT);
    if (!(yield* sounds.remove(id))) return yield* refuse(NO_SUCH_SOUND);
    return sound;
  });

/** Plays a sound in the member's voice channel. Answers the channel. */
export const playSound = (
  userId: string,
  sound: SoundSummary,
  permissions?: MemberPermissions,
): Effect.Effect<{ readonly channelId: string; readonly channel: string }, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    const config = yield* whileOn;
    yield* allow(userId, "soundboard.play", PLAY, permissions);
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
export const stopSounds = (
  userId: string,
  permissions?: MemberPermissions,
): Effect.Effect<void, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* whileOn;
    yield* allow(userId, "soundboard.play", PLAY, permissions);
    const { id: guildId } = yield* CurrentGuild;
    yield* (yield* Voice).stop(guildId);
  });

/** Turns the soundboard on with `config`, or replaces it. */
export const setSoundboard = (
  config: unknown,
  userId: string,
  permissions?: MemberPermissions,
): Effect.Effect<void, UserError | InvalidSettings | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* allow(userId, "soundboard.manage", MANAGE, permissions);
    yield* (yield* Settings).update((current) => Effect.succeed({ ...current, soundboard: config }), userId);
  });

/** Turns the soundboard off, keeping the sounds. */
export const disableSoundboard = (
  userId: string,
  permissions?: MemberPermissions,
): Effect.Effect<void, UserError | FluxerError, SoundboardServices> =>
  Effect.gen(function* () {
    yield* allow(userId, "soundboard.manage", MANAGE, permissions);
    yield* (yield* Settings).update(({ soundboard: _soundboard, ...rest }) => Effect.succeed(rest), userId).pipe(
      // Nothing else refers to the soundboard, so this is down to the settings as a whole.
      Effect.catchTag("InvalidSettings", (err) =>
        refuse(`The settings would be invalid, so nothing changed:\n${err.problems.join("\n")}`),
      ),
    );
    const { id: guildId } = yield* CurrentGuild;
    yield* (yield* Voice).stop(guildId);
  });
