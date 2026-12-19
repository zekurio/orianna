import { Context, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";
import type { GuildServices } from "../guilds.ts";
import type { MemberPermissions } from "../permissions/rules.ts";

// The calls the app makes to the bot. handlers.ts implements them and
// app/api.ts calls them, both from these schemas, so the two sides agree on
// what goes over the wire and check it when it arrives.

/** The browser has no session, or it ran out. */
export class SignedOut extends Schema.TaggedError<SignedOut>()("SignedOut", {}) {}

/** The call is about a guild the member isn't in, or the bot isn't in anymore. */
export class NotMember extends Schema.TaggedError<NotMember>()("NotMember", {}) {}

/** Who's making a call, for the handlers. */
export class CurrentMember extends Context.Service<
  CurrentMember,
  {
    readonly userId: string;
    /** The guild a call is about, from its `guildId`; unset for calls about no guild. */
    readonly guild:
      | {
          readonly id: string;
          /** The guild owner or a member with Administrator. */
          readonly admin: boolean;
          /** Computed once during authentication; server-only and never serialized. */
          readonly permissions: MemberPermissions;
          /** Resolved guild service context; server-only and never serialized. */
          readonly context: Context.Context<GuildServices>;
        }
      | undefined;
  }
>()("orianna/web/CurrentMember") {}

/**
 * Every call needs someone signed in. A call with a `guildId` in its payload
 * is about that guild, and needs them to be a member of it.
 */
export class Authentication extends RpcMiddleware.Service<Authentication, { provides: CurrentMember }>()(
  "orianna/web/Authentication",
  { error: Schema.Union([SignedOut, NotMember]) },
) {}

/** Logs each call, what came of it and how long it took. Only the bot has it. */
export class CallLog extends RpcMiddleware.Service<CallLog>()("orianna/web/CallLog") {}

/**
 * An answer the bot builds itself, already in the shape it has as JSON:
 * sent and read as it is. Struct and union codecs walk and copy every
 * element on every call, which for long lists like the soundboard's sounds
 * costs more than the call itself. The objects have to list their fields in
 * the order the schema does, so the JSON stays the same.
 *
 * Only for answers. What the app sends is checked field by field.
 */
const asIs = <T>(is: (u: unknown) => u is T, expected: string) =>
  Schema.declare(is, { expected, toCodecJson: () => undefined });

/** A list from {@link asIs}, typed by the schema of its elements. */
const listOf = <S extends Schema.Top>(_element: S) =>
  asIs((u): u is ReadonlyArray<S["Type"]> => Array.isArray(u), "an array");

/** Which guild a call is about. */
const GuildId = Schema.String.check(Schema.isPattern(/^[0-9]+$/));

/** A guild the bot and the member are both in, and what the member may do there. */
export const GuildInfo = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  iconUrl: Schema.NullOr(Schema.String),
  /** The guild owner or a member with Administrator, who may change the bot settings. */
  admin: Schema.Boolean,
  /** The member has `karma.config` there, so may change karma. */
  configKarma: Schema.Boolean,
  /** The member has `soundboard.manage` there, so may set up the soundboard. */
  manageSoundboard: Schema.Boolean,
  /** What commands start with there. */
  prefix: Schema.String,
});
export type GuildInfo = typeof GuildInfo.Type;

export const Session = Schema.Struct({
  /** The guilds the bot and the member share, by name. */
  guilds: listOf(GuildInfo),
  user: Schema.Struct({
    id: Schema.String,
    /** The display name, or the username without one. */
    name: Schema.String,
    /** The username, with the discriminator on instances that use them, like `orianna#0001`. */
    tag: Schema.String,
    avatarUrl: Schema.String,
  }),
  /**
   * Where the instance serves its pictures of Unicode emoji, as
   * `<emojiImages>/<codepoints>.svg`, the way Fluxer's own client draws them.
   */
  emojiImages: Schema.String,
});
export type Session = typeof Session.Type;

/** The bot won't do what the member asked, and says why. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { message: Schema.String }) {}

/** An emoji as the app draws it: the Unicode emoji, or `<:name:id>` with its picture. */
const EmojiInfo = Schema.Struct({ emoji: Schema.String, url: Schema.NullOr(Schema.String) });
export type EmojiInfo = typeof EmojiInfo.Type;

