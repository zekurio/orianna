import { and, eq } from "drizzle-orm";
import { Context, Data, Effect, Layer } from "effect";
import { Database, type DB } from "../db/index.ts";
import { sounds } from "../db/schema.ts";
import { CurrentGuild } from "../guild.ts";

// The current guild's sounds in the database. What may be stored is checked
// in manage.ts; this only keeps them.

export type Sound = typeof sounds.$inferSelect;
/** A sound without its audio, which only playing it needs. */
export type SoundSummary = Omit<Sound, "audio">;

/** The guild already has a sound by that name. */
export class SoundNameTaken extends Data.TaggedError("SoundNameTaken")<{ readonly name: string }> {}

export interface NewSoundRow {
  readonly name: string;
  readonly emoji: string | null;
  readonly audio: Uint8Array;
  readonly durationMs: number;
  readonly peaks: readonly number[];
  readonly addedBy: string;
}

/** Every column but the audio, which only playing a sound needs. */
const SUMMARY = {
  id: sounds.id,
  guildId: sounds.guildId,
  name: sounds.name,
  emoji: sounds.emoji,
  durationMs: sounds.durationMs,
  peaks: sounds.peaks,
  addedBy: sounds.addedBy,
  addedAt: sounds.addedAt,
  plays: sounds.plays,
} as const;

interface RawSoundSummaryRow {
  readonly id: number;
  readonly guild_id: string;
  readonly name: string;
  readonly emoji: string | null;
  readonly duration_ms: number;
  readonly peaks: string;
  readonly added_by: string;
  readonly added_at: number;
  readonly plays: number;
}

interface RawSoundRow extends RawSoundSummaryRow {
  readonly audio: Uint8Array;
}

function mapSummary(row: RawSoundSummaryRow): SoundSummary {
  return {
    id: row.id,
    guildId: row.guild_id,
    name: row.name,
    emoji: row.emoji,
    durationMs: row.duration_ms,
    peaks: JSON.parse(row.peaks) as number[],
    addedBy: row.added_by,
    addedAt: new Date(row.added_at),
    plays: row.plays,
  };
}

function mapSound(row: RawSoundRow): Sound {
  return {
    ...mapSummary(row),
    audio: Buffer.from(row.audio.buffer, row.audio.byteOffset, row.audio.byteLength),
  };
}

/** Weak-free strong ETag computed once per stored audio payload. */
function audioEtag(id: number, audio: Uint8Array): string {
  return `"${id}-${audio.byteLength}-${Bun.hash(audio).toString(36)}"`;
}

export class Sounds extends Context.Service<
  Sounds,
  {
    /** By name. */
    readonly list: Effect.Effect<SoundSummary[]>;
    readonly count: Effect.Effect<number>;
    readonly byId: (id: number) => Effect.Effect<SoundSummary | undefined>;
    readonly byName: (name: string) => Effect.Effect<SoundSummary | undefined>;
    /** The sound with its audio, for playing it. */
    readonly withAudio: (id: number) => Effect.Effect<Sound | undefined>;
    /** Cached HTTP ETag for `id`'s audio, if already computed since the last edit. */
    readonly peekEtag: (id: number) => Effect.Effect<string | undefined>;
    /** Audio bytes and cached ETag for HTTP serving without parsing waveform JSON. */
    readonly audioWithEtag: (
      id: number,
    ) => Effect.Effect<{ readonly audio: Uint8Array<ArrayBuffer>; readonly etag: string } | undefined>;
    readonly add: (sound: NewSoundRow) => Effect.Effect<SoundSummary, SoundNameTaken>;
    /** Undefined when there's no such sound. */
    readonly edit: (
      id: number,
      change: {
        readonly name: string;
        readonly emoji: string | null;
        readonly audio?: {
          readonly audio: Uint8Array;
          readonly durationMs: number;
          readonly peaks: readonly number[];
        };
      },
    ) => Effect.Effect<SoundSummary | undefined, SoundNameTaken>;
    /** False when there was no such sound. */
    readonly remove: (id: number) => Effect.Effect<boolean>;
    /** Counts a play. */
    readonly played: (id: number) => Effect.Effect<void>;
  }
