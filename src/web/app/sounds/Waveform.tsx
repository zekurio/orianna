import type { JSX } from "@solidjs/web";
import { createMemo, For, Show, untrack } from "solid-js";
import { cn } from "cn";

// A sound drawn as its loudness, one bar per slice, the way its pad shows it
// and the add dialog's trimmer does. While it plays, a second copy in another
// colour sweeps across, so the pad shows how far the sound is.

/** How far along a sound is, for the sweep. */
export interface Progress {
  /** Restarts the sweep when the same sound plays again. */
  key: number;
  /** How long ago it started. */
  elapsedMs: number;
  durationMs: number;
  /** A text colour class, like `text-primary`. */
  tone: string;
}

export function Waveform(props: {
  /** From 0 to 100. */
  peaks: readonly number[];
  progress?: Progress | null;
  class?: string;
}) {
  // A pad is narrow, and a bar for each slice would be a hairline; each bar
  // stands for two.
  const peaks = createMemo(() =>
    Array.from({ length: Math.ceil(props.peaks.length / 2) }, (_, i) =>
      Math.max(props.peaks[2 * i]!, props.peaks[2 * i + 1] ?? 0),
    ),
  );
  return (
    <div aria-hidden="true" class={cn("relative h-8", props.class)}>
      <Bars peaks={peaks()} />
      <Show when={props.progress?.key} keyed>
        {(_key) => <Show when={props.progress}>{(progress) => <Sweep peaks={peaks()} progress={progress()} />}</Show>}
      </Show>
    </div>
  );
}

/**
 * The bars filling up. How far along the sound is counts only when it
 * appears: a delay that changed later would move the running animation.
 */
function Sweep(props: { peaks: readonly number[]; progress: Progress }) {
  const delay = untrack(() => -props.progress.elapsedMs);
  return (
    <Bars
      peaks={props.peaks}
      class={cn("sweep absolute inset-0", props.progress.tone)}
      style={{ "--sweep-duration": `${props.progress.durationMs}ms`, "--sweep-delay": `${delay}ms` }}
    />
  );
}

function Bars(props: { peaks: readonly number[]; class?: string; style?: JSX.CSSProperties }) {
  return (
    <div class={cn("flex h-full items-center gap-[3px]", props.class)} style={props.style}>
      <For each={props.peaks} keyed={false}>
        {(peak) => (
          // Silence still shows as a dot, so a quiet stretch reads as part of the sound.
          <span class="min-h-[3px] flex-1 rounded-full bg-current" style={{ height: `${Math.max(peak(), 8)}%` }} />
        )}
      </For>
    </div>
  );
}
