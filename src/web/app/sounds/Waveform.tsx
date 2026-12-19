import type { JSX } from "@solidjs/web";
import { createMemo, Show, untrack } from "solid-js";
import { cn } from "cn";

// A sound drawn as its loudness, one bar per slice, rendered as a single SVG
// path so a large soundboard doesn't mount dozens of reactive spans per pad.
// While it plays, a second copy in another colour sweeps across, so the pad
// shows how far the sound is.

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

const HEIGHT = 32;
const HALF_H = HEIGHT / 2;
const BAR_WIDTH = 3.5;
const BAR_GAP = 3;
const STEP = BAR_WIDTH + BAR_GAP;

interface WaveformShape {
  width: number;
  d: string;
}

/** Builds one stroked vertical-line path across paired peaks; round caps form pills and silence dots. */
function waveformPath(raw: readonly number[]): WaveformShape {
  // A pad is narrow, and a bar for each slice would be a hairline; each bar stands for two.
  const n = Math.ceil(raw.length / 2);
  if (n === 0) return { width: 1, d: "" };
  const width = n * BAR_WIDTH + (n - 1) * BAR_GAP;
  const parts: string[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const peak = Math.max(raw[2 * i]!, raw[2 * i + 1] ?? 0);
    // Silence still shows as a dot, so a quiet stretch reads as part of the sound.
    const h = Math.max(BAR_WIDTH, (Math.max(peak, 8) / 100) * HEIGHT);
    const half = Math.max(0.05, (h - BAR_WIDTH) / 2);
    const x = BAR_WIDTH / 2 + i * STEP;
    parts[i] = `M${x} ${(HALF_H - half).toFixed(1)}V${(HALF_H + half).toFixed(1)}`;
  }
  return { width, d: parts.join("") };
}

export function Waveform(props: {
  /** From 0 to 100. */
  peaks: readonly number[];
  progress?: Progress | null;
  class?: string;
}) {
  const shape = createMemo(() => waveformPath(props.peaks));
  return (
    <div aria-hidden="true" class={cn("relative h-8", props.class)}>
      <Bars shape={shape()} />
      <Show when={props.progress?.key} keyed>
        {(_key) => <Show when={props.progress}>{(progress) => <Sweep shape={shape()} progress={progress()} />}</Show>}
      </Show>
    </div>
  );
}

/**
 * The bars filling up. How far along the sound is counts only when it
 * appears: a delay that changed later would move the running animation.
 */
function Sweep(props: { shape: WaveformShape; progress: Progress }) {
  const delay = untrack(() => -props.progress.elapsedMs);
  return (
    <Bars
      shape={props.shape}
      class={cn("sweep absolute inset-0", props.progress.tone)}
      style={{ "--sweep-duration": `${props.progress.durationMs}ms`, "--sweep-delay": `${delay}ms` }}
    />
  );
}

function Bars(props: { shape: WaveformShape; class?: string; style?: JSX.CSSProperties }) {
  return (
    <svg
      viewBox={`0 0 ${props.shape.width} ${HEIGHT}`}
      preserveAspectRatio="none"
      class={cn("block h-full w-full", props.class)}
      style={props.style}
    >
      <path
        d={props.shape.d}
        fill="none"
        stroke="currentColor"
        stroke-width={BAR_WIDTH}
        stroke-linecap="round"
      />
    </svg>
  );
}
