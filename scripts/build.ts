import type { BuildOutput, BunPlugin } from "bun";
import tailwind from "bun-plugin-tailwind";
import type { Encoding, WebFile } from "../src/web/assets.ts";
import { emojiList } from "../src/web/emojiList.ts";
import cn from "./cn.ts";
import solid from "./solid.ts";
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
const ENCODINGS: readonly Encoding[] = ["br", "gzip"];
const COMPRESSIBLE = /^(text\/|application\/(javascript|json)|image\/svg)/;
const WOFF2_DATA_URL = /url\(\s*["']?data:font\/woff2;base64,([A-Za-z0-9+/=]+)["']?\s*\)/g;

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

/** Brotli comes out at its best quality, the only one Bun's CompressionStream has. */
function compress(body: Uint8Array<ArrayBuffer>, encoding: Encoding): Promise<Uint8Array> {
  const stream = new CompressionStream((encoding === "br" ? "brotli" : "gzip") as CompressionFormat);
  return new Response(new Blob([body]).stream().pipeThrough(stream)).bytes();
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

/** Pre-compresses `body` into `<name>.<encoding>` sidecars when compressible and smaller. */
async function compressSidecars(
  name: string,
  type: string,
  body: Uint8Array<ArrayBuffer>,
): Promise<readonly Encoding[]> {
  if (!COMPRESSIBLE.test(type)) return [];
  const compressed = await Promise.all(
    ENCODINGS.map(async (encoding) => {
      const out = await compress(body, encoding);
      if (out.byteLength >= body.byteLength) return undefined;
      await Bun.write(`${WEB}/${name}.${encoding}`, out);
      return encoding;
    }),
  );
  return compressed.filter((e): e is Encoding => e !== undefined);
}

await Bun.$`rm -rf ${WEB}`;

// Build the Unicode emoji catalog once at build time as a content-hashed
// static asset so it stays out of main.js bytecode and browsers cache it
// immutably with brotli/gzip negotiation.
const emojiBody = new TextEncoder().encode(emojiList());
const emojiHash = Bun.hash(emojiBody).toString(36);
const emojiName = `unicode-emoji-${emojiHash}.json`;
const emojiType = "application/json;charset=utf-8";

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
    plugins: [tailwind, solid, cn],
  }),
);

const extractedFonts = new Map<string, { readonly file: WebFile; readonly bytes: Uint8Array }>();

const [outputFiles, emojiFile] = await Promise.all([
  Promise.all(
    web.outputs.map(async (output): Promise<WebFile> => {
      const name = output.path.slice(output.path.lastIndexOf("/") + 1);
      let body = new Uint8Array(await output.arrayBuffer());
      if (output.type.startsWith("text/css")) {
        const css = extractFonts(unlowered(new TextDecoder().decode(body)), extractedFonts);
        body = new TextEncoder().encode(css);
        await Bun.write(output.path, body);
      }
      const encodings = await compressSidecars(name, output.type, body);
      return { name, type: output.type, etag: Bun.hash(body).toString(36), encodings };
    }),
  ),
  (async (): Promise<WebFile> => {
    const [, encodings] = await Promise.all([
      Bun.write(`${WEB}/${emojiName}`, emojiBody),
      compressSidecars(emojiName, emojiType, emojiBody),
    ]);
    return { name: emojiName, type: emojiType, etag: emojiHash, encodings };
  })(),
]);

await Promise.all(Array.from(extractedFonts.values(), ({ file, bytes }) => Bun.write(`${WEB}/${file.name}`, bytes)));

const files: WebFile[] = [...outputFiles, emojiFile, ...Array.from(extractedFonts.values(), ({ file }) => file)];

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
