import { emojiList } from "./emojiList.ts" with { type: "macro" };
import type { EmojiCategory } from "./rpc.ts";

// The Unicode emoji the web interface's picker offers, named the way Fluxer
// names them. Fluxer's API doesn't list them; its client ships its own list
// with the JoyPixels shortcodes, like `:star:` and `:grinning:`, which
// Emojibase has too. The list is made from Emojibase's when the bot is built.

/** As one string until the first picker asks, then parsed once and kept. */
const LIST = emojiList();

let cached: readonly EmojiCategory[] | undefined;

/** Parsed lazily on first call so repeated requests don't re-parse the list. */
export function unicodeEmoji(): readonly EmojiCategory[] {
  return (cached ??= JSON.parse(LIST) as readonly EmojiCategory[]);
}
