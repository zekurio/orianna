import type { BunRequest, Server } from "bun";
import { Context, Duration, Effect, FiberSet, Layer, Option, Result } from "effect";
import { Headers as HttpHeaders, HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { AppConfig, ConfigError, type LogLevelName, type WebConfig } from "../config.ts";
import { Fluxer, type FluxerError, logFailure } from "../fluxer.ts";
import { Guilds } from "../guilds.ts";
import { millis, tagLogs } from "../log.ts";
import { GuildAccess } from "../permissions/rules.ts";
import { currentSoundboard } from "../soundboard/manage.ts";
import { Sounds } from "../soundboard/sounds.ts";
import { appRoutes } from "./assets.ts";
import { FluxerOAuth } from "./fluxer.ts";
import { AuthenticationLive, CallLogLive, cookieValue, HandlersLive } from "./handlers.ts";
import { OAuth } from "./oauth.ts";
import { type SignInError, WebRpcs } from "./rpc.ts";
import { randomToken, SESSION_COOKIE, SESSION_TTL, Sessions } from "./sessions.ts";

// The web interface: a Solid app built from app/index.html, the calls it
// makes at /rpc, and signing in and out. Members sign in with their
// Fluxer account; the session cookie names a row in web_sessions. The
// requests the bot answers itself are logged; the app's pages and scripts
// are served without telling.
//
// It listens as soon as the config file is read, while the bot still opens
// the database and reaches Fluxer, so a browser gets the app straight away
// after a restart instead of a refused connection. Requests the bot has to
// answer itself wait until WebServer is built and hands them its handlers.

/** Holds the state and PKCE verifier while the browser is away signing in. */
const LOGIN_COOKIE = "orianna_login";
const CALLBACK_PATH = "/auth/callback";
const SOUND_AUDIO_PATH = "/api/guilds/:guildId/sounds/:id/audio";
const NUMERIC_ID = /^[0-9]+$/;
const AUDIO_CACHE_CONTROL = "private, max-age=3600";
const NO_STORE = { "Cache-Control": "no-store" };
/** As long as a code from Fluxer lasts. */
const LOGIN_TTL = Duration.minutes(10);
const PROBLEM = "The bot ran into a problem. Its log says what happened.";
const STARTING = "The bot is still starting. Try again in a moment.";
/** How long a request waits for the bot to finish starting. */
const STARTUP_WAIT_MS = 30_000;

type Services = OAuth | Sessions | Guilds | Fluxer;
type Handler<T extends string = string> = (
  req: BunRequest<T>,
) => Effect.Effect<Response, FluxerError | ConfigError, Services>;

/** What WebServer answers once it's built, by route. */
interface Routes {
  readonly login: (req: BunRequest) => Promise<Response>;
  readonly callback: (req: BunRequest) => Promise<Response>;
  readonly logout: (req: BunRequest) => Promise<Response>;
  readonly rpc: (req: BunRequest) => Promise<Response>;
  readonly soundAudio: (req: BunRequest<typeof SOUND_AUDIO_PATH>) => Promise<Response>;
}

/** The web interface's server, listening from the start, waiting for the routes the bot answers. */
export class WebListener extends Context.Service<
  WebListener,
  {
    /** Starts answering the requests that waited, and every one after. */
    readonly open: (routes: Routes) => void;
    /** Stops listening, before the services the routes use go away. */
    readonly close: Effect.Effect<void>;
  }
>()("orianna/WebListener") {
  /** Listens when the config file has a `web` section, and otherwise does nothing. */
  static readonly layer = Layer.effect(
    WebListener,
    Effect.gen(function* () {
      const { web } = yield* AppConfig.current;
      if (!web) return { open: () => {}, close: Effect.void };
      return yield* listen(web);
    }),
  );
}

const listen = Effect.fnUntraced(function* (web: WebConfig) {
  // The compiled bot serves the app scripts/build.ts built and compressed
  // ahead, which the build lists in ORIANNA_WEB_FILES. Run from source, Bun
  // bundles the app on demand and reloads open pages when a file changes; the
  // compiled bot leaves that part out.
  const development = !process.env.ORIANNA_WEB_FILES;
  const app = process.env.ORIANNA_WEB_FILES
    ? appRoutes(JSON.parse(process.env.ORIANNA_WEB_FILES))
    : {
        files: {
          "/unicode-emoji.json": async (req: Request) => {
            if (req.method !== "GET" && req.method !== "HEAD") {
              return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
            }
            const { unicodeEmojiJson } = await import("./emoji.ts");
            const body = unicodeEmojiJson();
            return new Response(req.method === "HEAD" ? null : body, {
              headers: {
                "Content-Type": "application/json;charset=utf-8",
                "Content-Length": String(body.byteLength),
                "Cache-Control": "no-cache",
              },
            });
          },
        } as Record<string, (req: Request) => Response | Promise<Response>>,
        page: (yield* Effect.promise(() => import("./app/index.html"))).default,
      };
  let routes: Routes | undefined;
  const ready = Promise.withResolvers<Routes>();
  const later =
    <K extends keyof Routes>(route: K): Routes[K] =>
    ((req: Parameters<Routes[K]>[0]): Promise<Response> =>
      routes
        ? (routes[route] as (req: Parameters<Routes[K]>[0]) => Promise<Response>)(req)
        : Promise.race([
            ready.promise.then((r) => (r[route] as (req: Parameters<Routes[K]>[0]) => Promise<Response>)(req)),
            Bun.sleep(STARTUP_WAIT_MS).then(
              () => new Response(STARTING, { status: 503, headers: { "Retry-After": "5" } }),
            ),
          ])) as Routes[K];
  // The RPC client posts to /rpc/, with the slash.
  const rpcRoute = { POST: later("rpc") };

  const server: Server<undefined> = yield* Effect.try({
    try: () =>
      Bun.serve({
        hostname: web.host,
        port: web.port,
        development,
        // Audio uploads go over /rpc as base64 in JSON; let guild settings decide size limits.
        maxRequestBodySize: 1024 * 1024 * 1024,
        routes: {
          ...app.files,
          "/auth/login": { GET: later("login") },
          [CALLBACK_PATH]: { GET: later("callback") },
          "/auth/logout": { POST: later("logout") },
          [SOUND_AUDIO_PATH]: { GET: later("soundAudio") },
          "/rpc": rpcRoute,
          "/rpc/": rpcRoute,
          // The app routes in the browser, so every other page is the app.
          "/*": app.page,
        },
        error: () => new Response(PROBLEM, { status: 500 }),
      }),
    catch: (err) =>
      new ConfigError({
        message: `couldn't start the web interface on ${web.host}:${web.port}: ${(err as Error).message}`,
      }),
  });
  let stopped = false;
  const close = Effect.promise(async () => {
    if (stopped) return;
    stopped = true;
    await server.stop(true);
  });
  yield* Effect.addFinalizer(() => close);
  yield* Effect.logInfo(`web interface listening on ${server.url.origin}, open it at ${web.publicUrl}`).pipe(
    tagLogs("http"),
  );
  return {
    open: (answer: Routes) => {
      routes = answer;
      ready.resolve(answer);
    },
    close,
  };
});

/** Answers the web interface's requests when the config file has a `web` section. */
export const WebServer = Layer.unwrap(
  Effect.gen(function* () {
    const { web, logLevel } = yield* AppConfig.current;
    if (!web) return Layer.empty;
    return serve(web, logLevel).pipe(
      Layer.provide(Layer.mergeAll(HandlersLive, AuthenticationLive, CallLogLive, RpcSerialization.layerNdjson)),
      Layer.provide(Layer.mergeAll(FluxerOAuth(web), Sessions.layer)),
    );
  }),
);

function levelEnabled(configured: LogLevelName, level: "Info" | "Debug"): boolean {
  if (level === "Debug") return configured === "debug";
  return configured === "debug" || configured === "info";
}

function pathnameOf(url: string): string {
  const scheme = url.indexOf("://");
  const start = scheme === -1 ? 0 : url.indexOf("/", scheme + 3);
  if (start === -1) return "/";
  const query = url.indexOf("?", start);
  return query === -1 ? url.slice(start) : url.slice(start, query);
}

const serve = (web: WebConfig, logLevel: LogLevelName) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      // Requests still running when the bot stops are interrupted.
      const run = yield* FiberSet.makeRuntimePromise<Services>();
      // A call that dies fails on its own instead of taking the connection's other calls with it.
      // Compress Uint8Array RPC bodies in-place inside the HTTP effect so the
      // handler runs in one Effect fiber without copying Response bytes back out.
      const rpcEffect = (yield* RpcServer.toHttpEffect(WebRpcs, {
        disableFatalDefects: true,
        disableTracing: true,
      })).pipe(
        Effect.flatMap((res) =>
          Effect.map(HttpServerRequest.HttpServerRequest, (req) => compressHttpResponse(req, res)),
        ),
      );
      const rpc = HttpEffect.toWebHandler(rpcEffect);
      const secure = web.publicUrl.startsWith("https:");
      const debugHttp = levelEnabled(logLevel, "Debug");

      /**
       * Answers with `handler`, or a 500 when it fails, and logs the answer and
       * how long it took at `level` when that level is enabled.
       */
      const route = <T extends string = string>(
        label: string,
        handler: Handler<T>,
        level: "Info" | "Debug" = "Info",
      ) => {
        const log = levelEnabled(logLevel, level);
        return (req: BunRequest<T>) => {
          const handled = handler(req).pipe(
            Effect.catchCause((cause) =>
              logFailure(label)(cause).pipe(Effect.as(new Response(PROBLEM, { status: 500 }))),
            ),
          );
          if (!log) return run(handled);
          return run(
            handled.pipe(
              Effect.timed,
              Effect.flatMap(([duration, res]) =>
                Effect.logWithLevel(level)(`${req.method} ${pathnameOf(req.url)} ${res.status} ${millis(duration)}`).pipe(
                  Effect.as(res),
                ),
              ),
              tagLogs("http"),
            ),
          );
        };
      };

      const crossOriginResponse = () => new Response("That request came from another site.", { status: 403 });

      /**
       * Browsers say where a POST comes from. One from another origin is a page
       * elsewhere trying to act for the member, with their cookie.
       */
      const sameOrigin =
        (handler: Handler): Handler =>
        (req) =>
          req.headers.get("origin") === web.publicUrl ? handler(req) : Effect.succeed(crossOriginResponse());

      const login: Handler = (req) =>
        Effect.gen(function* () {
          const state = randomToken();
          const verifier = randomToken();
          req.cookies.set(LOGIN_COOKIE, `${state}.${verifier}`, {
            path: CALLBACK_PATH,
            maxAge: Duration.toSeconds(LOGIN_TTL),
            httpOnly: true,
            secure,
            sameSite: "lax",
          });
          return redirect((yield* OAuth).authorizeUrl(state, challengeOf(verifier)));
        });

      const callback: Handler = (req) =>
        Effect.gen(function* () {
          const params = new URL(req.url).searchParams;
          const [state, verifier] = req.cookies.get(LOGIN_COOKIE)?.split(".") ?? [];
          req.cookies.delete(LOGIN_COOKIE, { path: CALLBACK_PATH });

          const error = params.get("error");
          if (error === "access_denied") return backToApp("denied");
          if (error) {
            yield* Effect.logWarning(`signing in to the web interface failed: Fluxer said ${error}`);
            return backToApp("failed");
          }
          const code = params.get("code");
          // A missing cookie means the sign-in took too long, or started in another browser.
          if (!code || !state || !verifier || params.get("state") !== state) return backToApp("expired");

          const identified = yield* Effect.result((yield* OAuth).identify(code, verifier));
          if (Result.isFailure(identified)) {
            yield* Effect.logWarning(`signing in to the web interface failed: ${identified.failure.message}`);
            return backToApp("failed");
          }
          // Anyone may sign in; the app shows the guilds they share with the bot.
          const userId = identified.success;

          const token = yield* (yield* Sessions).create(userId);
          req.cookies.set(SESSION_COOKIE, token, {
            path: "/",
            maxAge: Duration.toSeconds(SESSION_TTL),
            httpOnly: true,
            secure,
            sameSite: "lax",
          });
          return redirect("/");
        });

      const logout: Handler = (req) =>
        Effect.gen(function* () {
          const token = req.cookies.get(SESSION_COOKIE);
          if (token) yield* (yield* Sessions).remove(token);
          req.cookies.delete(SESSION_COOKIE);
          return new Response(null, { status: 204 });
        });

      const { client } = yield* Fluxer;
      const soundAudio: Handler<typeof SOUND_AUDIO_PATH> = (req) =>
        Effect.gen(function* () {
          const token = cookieValue(req.headers.get("cookie"), SESSION_COOKIE);
          const userId = token ? yield* (yield* Sessions).find(token) : undefined;
          if (!userId) return new Response("Sign in to listen to sounds.", { status: 401, headers: NO_STORE });

          const { guildId, id: rawId } = req.params;
          if (!NUMERIC_ID.test(guildId) || !NUMERIC_ID.test(rawId)) {
            return new Response("There's no such sound.", { status: 404, headers: NO_STORE });
          }
          const soundId = Number(rawId);
          if (!Number.isSafeInteger(soundId) || soundId <= 0) {
            return new Response("There's no such sound.", { status: 404, headers: NO_STORE });
          }

          const cachedGuild = client.guilds.get(guildId);
          if (!cachedGuild) {
            return new Response("You aren't a member of this server.", { status: 403, headers: NO_STORE });
          }
          const guilds = yield* Guilds;
          const context = yield* guilds.context(guildId);
          return yield* Effect.gen(function* () {
            const cachedMember =
              !cachedGuild.partial &&
              (cachedGuild.ownerId === userId ||
                (() => {
                  const m = cachedGuild.members.get(userId);
                  return m !== undefined && !m.user.partial;
                })());
            if (!cachedMember) {
              const permissions = yield* (yield* GuildAccess)
                .permissionsOf(userId)
                .pipe(Effect.catchTag("UserError", () => Effect.succeed(undefined)));
              if (!permissions) {
                return new Response("You aren't a member of this server.", { status: 403, headers: NO_STORE });
              }
            }
            if (!(yield* currentSoundboard)) {
              return new Response("The soundboard is off in this server.", { status: 404, headers: NO_STORE });
            }
            const sounds = yield* Sounds;
            const ifNoneMatch = req.headers.get("if-none-match");
            if (ifNoneMatch) {
              const cachedEtag = yield* sounds.peekEtag(soundId);
              if (cachedEtag && etagMatches(ifNoneMatch, cachedEtag)) {
                return notModifiedAudio(cachedEtag);
              }
            }
            const found = yield* sounds.audioWithEtag(soundId);
            if (!found) return new Response("There's no such sound.", { status: 404, headers: NO_STORE });
            return audioResponse(req, found.audio, found.etag);
          }).pipe(Effect.provideContext(context));
        });

      const rpcHandler = debugHttp
        ? route(
            "answering the app",
            sameOrigin((req) => Effect.promise(() => rpc(req).then((res) => compressed(req, res)))),
            "Debug",
          )
        : (req: BunRequest): Promise<Response> => {
            if (req.headers.get("origin") !== web.publicUrl) {
              return Promise.resolve(crossOriginResponse());
            }
            return rpc(req).then(
              (res) => {
                if (res.headers.has("content-encoding")) return res;
                const cl = res.headers.get("content-length");
                if (cl !== null && Number(cl) < 1024) return res;
                if (!/\bgzip\b/i.test(req.headers.get("accept-encoding") ?? "")) return res;
                return compressed(req, res);
              },
              (err) =>
                run(
                  Effect.logError("answering the app failed", err).pipe(
                    tagLogs("http"),
                    Effect.as(new Response(PROBLEM, { status: 500 })),
                  ),
                ),
            );
          };

      // Each call in a request is logged on its own, so the request is only
      // logged at `debug`.
      const listener = yield* WebListener;
      // Requests still coming in once the bot stops get no answer, rather
      // than one from services that are gone.
      yield* Effect.addFinalizer(() => listener.close);
      listener.open({
        login: route("starting a sign-in", login),
        callback: route("signing in", callback),
        logout: route("signing out", sameOrigin(logout)),
        rpc: rpcHandler,
        soundAudio: route("loading a sound", soundAudio),
      });
    }),
  );

