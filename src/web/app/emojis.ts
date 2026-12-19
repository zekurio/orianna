import { type Accessor, createSignal } from "solid-js";
import type { EmojiCategory, UnicodeEmoji } from "../rpc.ts";

// The Unicode emoji for the picker come from a content-hashed static JSON
// asset built by scripts/build.ts (or served dynamically in dev mode), named
// the way Fluxer does. They're drawn the way Fluxer draws them too.

/** Replaced at build time by scripts/build.ts with `/unicode-emoji-<hash>.json`. */
declare const ORIANNA_EMOJI_URL: string | undefined;

const EMOJI_URL = typeof ORIANNA_EMOJI_URL === "string" ? ORIANNA_EMOJI_URL : "/unicode-emoji.json";
const EMPTY: readonly EmojiCategory[] = [];
const VARIATION_SELECTOR = "\ufe0f";

const [categories, setCategories] = createSignal<readonly EmojiCategory[] | undefined>(undefined);
let pending: Promise<void> | undefined;

function ensureLoaded(): void {
  if (pending) return;
  pending = fetch(EMOJI_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<unknown>;
    })
    .then((data) => {
      if (!Array.isArray(data)) throw new Error("unexpected emoji catalog");
      setCategories(data as readonly EmojiCategory[]);
    })
    .catch(() => {
      // The server's own emoji are still there to pick from; allow a later picker to retry.
      pending = undefined;
      setCategories(EMPTY);
    });
}

/**
 * The categories once they've loaded; empty when they couldn't be. Returns
 * an accessor, so read it with `categories()`.
 */
export function useUnicodeEmojis(): Accessor<readonly EmojiCategory[] | undefined> {
  ensureLoaded();
  return categories;
}

/**
 * The picture of a Unicode emoji, as Fluxer draws it: Twemoji, named by its
 * code points in hex. Like Twemoji, it leaves out the variation selector
 * U+FE0F unless the emoji joins several with U+200D.
 */
export function emojiImage(base: string, unicode: string): string {
  const hasZwj = unicode.includes("\u200d");
  let path = "";
  for (const char of unicode) {
    const point = char.codePointAt(0)!;
    if (!hasZwj && point === 0xfe0f) continue;
    if (path) path += "-";
    path += point.toString(16);
  }
  return `${base}/${path}.svg`;
}

const byBare = new WeakMap<readonly EmojiCategory[], Map<string, UnicodeEmoji>>();

function bareIndex(list: readonly EmojiCategory[]): Map<string, UnicodeEmoji> {
  let index = byBare.get(list);
  if (!index) {
    index = new Map<string, UnicodeEmoji>();
    for (const { emojis } of list) {
      for (const emoji of emojis) {
        const bare = emoji.unicode.replaceAll(VARIATION_SELECTOR, "");
        if (!index.has(bare)) index.set(bare, emoji);
      }
    }
    byBare.set(list, index);
  }
  return index;
}

/** The emoji with this text, variation selectors aside. */
export function findUnicodeEmoji(categories: readonly EmojiCategory[], text: string): UnicodeEmoji | undefined {
  return bareIndex(categories).get(text.replaceAll(VARIATION_SELECTOR, ""));
}
