import { createSignal } from "solid-js";
import type { SoundInfo } from "../../rpc.ts";

// What the soundboard page keeps while the member moves around: which dialog
// is open and for which sound, what plays, and how the sounds are sorted. The
// sort stays in the browser; the rest starts over in another guild. The app
// only renders in the browser, so it lives at module scope.

export type SoundSort = "name" | "plays" | "newest";

/** A sound the page shows playing, from when it started. */
export interface Playing {
  soundId: number;
  /** In ms since the epoch. */
  startedAt: number;
  durationMs: number;
}

/** The sound being listened to in the browser only. */
export interface Listening {
  soundId: number;
  startedAt: number;
}

export type SoundDialog =
  | { kind: "add" }
  | { kind: "settings" }
  | { kind: "edit"; sound: SoundInfo }
  | { kind: "remove"; sound: SoundInfo };

const [dialog, setDialog] = createSignal<SoundDialog | null>(null);
/** What the member started from here; the bot's own answer may come later. */
const [playing, setPlaying] = createSignal<Playing | null>(null);
const [listening, setListening] = createSignal<Listening | null>(null);
/** The guild it's for; another one starts over. Nothing renders from it. */
let guildId: string | null = null;

export { dialog, listening, playing };

export const openDialog = (next: SoundDialog) => setDialog(next);
export const closeDialog = () => setDialog(null);
export const play = (next: Playing | null) => setPlaying(next);
export const listen = (next: Listening | null) => setListening(next);

/** Starts over when the page is for another guild than last time. */
export function enter(id: string): void {
  if (guildId === id) return;
  guildId = id;
  setDialog(null);
  setPlaying(null);
  setListening(null);
}

const SORT_KEY = "orianna:sound-sort";

function storedSort(): SoundSort {
  try {
    const stored = localStorage.getItem(SORT_KEY);
    return stored === "plays" || stored === "newest" ? stored : "name";
  } catch {
    return "name";
  }
}

const [sort, setSortSignal] = createSignal<SoundSort>(storedSort());

/** How the member likes the sounds sorted, kept in the browser. */
export { sort };

export function setSort(next: SoundSort): void {
  setSortSignal(next);
  try {
    localStorage.setItem(SORT_KEY, next);
  } catch {
    // The sort lasts until the page closes.
  }
}
