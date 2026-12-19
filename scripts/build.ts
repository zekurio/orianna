import type { BuildOutput, BunPlugin } from "bun";
import tailwind from "bun-plugin-tailwind";
import type { Encoding, WebFile } from "../src/web/assets.ts";
import { emojiList } from "../src/web/emojiList.ts";
import cn from "./cn.ts";
import { transformSolid } from "./solid.ts";
import voice, { VOICE_EXTERNALS } from "./voice.ts";

// `bun run build`: the bot, the web interface and the migrations in one
// executable, dist/orianna. The `bun build` CLI can't load plugins yet, and
// the web interface's styles need Tailwind's, so the build runs from here.
// bunfig.toml has the plugins that apply when running from source as well.
//
// The web interface is built first, into dist/web, and compressed there:
// brotli at its best takes a second over the script, which the bot would
// otherwise spend each time it starts. The bot carries the files inside, and
// src/web/assets.ts serves them.

const WEB = "dist/web";
const APP_DIR = Bun.fileURLToPath(new URL("../src/web/app", import.meta.url));
const ICONS_PATH = `${APP_DIR}/components/icons.tsx`;
const COMPRESSIBLE = /^(text\/|application\/(javascript|json)|image\/svg)/;
/** Skip writing a compressed sidecar when it saves fewer than this many bytes. */
const MIN_COMPRESSION_SAVING = 32;
const WOFF2_DATA_URL = /url\(\s*["']?data:font\/woff2;base64,([A-Za-z0-9+/=]+)["']?\s*\)/g;
const ICON_IMPORT = /import\s*\{([^}]+)\}\s*from\s*["']@\/components\/icons["'];/g;
const ICON_DECL = /^export const (\w+Icon) = \/\* @__PURE__ \*\/ icon\((.+)\);$/gm;
const STATIC_IMPORT = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;

// What --production does. scripts/solid.ts reads it too, to leave out the
// names Solid's development build shows.
process.env.NODE_ENV = "production";
const define = { "process.env.NODE_ENV": JSON.stringify("production") };

function check(result: BuildOutput): BuildOutput {
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  return result;
}

/**
 * Bun's `CompressionStream("brotli")` serializes per JS thread, so running a
 * small Worker pool compresses web assets across CPU cores at quality 11.
 */
const BROTLI_WORKER_SOURCE = `
self.onmessage = async (event) => {
  const { id, body } = event.data;
  try {
    const stream = new CompressionStream("brotli");
    const out = await new Response(new Blob([body]).stream().pipeThrough(stream)).bytes();
    self.postMessage({ id, out }, [out.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
`;

interface BrotliPool {
  compress(body: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
  close(): void;
}

function createBrotliPool(size: number): BrotliPool {
  const url = URL.createObjectURL(new Blob([BROTLI_WORKER_SOURCE], { type: "application/javascript" }));
  const workers = Array.from({ length: size }, () => new Worker(url));
  const idle: Worker[] = [...workers];
  const queue: {
    id: number;
    body: Uint8Array<ArrayBuffer>;
    resolve: (out: Uint8Array) => void;
    reject: (err: Error) => void;
  }[] = [];
  const pending = new Map<number, { resolve: (out: Uint8Array) => void; reject: (err: Error) => void }>();
  let nextId = 1;

  const dispatch = () => {
    while (idle.length > 0 && queue.length > 0) {
      const worker = idle.pop()!;
      const job = queue.shift()!;
      pending.set(job.id, { resolve: job.resolve, reject: job.reject });
      worker.postMessage({ id: job.id, body: job.body });
    }
  };

  for (const worker of workers) {
    worker.onmessage = (event: MessageEvent<{ id: number; out?: Uint8Array; error?: string }>) => {
      const entry = pending.get(event.data.id);
      pending.delete(event.data.id);
      idle.push(worker);
      dispatch();
      if (!entry) return;
      if (event.data.error) entry.reject(new Error(event.data.error));
      else entry.resolve(event.data.out!);
    };
    worker.onerror = (event) => {
      for (const entry of pending.values()) entry.reject(new Error(event.message || "Brotli worker failed"));
      pending.clear();
    };
  }

  return {
    compress(body) {
      return new Promise((resolve, reject) => {
        queue.push({ id: nextId++, body, resolve, reject });
        dispatch();
      });
    },
    close() {
      for (const worker of workers) worker.terminate();
      URL.revokeObjectURL(url);
    },
  };
}

/**
 * Bun lowers a media query like `(width < 80rem)` to
 * `(max-width: calc(80rem - .001px))`, which Chromium takes to hold at
 * exactly 1280px wide. This puts the range back; every browser the styles
 * work in reads it.
 */
function unlowered(css: string): string {
  return css.replace(/\(max-width:calc\(([\d.]+[a-z]+) - \.001px\)\)/g, "(width<$1)");
}

/**
 * Bun base64-inlines `@font-face` WOFF2 files into the stylesheet, bloating
 * render-blocking CSS and defeating `font-display: swap` and `unicode-range`.
 * Pull each subset out into a content-hashed `.woff2` asset instead.
 */
function extractFonts(
  css: string,
  extracted: Map<string, { readonly file: WebFile; readonly bytes: Uint8Array }>,
): string {
  return css.replace(WOFF2_DATA_URL, (_match, base64: string) => {
    const bytes = Buffer.from(base64, "base64");
    const hash = Bun.hash(bytes).toString(36);
    const name = `${hash}.woff2`;
    if (!extracted.has(name)) {
      extracted.set(name, {
        file: { name, type: "font/woff2", etag: hash, encodings: [] },
        bytes,
      });
    }
    return `url(/${name})`;
  });
}

/** Resolves a local app import specifier (`./...`, `../...`, `@/...`) to an existing `.ts`/`.tsx` path. */
async function resolveAppImport(fromFile: string, specifier: string): Promise<string | undefined> {
  let base: string;
  if (specifier.startsWith("@/")) {
    base = `${APP_DIR}/${specifier.slice(2)}`;
  } else if (specifier.startsWith(".")) {
    const dir = fromFile.slice(0, fromFile.lastIndexOf("/"));
    base = Bun.fileURLToPath(new URL(specifier, Bun.pathToFileURL(`${dir}/`)));
  } else {
    return undefined;
  }
  const candidates = /\.[a-z]+$/i.test(base) ? [base] : [`${base}.tsx`, `${base}.ts`];
  for (const candidate of candidates) {
    if (await Bun.file(candidate).exists()) return candidate;
  }
  return undefined;
}

/** Finds all icon names imported by modules statically reachable from `main.tsx`. */
async function findEagerIcons(allIcons: ReadonlySet<string>): Promise<Set<string>> {
  const visited = new Set<string>();
  const eagerIcons = new Set<string>();
  const queue = [`${APP_DIR}/main.tsx`];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (visited.has(file) || !file.startsWith(`${APP_DIR}/`)) continue;
    visited.add(file);
    const source = await Bun.file(file).text();
    for (const match of source.matchAll(ICON_IMPORT)) {
      for (const raw of match[1]!.split(",")) {
        const part = raw.trim();
        if (!part || part.startsWith("type ")) continue;
        const orig = part.split(/\s+as\s+/)[0]!.trim();
        if (allIcons.has(orig)) eagerIcons.add(orig);
      }
    }
    for (const match of source.matchAll(STATIC_IMPORT)) {
      const resolved = await resolveAppImport(file, match[1]!);
      if (resolved && !visited.has(resolved)) queue.push(resolved);
    }
  }
  return eagerIcons;
}

/**
 * Splits `src/web/app/components/icons.tsx` into two virtual modules during
 * the production build — eager icons reachable from `main.tsx`, and lazy icons
 * used only by split routes — so the entry chunk carries only its own icons
 * without fragmenting shared lazy icons into tiny chunks.
 */
async function createWebSolidPlugin(): Promise<BunPlugin> {
  const iconsSource = await Bun.file(ICONS_PATH).text();
  const icons = new Map<string, string>();
  let firstIconIndex = -1;
  for (const match of iconsSource.matchAll(ICON_DECL)) {
    if (firstIconIndex === -1) firstIconIndex = match.index;
    icons.set(match[1]!, match[2]!);
  }
  if (icons.size === 0 || firstIconIndex === -1) {
    throw new Error(`No icon declarations found in ${ICONS_PATH}`);
  }
  const iconBaseSource = iconsSource.slice(0, firstIconIndex).replace(/\bfunction icon\(/, "export function icon(");
  if (iconBaseSource === iconsSource.slice(0, firstIconIndex)) {
    throw new Error(`icon() factory not found in ${ICONS_PATH}`);
  }
  const compiledIconBase = transformSolid(iconBaseSource, ICONS_PATH);
  const eagerIcons = await findEagerIcons(new Set(icons.keys()));

  const buildBucket = (eager: boolean): string => {
    const lines = [`import { icon } from "ori-icon-base";`];
    for (const [name, args] of icons) {
      if (eagerIcons.has(name) === eager) {
        lines.push(`export const ${name} = /* @__PURE__ */ icon(${args});`);
      }
    }
    return `${lines.join("\n")}\n`;
  };
  const eagerModule = buildBucket(true);
  const lazyModule = buildBucket(false);

  const rewriteIconImports = (source: string): string =>
    source.replace(ICON_IMPORT, (_match, specifiers: string) => {
      const eagerSpecs: string[] = [];
      const lazySpecs: string[] = [];
      const otherSpecs: string[] = [];
      for (const raw of specifiers.split(",")) {
        const part = raw.trim();
        if (!part) continue;
        if (part.startsWith("type ")) {
          otherSpecs.push(part);
          continue;
        }
        const orig = part.split(/\s+as\s+/)[0]!.trim();
        if (icons.has(orig)) {
          (eagerIcons.has(orig) ? eagerSpecs : lazySpecs).push(part);
        } else {
          otherSpecs.push(part);
        }
      }
      const lines: string[] = [];
      if (eagerSpecs.length) lines.push(`import { ${eagerSpecs.join(", ")} } from "ori-icons:eager";`);
      if (lazySpecs.length) lines.push(`import { ${lazySpecs.join(", ")} } from "ori-icons:lazy";`);
      if (otherSpecs.length) lines.push(`import { ${otherSpecs.join(", ")} } from "@/components/icons";`);
      return lines.join("\n");
    });

  return {
    name: "solid-split-icons",
    setup(build) {
      build.onResolve({ filter: /^ori-icons:(eager|lazy)$/ }, ({ path }) => ({
        path: path.slice("ori-icons:".length),
        namespace: "ori-icons",
      }));
      build.onResolve({ filter: /^ori-icon-base$/ }, () => ({
        path: "base",
        namespace: "ori-icon-base",
      }));
      build.onLoad({ filter: /^base$/, namespace: "ori-icon-base" }, () => ({
        contents: compiledIconBase,
        loader: "ts",
      }));
      build.onLoad({ filter: /^(eager|lazy)$/, namespace: "ori-icons" }, ({ path }) => ({
        contents: path === "eager" ? eagerModule : lazyModule,
        loader: "ts",
      }));
      build.onLoad({ filter: /[\\/]src[\\/]web[\\/]app[\\/].*\.tsx$/ }, async ({ path }) => {
        const source = await Bun.file(path).text();
        const rewritten = path.endsWith("/components/icons.tsx") ? source : rewriteIconImports(source);
        return { contents: transformSolid(rewritten, path), loader: "ts" };
      });
    },
  };
}

/**
 * `@fluxerjs/util` ships a 323 KiB `:shortcode:` table that only
 * `@fluxerjs/core`'s shortcode fallback reads. Ori rejects shortcodes in
 * `src/emoji.ts` and only sends Unicode emoji or `name:id`, so empty it out.
 */
const stripShortcodes: BunPlugin = {
  name: "strip-fluxer-emoji-shortcodes",
  setup(build) {
    build.onLoad({ filter: /[\\/]@fluxerjs[\\/]util[\\/]dist[\\/]index\.m?js$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const stripped = source.replace(
        /^var UNICODE_EMOJI_SHORTCODES = \{[^\n]*\};$/m,
        "var UNICODE_EMOJI_SHORTCODES = {};",
      );
      if (stripped === source) {
        throw new Error(`UNICODE_EMOJI_SHORTCODES literal not found in ${path}`);
      }
      return { contents: stripped, loader: "js" };
    });
  },
};

interface CompressedSidecars {
  readonly br?: Uint8Array;
  readonly gzip?: Uint8Array;
}

/** Compresses `body` into brotli (quality 11 on a worker) and gzip (level 9) buffers. */
function compressBuffers(pool: BrotliPool, body: Uint8Array<ArrayBuffer>): Promise<CompressedSidecars> {
  const brPromise = pool.compress(body);
  const gzOut = Bun.gzipSync(body, { level: 9 });
  const gzip = gzOut.byteLength <= body.byteLength - MIN_COMPRESSION_SAVING ? gzOut : undefined;
  return brPromise.then((brOut) => ({
    br: brOut.byteLength <= body.byteLength - MIN_COMPRESSION_SAVING ? brOut : undefined,
    gzip,
  }));
}

async function writeSidecars(name: string, sidecars: CompressedSidecars): Promise<readonly Encoding[]> {
  const encodings: Encoding[] = [];
  const writes: Promise<number>[] = [];
  if (sidecars.br) {
    encodings.push("br");
    writes.push(Bun.write(`${WEB}/${name}.br`, sidecars.br));
  }
  if (sidecars.gzip) {
    encodings.push("gzip");
    writes.push(Bun.write(`${WEB}/${name}.gzip`, sidecars.gzip));
  }
  await Promise.all(writes);
  return encodings;
}

await Bun.$`rm -rf ${WEB}`;

// Build the Unicode emoji catalog once at build time as a content-hashed
// static asset so it stays out of main.js bytecode and browsers cache it
// immutably with brotli/gzip negotiation. Start its brotli pass on a worker
// while the main thread builds the web app.
const brotliPool = createBrotliPool(Math.min(4, Math.max(2, navigator.hardwareConcurrency || 2)));
const emojiBody = new TextEncoder().encode(emojiList());
const emojiHash = Bun.hash(emojiBody).toString(36);
const emojiName = `unicode-emoji-${emojiHash}.json`;
const emojiType = "application/json;charset=utf-8";
const emojiSidecarsPromise = compressBuffers(brotliPool, emojiBody);

let files: WebFile[];
try {
  const webSolid = await createWebSolidPlugin();
  const web = check(
    await Bun.build({
      entrypoints: ["./src/web/app/index.html"],
      outdir: WEB,
      // The app routes in the browser, so its files come from the root
      // whatever the page.
      publicPath: "/",
      // Pages few members open, like the Admin tab, load when they do.
      splitting: true,
      minify: true,
      define: { ...define, ORIANNA_EMOJI_URL: JSON.stringify(`/${emojiName}`) },
      plugins: [tailwind, webSolid, cn],
    }),
  );

  const extractedFonts = new Map<string, { readonly file: WebFile; readonly bytes: Uint8Array }>();

  const prepared = await Promise.all(
    web.outputs.map(async (output) => {
      const name = output.path.slice(output.path.lastIndexOf("/") + 1);
      let body = new Uint8Array(await output.arrayBuffer());
      if (output.type.startsWith("text/css")) {
        const css = extractFonts(unlowered(new TextDecoder().decode(body)), extractedFonts);
        body = new TextEncoder().encode(css);
        await Bun.write(output.path, body);
      }
      return { name, type: output.type, body };
    }),
  );

  // Schedule the largest compressible assets first (longest processing time first)
  // so the entry script starts immediately on its own worker thread.
  const bySizeDesc = [...prepared].sort((a, b) => b.body.byteLength - a.body.byteLength);

  const [outputFiles, emojiFile] = await Promise.all([
    Promise.all(
      bySizeDesc.map(async ({ name, type, body }): Promise<WebFile> => {
        const encodings = COMPRESSIBLE.test(type) ? await writeSidecars(name, await compressBuffers(brotliPool, body)) : [];
        return { name, type, etag: Bun.hash(body).toString(36), encodings };
      }),
    ),
    (async (): Promise<WebFile> => {
      const [, encodings] = await Promise.all([
        Bun.write(`${WEB}/${emojiName}`, emojiBody),
        emojiSidecarsPromise.then((sidecars) => writeSidecars(emojiName, sidecars)),
      ]);
      return { name: emojiName, type: emojiType, etag: emojiHash, encodings };
    })(),
  ]);

  await Promise.all(Array.from(extractedFonts.values(), ({ file, bytes }) => Bun.write(`${WEB}/${file.name}`, bytes)));
  files = [...outputFiles, emojiFile, ...Array.from(extractedFonts.values(), ({ file }) => file)];
} finally {
  brotliPool.close();
}

check(
  await Bun.build({
    entrypoints: ["./src/main.ts"],
    compile: {
      outfile: "dist/orianna",
      // Inside, these are drizzle/ and web/.
      assets: ["./drizzle", `./${WEB}`],
    },
    // Parsed and compiled ahead, so the bot starts in under half the time.
    // Bytecode is CommonJS unless told otherwise.
    bytecode: true,
    format: "esm",
    minify: true,
    plugins: [voice, stripShortcodes],
    external: VOICE_EXTERNALS,
    // src/web/server.ts serves these instead of bundling the app itself.
    define: { ...define, "process.env.ORIANNA_WEB_FILES": JSON.stringify(JSON.stringify(files)) },
    sourcemap: "linked",
  }),
);
