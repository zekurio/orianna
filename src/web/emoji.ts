import { emojiList } from "./emojiList.ts";

// The Unicode emoji the web interface's picker offers, named the way Fluxer
// names them. Production builds emit a content-hashed static JSON asset in
// scripts/build.ts, so this module is only dynamically imported in dev mode
// and dead-code eliminated from the compiled bot.

let cached: Uint8Array<ArrayBuffer> | undefined;

/** The Unicode emoji catalog as UTF-8 JSON bytes, built lazily on first request. */
export function unicodeEmojiJson(): Uint8Array<ArrayBuffer> {
  return (cached ??= new TextEncoder().encode(emojiList()));
}