>()("orianna/Sounds") {
  static readonly layer = Layer.effect(
    Sounds,
    Effect.gen(function* () {
      const db = yield* Database;
      const { id: guildId } = yield* CurrentGuild;
      const stmts = statementsFor(db);
      // Cached per-guild list (invalidated on add/edit/remove) and ETag map
      // (invalidated on audio edit/remove) so soundboard RPCs and HTTP 304s
      // avoid reparsing waveform JSON or re-reading SQLite BLOBs.
      let cachedList: SoundSummary[] | undefined;
      const etags = new Map<number, string>();

      return {
        list: Effect.sync(() => {
          if (cachedList === undefined) {
            cachedList = stmts.list().all(guildId).map(mapSummary);
          }
          return cachedList.slice();
        }),

        count: Effect.sync(() => (cachedList !== undefined ? cachedList.length : (stmts.count().get(guildId)?.n ?? 0))),

        byId: (id) =>
          Effect.sync(() => {
            const row = stmts.byId().get(guildId, id);
            return row ? mapSummary(row) : undefined;
          }),

        byName: (name) =>
          Effect.sync(() => {
            const row = stmts.byName().get(guildId, name);
            return row ? mapSummary(row) : undefined;
          }),

        withAudio: (id) =>
          Effect.sync(() => {
            const row = stmts.withAudio().get(guildId, id);
            return row ? mapSound(row) : undefined;
          }),

        peekEtag: (id) => Effect.sync(() => etags.get(id)),

        audioWithEtag: (id) =>
          Effect.sync(() => {
            const row = stmts.audioOnly().get(guildId, id);
            if (!row) {
              etags.delete(id);
              return undefined;
            }
            const raw = row.audio;
            const audio = new Uint8Array(raw.buffer as ArrayBuffer, raw.byteOffset, raw.byteLength);
            let etag = etags.get(id);
            if (etag === undefined) {
              etag = audioEtag(id, audio);
              etags.set(id, etag);
            }
            return { audio, etag };
          }),

        add: (sound) =>
          Effect.gen(function* () {
            // Everything here runs synchronously, so nothing can take the name in between.
            if (stmts.hasName().get(guildId, sound.name)) {
              return yield* new SoundNameTaken({ name: sound.name });
            }
            const inserted = db
              .insert(sounds)
              .values({
                guildId,
                name: sound.name,
                emoji: sound.emoji,
                audio: Buffer.from(sound.audio),
                durationMs: sound.durationMs,
                peaks: [...sound.peaks],
                addedBy: sound.addedBy,
                addedAt: new Date(),
                plays: 0,
              })
              .returning(SUMMARY)
              .get()!;
            cachedList = undefined;
            etags.delete(inserted.id);
            return inserted;
          }),

        edit: (id, change) =>
          Effect.gen(function* () {
            if (stmts.nameTakenByOther().get(guildId, change.name, id)) {
              return yield* new SoundNameTaken({ name: change.name });
            }
            const updated = db
              .update(sounds)
              .set({
                name: change.name,
                emoji: change.emoji,
                ...(change.audio
                  ? {
                      audio: Buffer.from(change.audio.audio),
                      durationMs: change.audio.durationMs,
                      peaks: [...change.audio.peaks],
                    }
                  : {}),
              })
              .where(and(eq(sounds.guildId, guildId), eq(sounds.id, id)))
              .returning(SUMMARY)
              .get();
            cachedList = undefined;
            if (change.audio) etags.delete(id);
            return updated;
          }),

        remove: (id) =>
          Effect.sync(() => {
            const removed = stmts.remove().get(guildId, id) != null;
            if (removed) {
              cachedList = undefined;
              etags.delete(id);
            }
            return removed;
          }),

        played: (id) =>
          Effect.sync(() => {
            stmts.played().run(guildId, id);
            if (cachedList !== undefined) {
              for (let i = 0; i < cachedList.length; i++) {
                const entry = cachedList[i]!;
                if (entry.id === id) {
                  cachedList[i] = { ...entry, plays: entry.plays + 1 };
                  break;
                }
              }
            }
          }),
      };
    }),
  );
}

function makeSoundStatements(db: DB) {
  const client = db.$client;
  const lazy = <T>(build: () => T) => {
    let stmt: T | undefined;
    return () => (stmt ??= build());
  };
  return {
    list: lazy(() =>
      client.query<RawSoundSummaryRow, [string]>(
        "SELECT id, guild_id, name, emoji, duration_ms, peaks, added_by, added_at, plays FROM sounds WHERE guild_id = ?1 ORDER BY name ASC",
      ),
    ),
    count: lazy(() => client.query<{ readonly n: number }, [string]>("SELECT COUNT(*) AS n FROM sounds WHERE guild_id = ?1")),
    byId: lazy(() =>
      client.query<RawSoundSummaryRow, [string, number]>(
        "SELECT id, guild_id, name, emoji, duration_ms, peaks, added_by, added_at, plays FROM sounds WHERE guild_id = ?1 AND id = ?2",
      ),
    ),
    byName: lazy(() =>
      client.query<RawSoundSummaryRow, [string, string]>(
        "SELECT id, guild_id, name, emoji, duration_ms, peaks, added_by, added_at, plays FROM sounds WHERE guild_id = ?1 AND name = ?2",
      ),
    ),
    hasName: lazy(() =>
      client.query<{ readonly one: number }, [string, string]>(
        "SELECT 1 AS one FROM sounds WHERE guild_id = ?1 AND name = ?2",
      ),
    ),
    withAudio: lazy(() =>
      client.query<RawSoundRow, [string, number]>(
        "SELECT id, guild_id, name, emoji, audio, duration_ms, peaks, added_by, added_at, plays FROM sounds WHERE guild_id = ?1 AND id = ?2",
      ),
    ),
    audioOnly: lazy(() =>
      client.query<{ readonly audio: Uint8Array }, [string, number]>(
        "SELECT audio FROM sounds WHERE guild_id = ?1 AND id = ?2",
      ),
    ),
    nameTakenByOther: lazy(() =>
      client.query<{ readonly id: number }, [string, string, number]>(
        "SELECT id FROM sounds WHERE guild_id = ?1 AND name = ?2 AND id != ?3",
      ),
    ),
    remove: lazy(() =>
      client.query<{ readonly id: number }, [string, number]>(
        "DELETE FROM sounds WHERE guild_id = ?1 AND id = ?2 RETURNING id",
      ),
    ),
    played: lazy(() =>
      client.query<null, [string, number]>("UPDATE sounds SET plays = plays + 1 WHERE guild_id = ?1 AND id = ?2"),
    ),
  };
}

const soundStatements = new WeakMap<DB, ReturnType<typeof makeSoundStatements>>();

function statementsFor(db: DB) {
  let stmts = soundStatements.get(db);
  if (!stmts) {
    stmts = makeSoundStatements(db);
    soundStatements.set(db, stmts);
  }
  return stmts;
}