/** A member on the karma scoreboard. */
export const KarmaEntry = Schema.Struct({
  /** Their place, shared with those who have as much: 1, 1, 3. */
  rank: Schema.Finite,
  userId: Schema.String,
  name: Schema.String,
  avatarUrl: Schema.String,
  value: Schema.Finite,
});
export type KarmaEntry = typeof KarmaEntry.Type;

/** The karma scoreboard while karma is on. */
export const KarmaBoard = Schema.Struct({
  /** Most karma first, members who left aside. */
  top: listOf(KarmaEntry),
});
export type KarmaBoard = typeof KarmaBoard.Type;

const GuildSummary = Schema.Struct({ id: Schema.String, name: Schema.String, iconUrl: Schema.NullOr(Schema.String) });

/** The member's karma in a guild where it's on, and how voting goes there. */
export const KarmaStanding = Schema.Struct({
  guild: GuildSummary,
  own: Schema.Finite,
  /** Their place on the scoreboard; null at 0 karma, where nobody has one. */
  rank: Schema.NullOr(Schema.Finite),
  upvotes: Schema.Array(EmojiInfo),
  downvotes: Schema.Array(EmojiInfo),
  votesPerHour: Schema.Finite,
  /** How many of {@link votesPerHour} the member has left right now. */
  votesLeft: Schema.Finite,
  /** With none left, when the next one comes back, in ms since the epoch. */
  nextVoteAt: Schema.NullOr(Schema.Finite),
  /** The member is on the blocklist, so their votes don't count. */
  blocked: Schema.Boolean,
  penalty: Schema.Boolean,
});
export type KarmaStanding = typeof KarmaStanding.Type;

/** The member's karma in a guild where it's off, kept for when it's back on. */
export const KarmaOff = Schema.Struct({ guild: GuildSummary, own: Schema.Finite, off: Schema.Literal(true) });
export type KarmaOff = typeof KarmaOff.Type;

const KarmaRuleInput = Schema.Struct({
  when: Schema.Literals(["above", "below"]),
  value: Schema.Number.check(Schema.isInt({ message: "A whole number." })),
  action: Schema.Literals(["role", "message", "kick", "ban"]),
  roleId: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});
export type KarmaRuleInput = typeof KarmaRuleInput.Type;

/**
 * Karma as members with `karma.config` set it: the `karma` section of the
 * settings. The form checks the numbers before it sends anything; the bot
 * checks the rest with the settings, and its problems come back with their
 * paths, like `/karma/upvotes/0: …`.
 */
export const KarmaInput = Schema.Struct({
  upvotes: Schema.Array(Schema.String),
  downvotes: Schema.Array(Schema.String),
  votesPerHour: Schema.Number.check(
    Schema.isInt({ message: "A whole number, 1 or more." }),
    Schema.isGreaterThanOrEqualTo(1, { message: "A whole number, 1 or more." }),
  ),
  penalty: Schema.Boolean,
  /** User IDs. */
  blocklist: Schema.Array(Schema.String),
  rules: Schema.Array(KarmaRuleInput),
});
export type KarmaInput = typeof KarmaInput.Type;

/** One of the server's custom emoji, for the emoji pickers. */
const ServerEmoji = Schema.Struct({ text: Schema.String, name: Schema.String, url: Schema.String });

/** What the karma settings form needs. */
export const KarmaSetup = Schema.Struct({
  on: Schema.Boolean,
  /** As it's set now, or what turning it on starts with. */
  config: KarmaInput,
  /** Names of the blocked members still in the server, by user ID. */
  blocked: Schema.Record(Schema.String, Schema.String),
  /** Roles, highest first, @everyone left out. */
  roles: listOf(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** The server's custom emoji. */
  emojis: listOf(ServerEmoji),
});
export type KarmaSetup = typeof KarmaSetup.Type;

/**
 * The settings didn't validate, one line per problem, each starting with its
 * path in the settings, like `/polls/defaultHours: Expected …`.
 */
export class SettingsRejected extends Schema.TaggedError<SettingsRejected>()("SettingsRejected", {
  problems: Schema.Array(Schema.String),
}) {}

/** What the Admin tab needs to show and change the bot settings. */
export const AdminSetup = Schema.Struct({
  /**
   * The bot settings with defaults filled in, as `!settings export` gives
   * them. The settings schema in src/config.ts says what's in them; the bot
   * checks them again on every change.
   */
  settings: asIs((_): _ is unknown => true, "the settings"),
  /** Text channels, in the order the client lists them. */
  channels: listOf(Schema.Struct({ id: Schema.String, name: Schema.String, nsfw: Schema.Boolean })),
  /** Roles, highest first, @everyone left out. */
  roles: listOf(Schema.Struct({ id: Schema.String, name: Schema.String, color: Schema.Finite })),
  /** The server's custom emoji. */
  emojis: listOf(ServerEmoji),
  /** Every permission a rule can name. */
  permissions: listOf(Schema.String),
});
export type AdminSetup = typeof AdminSetup.Type;

/** A change to the bot settings, as `!settings log` lists it. */
export const SettingsChangeInfo = Schema.Struct({
  /** In milliseconds since 1970. */
  at: Schema.Finite,
  /** Null when the bot stored the first settings itself. */
  by: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.NullOr(Schema.String) })),
  source: Schema.Literals(["defaults", "command"]),
  sections: Schema.Array(Schema.String),
});
export type SettingsChangeInfo = typeof SettingsChangeInfo.Type;