/**
 * Compresses an in-memory `Uint8Array` Effect HTTP response directly when
 * gzip is accepted and shrinks the body, avoiding Web `Response` round-trips.
 */
function compressHttpResponse(
  req: HttpServerRequest.HttpServerRequest,
  res: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse {
  if (res.body._tag !== "Uint8Array") return res;
  if (Option.isSome(HttpHeaders.get(res.headers, "content-encoding"))) return res;
  const accept = Option.getOrUndefined(HttpHeaders.get(req.headers, "accept-encoding"));
  if (!accept || !/\bgzip\b/i.test(accept)) return res;
  const raw = res.body.body;
  if (raw.byteLength < 1024) return res;
  const gzipped = Bun.gzipSync(raw as Uint8Array<ArrayBuffer>, { level: 1 });
  if (gzipped.byteLength >= raw.byteLength) return res;
  const vary = Option.getOrUndefined(HttpHeaders.get(res.headers, "vary"));
  const nextHeaders = HttpHeaders.merge(
    res.headers,
    HttpHeaders.fromInput({
      "content-encoding": "gzip",
      ...(vary && /\baccept-encoding\b/i.test(vary)
        ? {}
        : { vary: vary ? `${vary}, Accept-Encoding` : "Accept-Encoding" }),
    }),
  );
  return HttpServerResponse.uint8Array(gzipped, {
    status: res.status,
    statusText: res.statusText,
    headers: nextHeaders,
    cookies: res.cookies,
    contentType: res.body.contentType,
  });
}

/**
 * Fallback compressor for streamed responses not already compressed inside
 * `compressHttpResponse`.
 */
async function compressed(req: Request, res: Response): Promise<Response> {
  if (
    !res.body ||
    res.headers.has("content-encoding") ||
    !/\bgzip\b/i.test(req.headers.get("accept-encoding") ?? "")
  ) {
    return res;
  }
  const cl = res.headers.get("content-length");
  if (cl !== null && Number(cl) < 1024) return res;
  const raw = await res.bytes();
  if (raw.byteLength < 1024) return new Response(raw, res);
  const gzipped = Bun.gzipSync(raw, { level: 1 });
  if (gzipped.byteLength >= raw.byteLength) return new Response(raw, res);
  const headers = new Headers(res.headers);
  headers.delete("Content-Length");
  headers.set("Content-Encoding", "gzip");
  if (!/\baccept-encoding\b/i.test(headers.get("Vary") ?? "")) headers.append("Vary", "Accept-Encoding");
  return new Response(gzipped, { status: res.status, headers });
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

function backToApp(error: SignInError): Response {
  return redirect(`/?error=${error}`);
}

function notModifiedAudio(etag: string): Response {
  return new Response(null, {
    status: 304,
    headers: {
      ETag: etag,
      "Cache-Control": AUDIO_CACHE_CONTROL,
      Vary: "Cookie",
    },
  });
}

/** Serves stored Opus WebM bytes directly (already compressed) with ETag and byte-range support. */
function audioResponse(req: Request, audio: Uint8Array<ArrayBuffer>, etag: string): Response {
  const total = audio.byteLength;
  if (etagMatches(req.headers.get("if-none-match"), etag)) {
    return notModifiedAudio(etag);
  }

  const rangeHeader = req.headers.get("range");
  const ifRange = req.headers.get("if-range");
  if (rangeHeader && (!ifRange || ifRange.trim() === etag)) {
    const parsed = parseByteRange(rangeHeader, total);
    if (parsed === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${total}`,
          ETag: etag,
          "Cache-Control": AUDIO_CACHE_CONTROL,
          Vary: "Cookie",
        },
      });
    }
    if (parsed) {
      const slice = audio.subarray(parsed.start, parsed.end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          "Content-Type": "audio/webm",
          "Content-Length": String(slice.byteLength),
          "Content-Range": `bytes ${parsed.start}-${parsed.end}/${total}`,
          "Accept-Ranges": "bytes",
          ETag: etag,
          "Cache-Control": AUDIO_CACHE_CONTROL,
          Vary: "Cookie",
        },
      });
    }
  }

  return new Response(audio, {
    status: 200,
    headers: {
      "Content-Type": "audio/webm",
      "Content-Length": String(total),
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Cache-Control": AUDIO_CACHE_CONTROL,
      Vary: "Cookie",
    },
  });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === "*") return true;
  for (const part of trimmed.split(",")) {
    const candidate = part.trim();
    if (candidate === etag || candidate === `W/${etag}`) return true;
  }
  return false;
}

function parseByteRange(
  header: string,
  total: number,
): { readonly start: number; readonly end: number } | "unsatisfiable" | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return undefined;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return undefined;
  if (total === 0) return "unsatisfiable";
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (Number.isNaN(suffix) || suffix <= 0) return "unsatisfiable";
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd ? Math.min(Number(rawEnd), total - 1) : total - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= total || start > end) {
    return "unsatisfiable";
  }
  return { start, end };
}

/** The PKCE S256 challenge for `verifier`. */
function challengeOf(verifier: string): string {
  return new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
}
