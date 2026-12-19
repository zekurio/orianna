import { and, asc, count, eq, ne, sql } from "drizzle-orm";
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

      return {
        list: Effect.sync(() => stmts.list().all({ guildId })),

        count: Effect.sync(() => stmts.count().get({ guildId })?.n ?? 0),

        byId: (id) => Effect.sync(() => stmts.byId().get({ guildId, id })),

        byName: (name) => Effect.sync(() => stmts.byName().get({ guildId, name })),

        withAudio: (id) => Effect.sync(() => stmts.withAudio().get({ guildId, id })),

        add: (sound) =>
          Effect.gen(function* () {
            // Everything here runs synchronously, so nothing can take the name in between.
            if (stmts.hasName().get({ guildId, name: sound.name })) {
              return yield* new SoundNameTaken({ name: sound.name });
            }
            return db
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
          }),

        edit: (id, change) =>
          Effect.gen(function* () {
            if (stmts.nameTakenByOther().get({ guildId, name: change.name, id })) {
              return yield* new SoundNameTaken({ name: change.name });
            }
            return db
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
          }),

        remove: (id) => Effect.sync(() => stmts.remove().get({ guildId, id }) !== undefined),

        played: (id) =>
          Effect.sync(() => {
            stmts.played().run({ guildId, id });
          }),
      };
    }),
  );
}

function makeSoundStatements(db: DB) {
  const lazy = <T>(build: () => T) => {
    let stmt: T | undefined;
    return () => (stmt ??= build());
  };
  return {
    list: lazy(() =>
      db
        .select(SUMMARY)
        .from(sounds)
        .where(eq(sounds.guildId, sql.placeholder("guildId")))
        .orderBy(asc(sounds.name))
        .prepare(),
    ),
    count: lazy(() =>
      db.select({ n: count() }).from(sounds).where(eq(sounds.guildId, sql.placeholder("guildId"))).prepare(),
    ),
    byId: lazy(() =>
      db
        .select(SUMMARY)
        .from(sounds)
        .where(and(eq(sounds.guildId, sql.placeholder("guildId")), eq(sounds.id, sql.placeholder("id"))))
        .prepare(),
    ),
    byName: lazy(() =>
      db
        .select(SUMMARY)
        .from(sounds)
        .where(and(eq(sounds.guildId, sql.placeholder("guildId")), eq(sounds.name, sql.placeholder("name"))))
        .prepare(),
    ),
    hasName: lazy(() =>
      db
        .select({ one: sql<number>`1` })
        .from(sounds)
        .where(and(eq(sounds.guildId, sql.placeholder("guildId")), eq(sounds.name, sql.placeholder("name"))))
        .prepare(),
    ),
    withAudio: lazy(() =>
      db
        .select()
        .from(sounds)
        .where(and(eq(sounds.guildId, sql.placeholder("guildId")), eq(sounds.id, sql.placeholder("id"))))
        .prepare(),
    ),
    nameTakenByOther: lazy(() =>
      db
        .select({ id: sounds.id })
        .from(sounds)
        .where(
          and(
            eq(sounds.guildId, sql.placeholder("guildId")),
            eq(sounds.name, sql.placeholder("name")),
            ne(sounds.id, sql.placeholder("id")),
          ),
        )
        .prepare(),
    ),
    remove: lazy(() =>
      db
        .delete(sounds)
        .where(and(eq(sounds.guildId, sql.placeholder("guildId")), eq(sounds.id, sql.placeholder("id"))))
        .returning({ id: sounds.id })
        .prepare(),
    ),
    played: lazy(() =>
      db
        .update(sounds)
        .set({ plays: sql`${sounds.plays} + 1` })
        .where(and(eq(sounds.guildId, sql.placeholder("guildId")), eq(sounds.id, sql.placeholder("id"))))
        .prepare(),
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
