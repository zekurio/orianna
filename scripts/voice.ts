import type { BunPlugin } from "bun";

// What it takes to bundle @fluxerjs/voice into the compiled bot.
//
// opus-decoder says it has no side effects, and its entry only re-exports
// its decoders after naming them. Bun's bundler then drops the import of the
// web worker decoder but keeps the call that names it, and the bot fails to
// start with "OpusDecoderWebWorker is not defined". This entry re-exports
// them without the naming, which only sets each class's `name`.
//
// mp4box is imported at top level by @fluxerjs/voice for MP4 video playback
// only; the soundboard only plays audio, so stubbing it keeps mp4box out of
// the bundle.
//
// LiveKit's native library is a `.node` file Bun carries inside the
// executable. The packages below are only loaded for what the soundboard
// doesn't do, like video or other Opus encoders, and most aren't installed,
// so they stay out of the bundle.

/** Optional packages @fluxerjs/voice and prism-media look for at runtime. */
export const VOICE_EXTERNALS = [
  "@discordjs/opus",
  "@ffmpeg-installer/ffmpeg",
  "ffmpeg-static",
  "livekit-server-sdk",
  "node-opus",
  "node-webcodecs",
  "opusscript",
];

const voice: BunPlugin = {
  name: "voice",
  setup(build) {
    build.onLoad({ filter: /[\\/]opus-decoder[\\/]index\.js$/ }, () => ({
      loader: "js",
      contents: [
        'export { default as OpusDecoder } from "./src/OpusDecoder.js";',
        'export { default as OpusDecoderWebWorker } from "./src/OpusDecoderWebWorker.js";',
      ].join("\n"),
    }));
    build.onResolve({ filter: /^mp4box$/ }, () => ({ path: "mp4box", namespace: "voice-stub" }));
    build.onLoad({ filter: /.*/, namespace: "voice-stub" }, () => ({
      loader: "js",
      contents: 'export function createFile() { throw new Error("video playback is not bundled"); }',
    }));
  },
};

export default voice;