/** How many slices a sound's waveform has; see `peaks` in src/db/schema.ts. */
export const PEAKS = 48;

/** Waveform peaks from the database (`0..100` integers), sent as they are. */
const Peaks = listOf(Schema.Finite);

/** The characters a sound's name may have: letters of any language, digits, spaces and some punctuation. */
const SOUND_NAME = /^[\p{L}\p{M}\p{N} _.,'’!?&+()-]+$/u;
const SOUND_NAME_LENGTH = 32;

/** What's wrong with a sound's name that {@link isSoundName} turns down. */
export const SOUND_NAME_RULE = `Use up to ${SOUND_NAME_LENGTH} letters, digits, spaces and - _ . , ' ! ? & + ( ).`;

/**
 * A sound's name as it's kept and looked up: lowercase, with single spaces,
 * and without the double quotes members put around a name with spaces.
 */
export function soundKey(input: string): string {
  return input
    .normalize("NFC")
    .replace(/["“”„‟«»]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Whether a name from {@link soundKey} can be a sound's. Double quotes, backticks and markdown would trip up commands and replies. */
export function isSoundName(name: string): boolean {
  return SOUND_NAME.test(name) && [...name].length <= SOUND_NAME_LENGTH;
}

/** A sound on the soundboard. */
export const SoundInfo = Schema.Struct({
  id: Schema.Finite,
  name: Schema.String,
  emoji: Schema.NullOr(EmojiInfo),
  durationMs: Schema.Finite,
  /** {@link PEAKS} loudnesses from 0 to 100, left to right. */
  peaks: Peaks,
  plays: Schema.Finite,
  /** The member who added it; `name` is null once they've left the server. */
  addedBy: Schema.Struct({ id: Schema.String, name: Schema.NullOr(Schema.String) }),
  /** In ms since the epoch. */
  addedAt: Schema.Finite,
  /** The member may rename or delete it: it's their own, or they have `soundboard.manage`. */
  editable: Schema.Boolean,
});
export type SoundInfo = typeof SoundInfo.Type;

/** The `soundboard` section of the settings, as members with `soundboard.manage` set it. */
export const SoundboardInput = Schema.Struct({
  maxSeconds: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "0 seconds or more." })),
  maxSounds: Schema.Number.check(
    Schema.isInt({ message: "A whole number, 0 or more." }),
    Schema.isGreaterThanOrEqualTo(0, { message: "A whole number, 0 or more." }),
  ),
  maxFileBytes: Schema.Number.check(
    Schema.isInt({ message: "A whole number, 0 or more." }),
    Schema.isGreaterThanOrEqualTo(0, { message: "A whole number, 0 or more." }),
  ),
  idleMinutes: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "0 minutes or more." })),
});
export type SoundboardInput = typeof SoundboardInput.Type;

/** What the soundboard page shows. */
export const Soundboard = Schema.Struct({
  on: Schema.Boolean,
  /** As it's set now, or what turning it on starts with. */
  config: SoundboardInput,
  /** By name; empty while the soundboard is off. */
  sounds: listOf(SoundInfo),
  /** The member has `soundboard.play`. */
  canPlay: Schema.Boolean,
  /** The member has `soundboard.add`. */
  canAdd: Schema.Boolean,
  /** The member has `soundboard.manage`. */
  canManage: Schema.Boolean,
  /** The server's custom emoji, for sound buttons; empty for members who can't add sounds. */
  emojis: listOf(ServerEmoji),
});
export type Soundboard = typeof Soundboard.Type;

