import { eq, lt, sql } from "drizzle-orm";
import { Clock, Context, Duration, Effect, Layer } from "effect";
import { Database } from "../db/index.ts";
import { webSessions } from "../db/schema.ts";

/** The cookie that holds a member's session token. */
export const SESSION_COOKIE = "orianna_session";
/** How long a member stays signed in. */
export const SESSION_TTL = Duration.days(30);
/** Max valid sessions kept in memory to skip SQLite reads on repeated calls. */
const CACHE_MAX = 512;

interface CachedSession {
  readonly userId: string;
  readonly expiresAt: number;
}

/** Who is signed in to the web interface, by the token in their session cookie. */
export class Sessions extends Context.Service<
  Sessions,
  {
    /** Signs `userId` in and returns the token for the cookie. */
    readonly create: (userId: string) => Effect.Effect<string>;
    /** The user a token signs in, unless it's unknown or expired. */
    readonly find: (token: string) => Effect.Effect<string | undefined>;
    readonly remove: (token: string) => Effect.Effect<void>;
  }
>()("orianna/Sessions") {
  static readonly layer = Layer.effect(
    Sessions,
    Effect.gen(function* () {
      const db = yield* Database;
      const pruneExpired = db.delete(webSessions).where(lt(webSessions.expiresAt, sql.placeholder("now"))).prepare();
      const insertSession = db
        .insert(webSessions)
        .values({
          tokenHash: sql.placeholder("tokenHash"),
          userId: sql.placeholder("userId"),
          createdAt: sql.placeholder("createdAt"),
          expiresAt: sql.placeholder("expiresAt"),
        })
        .prepare();
      const selectSession = db
        .select({ userId: webSessions.userId, expiresAt: webSessions.expiresAt })
        .from(webSessions)
        .where(eq(webSessions.tokenHash, sql.placeholder("tokenHash")))
        .prepare();
      const deleteSession = db.delete(webSessions).where(eq(webSessions.tokenHash, sql.placeholder("tokenHash"))).prepare();

      // Bounded LRU keyed by hashed token; only valid sessions are stored.
      const cache = new Map<string, CachedSession>();
      const remember = (tokenHash: string, userId: string, expiresAt: number) => {
        cache.delete(tokenHash);
        cache.set(tokenHash, { userId, expiresAt });
        if (cache.size > CACHE_MAX) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
      };

      return {
        create: (userId) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const token = randomToken();
            const tokenHash = hash(token);
            const expiresAt = now + Duration.toMillis(SESSION_TTL);
            // Expired sessions go whenever someone signs in, which keeps the table small.
            pruneExpired.run({ now });
            for (const [key, entry] of cache) {
              if (entry.expiresAt <= now) cache.delete(key);
            }
            insertSession.run({
              tokenHash,
              userId,
              createdAt: new Date(now),
              expiresAt: new Date(expiresAt),
            });
            remember(tokenHash, userId, expiresAt);
            return token;
          }),
        find: (token) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const tokenHash = hash(token);
            const cached = cache.get(tokenHash);
            if (cached !== undefined) {
              if (cached.expiresAt > now) {
                cache.delete(tokenHash);
                cache.set(tokenHash, cached);
                return cached.userId;
              }
              cache.delete(tokenHash);
              return undefined;
            }
            const row = selectSession.get({ tokenHash });
            if (!row) return undefined;
            const expiresAt = row.expiresAt.getTime();
            if (expiresAt <= now) return undefined;
            remember(tokenHash, row.userId, expiresAt);
            return row.userId;
          }),
        remove: (token) =>
          Effect.sync(() => {
            const tokenHash = hash(token);
            cache.delete(tokenHash);
            deleteSession.run({ tokenHash });
          }),
      };
    }),
  );
}

/** 256 random bits, safe in cookies and URLs. */
export function randomToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

function hash(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}
