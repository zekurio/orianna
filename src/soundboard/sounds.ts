import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import { Context, Data, Effect, Layer } from "effect";
import { Database } from "../db/index.ts";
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

      /** The guild's sounds with that name, without their audio. */
      const named = (name: string) =>
        db
          .select(SUMMARY)
          .from(sounds)
          .where(and(eq(sounds.guildId, guildId), eq(sounds.name, name)));

      return {
        list: Effect.sync(() =>
          db.select(SUMMARY).from(sounds).where(eq(sounds.guildId, guildId)).orderBy(asc(sounds.name)).all(),
        ),

        count: Effect.sync(
          () => db.select({ n: count() }).from(sounds).where(eq(sounds.guildId, guildId)).get()?.n ?? 0,
        ),

        byId: (id) =>
          Effect.sync(() =>
            db
              .select(SUMMARY)
              .from(sounds)
              .where(and(eq(sounds.guildId, guildId), eq(sounds.id, id)))
              .get(),
          ),

        byName: (name) => Effect.sync(() => named(name).get()),

        withAudio: (id) =>
          Effect.sync(() =>
            db
              .select()
              .from(sounds)
              .where(and(eq(sounds.guildId, guildId), eq(sounds.id, id)))
              .get(),
          ),

        add: (sound) =>
          Effect.gen(function* () {
            // Everything here runs synchronously, so nothing can take the name in between.
            if (named(sound.name).get()) return yield* new SoundNameTaken({ name: sound.name });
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
            const taken = db
              .select({ id: sounds.id })
              .from(sounds)
              .where(and(eq(sounds.guildId, guildId), eq(sounds.name, change.name), ne(sounds.id, id)))
              .get();
            if (taken) return yield* new SoundNameTaken({ name: change.name });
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

        remove: (id) =>
          Effect.sync(
            () =>
              db
                .delete(sounds)
                .where(and(eq(sounds.guildId, guildId), eq(sounds.id, id)))
                .returning({ id: sounds.id })
                .get() !== undefined,
          ),

        played: (id) =>
          Effect.sync(() => {
            db.update(sounds)
              .set({ plays: sql`${sounds.plays} + 1` })
              .where(and(eq(sounds.guildId, guildId), eq(sounds.id, id)))
              .run();
          }),
      };
    }),
  );
}