/** What changes while the soundboard page is open, which it asks for every so often. */
export const SoundboardVoice = Schema.Struct({
  /** The voice channel the member is in, where their sounds play; null when they're in none. */
  voice: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** What the bot is playing in the server right now, if anything. */
  playing: Schema.NullOr(
    Schema.Struct({
      soundId: Schema.Finite,
      channelId: Schema.String,
      /** In ms since the epoch. */
      startedAt: Schema.Finite,
    }),
  ),
});
export type SoundboardVoice = typeof SoundboardVoice.Type;

/** A sound wasn't added or changed because of one of its fields, which the form marks. */
export class SoundRejected extends Schema.TaggedError<SoundRejected>()("SoundRejected", {
  field: Schema.Literals(["name", "emoji", "file"]),
  message: Schema.String,
}) {}

/** How a sound's audio is cut and adjusted. */
export const SoundAudioEdit = Schema.Struct({
  /** Where the sound starts in the file, in ms. */
  startMs: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Where it ends; null for the end of the file. Cut to `maxSeconds` when set. */
  endMs: Schema.NullOr(Schema.Number.check(Schema.isGreaterThan(0))),
  /** Linear volume multiplier (1 = unchanged). */
  volume: Schema.Number.check(Schema.isGreaterThan(0)),
  /** Fade-in length in ms. */
  fadeInMs: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Fade-out length in ms. */
  fadeOutMs: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Strip leading silence. */
  trimSilence: Schema.Boolean,
  /** Even out loudness with loudnorm. */
  normalize: Schema.Boolean,
});
export type SoundAudioEdit = typeof SoundAudioEdit.Type;

/** A new sound, from a file the member picked and the part of it they kept. */
const NewSound = Schema.Struct({
  guildId: GuildId,
  name: Schema.String,
  /** A Unicode emoji or `<:name:id>`; null for none. */
  emoji: Schema.NullOr(Schema.String),
  /** Any audio or video file ffmpeg reads. */
  file: Schema.Uint8Array,
  ...SoundAudioEdit.fields,
});

/** Optional audio change when editing an existing sound. */
const EditSoundAudio = Schema.Struct({
  ...SoundAudioEdit.fields,
  /** Replacement file; null to re-edit the sound's stored audio. */
  file: Schema.NullOr(Schema.Uint8Array),
});

/** A command option, as `!help` shows it. */
const CommandOption = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  /** Like `<name>`, `[reason...]` or `<image: attachment or link>`. */
  usage: Schema.String,
});

/** A command the member may run. */
export const CommandInfo = Schema.Struct({
  /** What goes after the prefix, like `karma set`. */
  name: Schema.String,
  /** One line, like `!help` lists it. */
  description: Schema.String,
  /** What `!help <command>` adds to the description; null when nothing. */
  details: Schema.NullOr(Schema.String),
  /** The options in the order they're given, as `!help` shows them. */
  usage: Schema.String,
  options: Schema.Array(CommandOption),
  /** The permission it takes, null when everyone may run it. */
  permission: Schema.NullOr(Schema.String),
  /** Only the guild owner and members with Administrator may run it. */
  adminOnly: Schema.Boolean,
});
export type CommandInfo = typeof CommandInfo.Type;

/** A feature's commands, like karma's, or the general ones. */
export const CommandSection = Schema.Struct({
  /** Like `Karma`, `Polls` or `General`. */
  title: Schema.String,
  commands: Schema.Array(CommandInfo),
});
export type CommandSection = typeof CommandSection.Type;

/** A Unicode emoji for the picker, named the way Fluxer names it. */
export interface UnicodeEmoji {
  readonly unicode: string;
  /** Without the colons, like `star`. */
  readonly name: string;
  /** Every name and keyword it can be found by, in lowercase. */
  readonly terms: readonly string[];
}

/** One of Fluxer's emoji categories, like People or Food. */
export interface EmojiCategory {
  readonly label: string;
  readonly emojis: readonly UnicodeEmoji[];
}

export const WebRpcs = RpcGroup.make(
  /** Who is signed in, and what the app needs to show them. */
  Rpc.make("session", { success: Session }),
  /** The commands the member may run, like `!help` lists them, in the order the bot has them. */
  Rpc.make("commands", { payload: { guildId: GuildId }, success: listOf(CommandSection) }),
  /** The bot settings and what they can name, for the Admin tab. */
  Rpc.make("adminSetup", { payload: { guildId: GuildId }, success: AdminSetup, error: Refused }),
  /**
   * Replaces the given sections of the bot settings, and removes those given
   * as null, leaving the rest as it is. Answers the sections that changed.
   */
  Rpc.make("saveSettings", {
    payload: { guildId: GuildId, sections: Schema.Record(Schema.String, Schema.Unknown) },
    success: Schema.Array(Schema.String),
    error: Schema.Union([Refused, SettingsRejected]),
  }),
  /** Replaces all bot settings, like `!settings import`. Answers the sections that changed. */
  Rpc.make("importSettings", {
    payload: { guildId: GuildId, document: Schema.Unknown },
    success: Schema.Array(Schema.String),
    error: Schema.Union([Refused, SettingsRejected]),
  }),
  /** The latest changes to the bot settings, newest first, like `!settings log`. */
  Rpc.make("settingsLog", {
    payload: { guildId: GuildId },
    success: listOf(SettingsChangeInfo),
    error: Refused,
  }),
  /** The karma scoreboard, null while karma is off. */
  Rpc.make("karma", { payload: { guildId: GuildId }, success: Schema.NullOr(KarmaBoard) }),
  /** Members with karma whose names match `query`, most karma first. */
  Rpc.make("karmaSearch", {
    payload: { guildId: GuildId, query: Schema.String.check(Schema.isMaxLength(100)) },
    success: listOf(KarmaEntry),
  }),
  /** The member's karma in each guild they share with the bot, by guild name. */
  Rpc.make("myKarma", { success: listOf(Schema.Union([KarmaStanding, KarmaOff])) }),
  /** The karma settings, for members with `karma.config`. */
  Rpc.make("karmaSetup", { payload: { guildId: GuildId }, success: KarmaSetup, error: Refused }),
  /** Turns karma on with these settings, or changes them. */
  Rpc.make("setKarma", {
    payload: { guildId: GuildId, karma: KarmaInput },
    error: Schema.Union([Refused, SettingsRejected]),
  }),
  /** Turns karma off. Members keep their karma for when it's back on. */
  Rpc.make("disableKarma", { payload: { guildId: GuildId }, error: Refused }),
  /** The soundboard and what the member may do with it. */
  Rpc.make("soundboard", { payload: { guildId: GuildId }, success: Soundboard }),
  /** The member's voice channel and what the bot plays, which the page asks for again and again. */
  Rpc.make("soundboardVoice", { payload: { guildId: GuildId }, success: SoundboardVoice }),
  /** Plays a sound in the member's voice channel, cutting off the one before. */
  Rpc.make("playSound", { payload: { guildId: GuildId, id: Schema.Number }, error: Refused }),
  /** Transcodes a file to a compact MP3 when the browser can't decode it for preview. */
  Rpc.make("previewSound", {
    payload: { guildId: GuildId, file: Schema.Uint8Array },
    success: Schema.Uint8Array,
    error: Schema.Union([Refused, SoundRejected]),
  }),
  /** Adds a sound, for members with `soundboard.add`. */
  Rpc.make("addSound", {
    payload: NewSound.fields,
    success: SoundInfo,
    error: Schema.Union([Refused, SoundRejected]),
  }),
  /** Renames a sound, changes its emoji, or edits/replaces its audio. */
  Rpc.make("editSound", {
    payload: {
      guildId: GuildId,
      id: Schema.Number,
      name: Schema.String,
      emoji: Schema.NullOr(Schema.String),
      audio: Schema.optionalKey(EditSoundAudio),
    },
    success: SoundInfo,
    error: Schema.Union([Refused, SoundRejected]),
  }),
  Rpc.make("removeSound", { payload: { guildId: GuildId, id: Schema.Number }, error: Refused }),
  /** Turns the soundboard on with these settings, or changes them, for members with `soundboard.manage`. */
  Rpc.make("setSoundboard", {
    payload: { guildId: GuildId, soundboard: SoundboardInput },
    error: Schema.Union([Refused, SettingsRejected]),
  }),
  /** Turns the soundboard off. The sounds stay for when it's back on. */
  Rpc.make("disableSoundboard", { payload: { guildId: GuildId }, error: Refused }),
)
  .middleware(Authentication)
  // The last middleware runs first, so calls that don't get past
  // Authentication are logged too.
  .middleware(CallLog);

/**
 * Why a sign-in failed, in the `error` query parameter the callback sends the
 * browser back to the app with.
 */
export const SignInError = Schema.Literals(["denied", "expired", "failed"]);
export type SignInError = typeof SignInError.Type;
