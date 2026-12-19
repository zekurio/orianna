import { createEffect, createMemo, createSignal, createUniqueId, onSettled, Show } from "solid-js";
import { cn } from "cn";
import {
  ArrowCounterClockwiseIcon,
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
  PlayIcon,
  RepeatIcon,
  SpeakerHighIcon,
  StopIcon,
} from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";

// Interactive waveform preview & clip editor shared by AddSoundForm and
// EditSoundForm: lets members listen with live volume and fades, trim with
// draggable handles or exact timestamps, zoom into long files, loop the cut,
// and choose whether ffmpeg trims leading silence or normalizes loudness.

/** The shortest part of a file the trimmer lets through, in ms. */
const MIN_MS = 250;
/** How many bars the waveform draws across the visible viewport. */
const BARS = 96;
/** How far the arrow keys move a trimmer edge, in ms, and with Shift. */
const STEP_MS = 100;
const BIG_STEP_MS = 1000;
const MAX_ZOOM = 32;

/** Editable audio parameters for a sound clip. */
export interface ClipEdit {
  startMs: number;
  endMs: number;
  /** Linear volume multiplier (0.1 to 3.0; 1 = 100%). */
  volume: number;
  fadeInMs: number;
  fadeOutMs: number;
  trimSilence: boolean;
  normalize: boolean;
}

/** A decoded audio buffer ready for waveform display and Web Audio playback. */
export interface DecodedClip {
  buffer: AudioBuffer;
  durationMs: number;
  /** Loudest sample across the whole buffer, so zooming keeps amplitudes honest. */
  peak: number;
}

/** Decodes audio bytes in the browser, falling back to a server transcode when needed. */
export async function decodeClip(
  bytes: ArrayBuffer,
  fallback?: () => Promise<Uint8Array | null>,
): Promise<DecodedClip | null> {
  const decode = async (data: ArrayBuffer) => {
    const buffer = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(data);
    return { buffer, durationMs: buffer.duration * 1000, peak: peakOf(buffer) };
  };
  try {
    // decodeAudioData detaches its input; copy once so the caller's bytes stay
    // usable for upload or the server transcode fallback.
    return await decode(bytes.slice(0));
  } catch {
    if (!fallback) return null;
    const transcoded = await fallback();
    if (!transcoded) return null;
    try {
      const owned =
        transcoded.byteOffset === 0 && transcoded.byteLength === transcoded.buffer.byteLength
          ? (transcoded.buffer as ArrayBuffer)
          : transcoded.slice().buffer;
      return await decode(owned);
    } catch {
      return null;
    }
  }
}

/** Default edit state for a newly decoded clip. */
export function initialClipEdit(
  durationMs: number,
  maxSeconds: number,
  defaults: { trimSilence: boolean; normalize: boolean },
): ClipEdit {
  const maxMs = maxSeconds > 0 ? maxSeconds * 1000 : durationMs;
  return {
    startMs: 0,
    endMs: Math.min(durationMs, maxMs),
    volume: 1,
    fadeInMs: 0,
    fadeOutMs: 0,
    trimSilence: defaults.trimSilence,
    normalize: defaults.normalize,
  };
}

/** `0:04.2`, as precise as the trimmer moves. */
function formatTime(ms: number): string {
  const tenths = Math.round(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

function secondsLabel(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function roundTenth(ms: number): number {
  return Math.round(ms / 100) / 10;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Overall peak amplitude of `buffer`, sampled quickly for long files. */
function peakOf(buffer: AudioBuffer): number {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const step = Math.max(1, Math.floor(buffer.length / 200_000));
  let peak = 1e-6;
  for (let i = 0; i < buffer.length; i += step) {
    for (const data of channels) {
      const sample = Math.abs(data[i]!);
      if (sample > peak) peak = sample;
    }
  }
  return peak;
}

/** Loudness bars (0 to 100) for the visible `[viewStartMs, viewEndMs]` window. */
function barsInWindow(clip: DecodedClip, viewStartMs: number, viewEndMs: number): number[] {
  const { buffer, durationMs, peak } = clip;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const total = buffer.length;
  const startSample = Math.floor((clamp(viewStartMs, 0, durationMs) / durationMs) * total);
  const endSample = Math.ceil((clamp(viewEndMs, 0, durationMs) / durationMs) * total);
  const span = Math.max(1, endSample - startSample);
  const barLen = span / BARS;
  const stride = Math.max(1, Math.floor(barLen / 64));

  return Array.from({ length: BARS }, (_, bar) => {
    const from = Math.min(total - 1, Math.floor(startSample + bar * barLen));
    const to = Math.min(total, Math.max(from + 1, Math.floor(startSample + (bar + 1) * barLen)));
    let loudest = 0;
    for (let i = from; i < to; i += stride) {
      for (const data of channels) {
        const sample = Math.abs(data[i]!);
        if (sample > loudest) loudest = sample;
      }
    }
    return Math.min(100, Math.round((100 * loudest) / peak));
  });
}

/**
 * Plays the selected slice of an AudioBuffer with live volume and fade-in /
 * fade-out envelopes. Uses a two-stage gain graph (`fadeGain -> masterGain`)
 * so dragging the volume slider updates playback smoothly in real time.
 */
export function useClipPreview() {
  const [playhead, setPlayhead] = createSignal<number | null>(null);
  let context: AudioContext | undefined;
  let source: AudioBufferSourceNode | null = null;
  let masterGain: GainNode | null = null;
  let frame = 0;
  let generation = 0;

  const stop = () => {
    generation++;
    const current = source;
    source = null;
    masterGain = null;
    cancelAnimationFrame(frame);
    setPlayhead(null);
    try {
      current?.stop();
    } catch {
      // Already ended.
    }
  };

  const setLiveVolume = (volume: number) => {
    if (context && masterGain) {
      masterGain.gain.setTargetAtTime(volume, context.currentTime, 0.015);
    }
  };

  const play = async (
    buffer: AudioBuffer,
    getEdit: () => ClipEdit,
    isLooping: () => boolean,
  ) => {
    stop();
    const run = ++generation;
    const audio = (context ??= new AudioContext());
    await audio.resume();
    if (run !== generation) return;

    const startPass = () => {
      if (run !== generation) return;
      const edit = getEdit();
      const startSec = edit.startMs / 1000;
      const durSec = Math.max(0.01, (edit.endMs - edit.startMs) / 1000);
      const fadeInSec = Math.min(edit.fadeInMs / 1000, durSec);
      const fadeOutSec = Math.min(edit.fadeOutMs / 1000, durSec);

      const node = audio.createBufferSource();
      node.buffer = buffer;

      const fade = audio.createGain();
      const master = audio.createGain();
      master.gain.setValueAtTime(edit.volume, audio.currentTime);

      const t0 = audio.currentTime;
      if (fadeInSec > 0.005) {
        fade.gain.setValueAtTime(0.0001, t0);
        fade.gain.linearRampToValueAtTime(1, t0 + fadeInSec);
      } else {
        fade.gain.setValueAtTime(1, t0);
      }
      if (fadeOutSec > 0.005) {
        const fadeOutStart = Math.max(t0 + fadeInSec, t0 + durSec - fadeOutSec);
        fade.gain.setValueAtTime(1, fadeOutStart);
        fade.gain.linearRampToValueAtTime(0.0001, t0 + durSec);
      }

      node.connect(fade);
      fade.connect(master);
      master.connect(audio.destination);

      node.start(0, startSec, durSec);
      source = node;
      masterGain = master;

      node.onended = () => {
        if (source !== node || run !== generation) return;
        if (isLooping()) {
          startPass();
        } else {
          stop();
        }
      };

      cancelAnimationFrame(frame);
      const tick = () => {
        if (run !== generation) return;
        const elapsedMs = (audio.currentTime - t0) * 1000;
        setPlayhead(clamp(edit.startMs + elapsedMs, edit.startMs, edit.endMs));
        frame = requestAnimationFrame(tick);
      };
      tick();
    };

    startPass();
  };

  onSettled(() => () => {
    stop();
    void context?.close();
  });

  return { playhead, playing: () => playhead() !== null, play, stop, setLiveVolume };
}

type Part = "start" | "end" | "move";

export function ClipEditor(props: {
  clip: DecodedClip;
  /** Guild limit in seconds; 0 for no limit. */
  maxSeconds: number;
  edit: ClipEdit;
  onChange: (edit: ClipEdit) => void;
  /** External preview controller so parent forms can stop playback on submit/file pick. */
  preview: ReturnType<typeof useClipPreview>;
}) {
  const id = createUniqueId();
  const [loop, setLoop] = createSignal(false);
  const [zoom, setZoom] = createSignal(1);
  const [viewStart, setViewStart] = createSignal(0);

  // Reset zoom and pan whenever a different audio buffer is loaded.
  createEffect(
    () => props.clip.buffer,
    () => {
      setZoom(1);
      setViewStart(0);
    },
  );

  const maxMs = () => (props.maxSeconds > 0 ? props.maxSeconds * 1000 : props.clip.durationMs);
  const viewDuration = () => props.clip.durationMs / zoom();
  const viewEnd = () => Math.min(props.clip.durationMs, viewStart() + viewDuration());
  const selectedMs = () => Math.max(0, props.edit.endMs - props.edit.startMs);

  const bars = createMemo(() => barsInWindow(props.clip, viewStart(), viewEnd()));

  const update = (patch: Partial<ClipEdit>, stopPlayback = true) => {
    const next: ClipEdit = { ...props.edit, ...patch };
    // Clamp fades to the selected clip length so they never exceed it.
    const length = Math.max(0, next.endMs - next.startMs);
    next.fadeInMs = clamp(next.fadeInMs, 0, length);
    next.fadeOutMs = clamp(next.fadeOutMs, 0, length);
    if (stopPlayback) props.preview.stop();
    props.onChange(next);
  };

  const setZoomAt = (nextZoom: number, anchorMs?: number) => {
    const clampedZoom = clamp(nextZoom, 1, MAX_ZOOM);
    const duration = props.clip.durationMs;
    const oldDur = duration / zoom();
    const newDur = duration / clampedZoom;
    const center = anchorMs ?? (props.edit.startMs + props.edit.endMs) / 2;
    const ratio = anchorMs !== undefined ? clamp((anchorMs - viewStart()) / oldDur, 0, 1) : 0.5;
    const nextStart = clamp(center - ratio * newDur, 0, Math.max(0, duration - newDur));
    setZoom(clampedZoom);
    setViewStart(nextStart);
  };

  const togglePlay = () => {
    if (props.preview.playing()) {
      props.preview.stop();
    } else {
      void props.preview.play(
        props.clip.buffer,
        () => props.edit,
        () => loop(),
      );
    }
  };

  const clampStart = (nextStartMs: number) => {
    const { durationMs } = props.clip;
    const minMs = Math.min(MIN_MS, durationMs);
    const limit = maxMs();
    const start = clamp(nextStartMs, 0, Math.max(0, durationMs - minMs));
    let end = Math.max(props.edit.endMs, start + minMs);
    if (end - start > limit) end = Math.min(durationMs, start + limit);
    update({ startMs: start, endMs: Math.min(durationMs, end) });
  };

  const clampEnd = (nextEndMs: number) => {
    const { durationMs } = props.clip;
    const minMs = Math.min(MIN_MS, durationMs);
    const limit = maxMs();
    const end = clamp(nextEndMs, minMs, durationMs);
    let start = Math.min(props.edit.startMs, end - minMs);
    if (end - start > limit) start = Math.max(0, end - limit);
    update({ startMs: Math.max(0, start), endMs: end });
  };

  return (
    <div class="flex flex-col gap-3">
      <WaveformTrack
        bars={bars()}
        durationMs={props.clip.durationMs}
        viewStartMs={viewStart()}
        viewEndMs={viewEnd()}
        maxMs={maxMs()}
        edit={props.edit}
        playhead={props.preview.playhead()}
        onChangeRange={(startMs, endMs) => update({ startMs, endMs })}
        onZoom={(factor, anchorMs) => setZoomAt(zoom() * factor, anchorMs)}
        onPan={(nextStart) => setViewStart(clamp(nextStart, 0, Math.max(0, props.clip.durationMs - viewDuration())))}
      />

      {/* Pan bar appears whenever zoomed in so long files are easy to navigate. */}
      <Show when={zoom() > 1.01}>
        <OverviewBar
          durationMs={props.clip.durationMs}
          viewStartMs={viewStart()}
          viewEndMs={viewEnd()}
          startMs={props.edit.startMs}
          endMs={props.edit.endMs}
          onPan={(nextStart) => setViewStart(clamp(nextStart, 0, Math.max(0, props.clip.durationMs - viewDuration())))}
        />
      </Show>

      {/* Transport + selection readout + zoom */}
      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={togglePlay}>
          <Show when={props.preview.playing()} fallback={<PlayIcon />}>
            <StopIcon />
          </Show>
          {props.preview.playing() ? "Stop" : "Listen"}
        </Button>
        <Button
          variant={loop() ? "secondary" : "outline"}
          size="sm"
          aria-pressed={loop() ? "true" : "false"}
          class={cn(loop() && "border-primary/70 text-primary")}
          onClick={() => setLoop((on) => !on)}
        >
          <RepeatIcon />
          Loop
        </Button>
        <span class="text-sm text-muted-foreground tabular-nums">
          <strong class="font-medium text-foreground">{secondsLabel(selectedMs())}</strong>
          <Show when={props.maxSeconds > 0}> / {props.maxSeconds} s max</Show>
        </span>
        <div class="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom out"
            disabled={zoom() <= 1}
            onClick={() => setZoomAt(zoom() / 2)}
          >
            <MagnifyingGlassMinusIcon />
          </Button>
          <button
            type="button"
            class="min-w-10 rounded-md px-1.5 py-0.5 text-center text-xs text-muted-foreground tabular-nums transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            disabled={zoom() <= 1}
            title="Reset zoom"
            onClick={() => setZoomAt(1)}
          >
            {zoom() < 10 ? `${Math.round(zoom() * 10) / 10}×` : `${Math.round(zoom())}×`}
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom in"
            disabled={zoom() >= MAX_ZOOM}
            onClick={() => setZoomAt(zoom() * 2)}
          >
            <MagnifyingGlassPlusIcon />
          </Button>
        </div>
      </div>

      {/* Exact timing & fade controls */}
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <SecondsInput
          id={`${id}-start`}
          label="Start"
          value={roundTenth(props.edit.startMs)}
          min={0}
          max={roundTenth(props.clip.durationMs)}
          onChange={(sec) => Number.isFinite(sec) && clampStart(sec * 1000)}
        />
        <SecondsInput
          id={`${id}-end`}
          label="End"
          value={roundTenth(props.edit.endMs)}
          min={0}
          max={roundTenth(props.clip.durationMs)}
          onChange={(sec) => Number.isFinite(sec) && clampEnd(sec * 1000)}
        />
        <SecondsInput
          id={`${id}-fade-in`}
          label="Fade in"
          value={roundTenth(props.edit.fadeInMs)}
          min={0}
          max={roundTenth(selectedMs())}
          onChange={(sec) => Number.isFinite(sec) && update({ fadeInMs: Math.max(0, sec * 1000) })}
        />
        <SecondsInput
          id={`${id}-fade-out`}
          label="Fade out"
          value={roundTenth(props.edit.fadeOutMs)}
          min={0}
          max={roundTenth(selectedMs())}
          onChange={(sec) => Number.isFinite(sec) && update({ fadeOutMs: Math.max(0, sec * 1000) })}
        />
      </div>

      {/* Volume slider + processing toggles */}
      <div class="flex flex-col gap-3 rounded-lg border bg-background/60 px-3 py-2.5">
        <div class="flex items-center gap-3">
          <label
            for={`${id}-volume`}
            class="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            <SpeakerHighIcon class="size-3.5" />
            Volume
          </label>
          <input
            id={`${id}-volume`}
            type="range"
            min={10}
            max={300}
            step={5}
            value={Math.round(props.edit.volume * 100)}
            onInput={(event) => {
              const next = clamp(event.currentTarget.valueAsNumber, 10, 300) / 100;
              props.preview.setLiveVolume(next);
              update({ volume: next }, false);
            }}
            class="h-1.5 flex-1 cursor-pointer accent-primary"
          />
          <span class="w-11 text-right text-xs text-foreground tabular-nums">
            {Math.round(props.edit.volume * 100)}%
          </span>
          <Show when={Math.abs(props.edit.volume - 1) > 0.01}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Reset volume to 100%"
              onClick={() => {
                props.preview.setLiveVolume(1);
                update({ volume: 1 }, false);
              }}
            >
              <ArrowCounterClockwiseIcon />
            </Button>
          </Show>
        </div>

        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-2.5 text-xs">
          <label class="flex cursor-pointer items-center gap-2 text-muted-foreground select-none">
            <Switch
              size="sm"
              checked={props.edit.trimSilence}
              onCheckedChange={(trimSilence) => update({ trimSilence }, false)}
            />
            Trim leading silence
          </label>
          <label class="flex cursor-pointer items-center gap-2 text-muted-foreground select-none">
            <Switch
              size="sm"
              checked={props.edit.normalize}
              onCheckedChange={(normalize) => update({ normalize }, false)}
            />
            Normalize loudness
          </label>
        </div>
      </div>
    </div>
  );
}

function SecondsInput(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (seconds: number) => void;
}) {
  return (
    <div class="flex flex-col gap-1">
      <label for={props.id} class="text-xs font-medium text-muted-foreground">
        {props.label}
      </label>
      <InputGroup class="h-8">
        <InputGroupInput
          id={props.id}
          type="number"
          inputmode="decimal"
          step={0.1}
          min={props.min}
          max={props.max}
          value={props.value}
          onChange={(event) => props.onChange(event.currentTarget.valueAsNumber)}
          class="text-right text-xs tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText class="text-xs">s</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

let cachedPrimaryColor = "";
let cachedMutedColor = "";

function resolveBarColors(canvas: HTMLCanvasElement) {
  if (!cachedPrimaryColor || !cachedMutedColor) {
    const style = getComputedStyle(canvas);
    cachedPrimaryColor = style.getPropertyValue("--primary").trim() || "currentColor";
    cachedMutedColor = style.getPropertyValue("--muted-foreground").trim() || "currentColor";
  }
  return { primary: cachedPrimaryColor, muted: cachedMutedColor };
}

/** Draws all 96 waveform bars onto one canvas in two strokes, avoiding per-bar layout reflows. */
function drawWaveformBars(
  canvas: HTMLCanvasElement | undefined,
  bars: readonly number[],
  viewStartMs: number,
  viewEndMs: number,
  edit: ClipEdit,
  width: number,
  height: number,
) {
  if (!canvas || width <= 0 || height <= 0 || bars.length === 0) return;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const gap = 2;
  const n = bars.length;
  const barW = Math.max(1, (width - (n - 1) * gap) / n);
  const step = barW + gap;
  const midY = height / 2;
  const span = Math.max(1, viewEndMs - viewStartMs);
  const { startMs, endMs, volume, fadeInMs, fadeOutMs } = edit;
  const { primary, muted } = resolveBarColors(canvas);

  ctx.lineWidth = barW;
  ctx.lineCap = "round";

  for (let pass = 0; pass < 2; pass++) {
    const wantInside = pass === 1;
    ctx.beginPath();
    let any = false;
    for (let i = 0; i < n; i++) {
      const at = viewStartMs + ((i + 0.5) / n) * span;
      const inside = at >= startMs && at <= endMs;
      if (inside !== wantInside) continue;
      const raw = bars[i]!;
      let scaled = raw;
      if (inside) {
        let envelope = 1;
        if (fadeInMs > 0 && at - startMs < fadeInMs) {
          envelope *= clamp((at - startMs) / fadeInMs, 0, 1);
        }
        if (fadeOutMs > 0 && endMs - at < fadeOutMs) {
          envelope *= clamp((endMs - at) / fadeOutMs, 0, 1);
        }
        scaled = Math.min(100, raw * volume * envelope);
      }
      const barH = Math.max(3, (Math.max(scaled, 6) / 100) * height);
      const half = Math.max(0.05, (barH - barW) / 2);
      const x = i * step + barW / 2;
      ctx.moveTo(x, midY - half);
      ctx.lineTo(x, midY + half);
      any = true;
    }
    if (any) {
      ctx.globalAlpha = wantInside ? 1 : 0.35;
      ctx.strokeStyle = wantInside ? primary : muted;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * Interactive waveform canvas with draggable start/end handles, draggable
 * selection window, fade-in/out ramp overlay, playhead line, and wheel zoom.
 */
function WaveformTrack(props: {
  bars: readonly number[];
  durationMs: number;
  viewStartMs: number;
  viewEndMs: number;
  maxMs: number;
  edit: ClipEdit;
  playhead: number | null;
  onChangeRange: (startMs: number, endMs: number) => void;
  onZoom: (factor: number, anchorMs: number) => void;
  onPan: (viewStartMs: number) => void;
}) {
  let track: HTMLDivElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let drag: { part: Part; x: number; start: number; end: number; innerWidth: number } | null = null;
  let wheelFrame = 0;
  let pendingZoom = 1;
  let pendingZoomClientX = 0;
  let pendingPanDelta = 0;
  const [canvasSize, setCanvasSize] = createSignal({ width: 0, height: 0 });

  onSettled(() => {
    let observer: ResizeObserver | undefined;
    if (canvas) {
      const measure = () => {
        if (!canvas) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        setCanvasSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      };
      measure();
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(measure);
        observer.observe(canvas);
      }
    }
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(wheelFrame);
    };
  });

  createEffect(
    () => ({
      bars: props.bars,
      viewStartMs: props.viewStartMs,
      viewEndMs: props.viewEndMs,
      edit: props.edit,
      size: canvasSize(),
    }),
    ({ bars, viewStartMs, viewEndMs, edit, size }) => {
      drawWaveformBars(canvas, bars, viewStartMs, viewEndMs, edit, size.width, size.height);
    },
  );

  const span = () => Math.max(1, props.viewEndMs - props.viewStartMs);
  const pct = (ms: number) => `${((ms - props.viewStartMs) / span()) * 100}%`;
  const widthPct = (ms: number) => `${(ms / span()) * 100}%`;

  const moved = (part: Part, fromStart: number, fromEnd: number, by: number): [number, number] => {
    const { durationMs, maxMs } = props;
    const minMs = Math.min(MIN_MS, durationMs);
    if (part === "start") {
      return [clamp(fromStart + by, Math.max(0, fromEnd - maxMs), fromEnd - minMs), fromEnd];
    }
    if (part === "end") {
      return [fromStart, clamp(fromEnd + by, fromStart + minMs, Math.min(durationMs, fromStart + maxMs))];
    }
    const length = fromEnd - fromStart;
    const start = clamp(fromStart + by, 0, durationMs - length);
    return [start, start + length];
  };

  const msAtClientX = (clientX: number, rect?: DOMRect) => {
    const bounds = rect ?? track?.getBoundingClientRect();
    if (!bounds) return props.viewStartMs;
    const innerWidth = Math.max(1, bounds.width - 24);
    const inner = clamp(clientX - (bounds.left + 12), 0, innerWidth);
    return props.viewStartMs + (inner / innerWidth) * span();
  };

  const onPointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const innerWidth = Math.max(1, rect.width - 24);
    const part = (event.target as HTMLElement).closest<HTMLElement>("[data-part]")?.dataset.part as Part | undefined;
    let start = props.edit.startMs;
    let end = props.edit.endMs;
    if (!part) {
      const at = msAtClientX(event.clientX, rect);
      [start, end] = moved("move", start, end, at - (start + end) / 2);
      props.onChangeRange(start, end);
    }
    drag = { part: part ?? "move", x: event.clientX, start, end, innerWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return;
    const msPerPixel = span() / drag.innerWidth;
    const [start, end] = moved(drag.part, drag.start, drag.end, (event.clientX - drag.x) * msPerPixel);
    props.onChangeRange(start, end);
  };

  const onPointerUp = () => {
    drag = null;
  };

  const flushWheel = () => {
    wheelFrame = 0;
    if (pendingZoom !== 1) {
      const factor = pendingZoom;
      const clientX = pendingZoomClientX;
      pendingZoom = 1;
      props.onZoom(factor, msAtClientX(clientX));
    }
    if (pendingPanDelta !== 0) {
      const delta = pendingPanDelta;
      pendingPanDelta = 0;
      props.onPan(props.viewStartMs + (delta / 300) * span());
    }
  };

  const scheduleWheel = () => {
    if (!wheelFrame) wheelFrame = requestAnimationFrame(flushWheel);
  };

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      // Shift+wheel pans horizontally when zoomed; plain wheel zooms around cursor.
      if (event.shiftKey) {
        if (span() >= props.durationMs) return;
        event.preventDefault();
        pendingPanDelta += event.deltaY;
        scheduleWheel();
        return;
      }
      event.preventDefault();
      pendingZoom *= event.deltaY < 0 ? 1.25 : 0.8;
      pendingZoomClientX = event.clientX;
      scheduleWheel();
    } else if (Math.abs(event.deltaX) > 0 && span() < props.durationMs) {
      event.preventDefault();
      pendingPanDelta += event.deltaX;
      scheduleWheel();
    }
  };

  const onKey = (part: "start" | "end", event: KeyboardEvent) => {
    const step = event.shiftKey ? BIG_STEP_MS : STEP_MS;
    const keys: Record<string, number> = {
      ArrowLeft: -step,
      ArrowDown: -step,
      ArrowRight: step,
      ArrowUp: step,
      Home: -props.durationMs,
      End: props.durationMs,
    };
    const by = keys[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const [start, end] = moved(part, props.edit.startMs, props.edit.endMs, by);
    props.onChangeRange(start, end);
  };

  const Handle = (handle: { part: "start" | "end" }) => {
    const posMs = () => (handle.part === "start" ? props.edit.startMs : props.edit.endMs);
    const visible = () => posMs() >= props.viewStartMs - 1 && posMs() <= props.viewEndMs + 1;
    return (
      <Show when={visible()}>
        <div
          data-part={handle.part}
          role="slider"
          tabindex={0}
          aria-label={handle.part === "start" ? "Start of the sound" : "End of the sound"}
          aria-valuemin={0}
          aria-valuemax={Math.round(props.durationMs)}
          aria-valuenow={Math.round(posMs())}
          aria-valuetext={formatTime(posMs())}
          onKeyDown={(event) => onKey(handle.part, event)}
          class="group/handle pointer-events-auto absolute inset-y-0 z-10 flex w-6 -translate-x-1/2 cursor-ew-resize items-center justify-center outline-none"
          style={{ left: pct(posMs()) }}
        >
          <span class="h-10 w-1.5 rounded-full bg-primary ring-ring/50 group-focus-visible/handle:ring-3" />
        </div>
      </Show>
    );
  };

  const selectionVisible = () => props.edit.endMs > props.viewStartMs && props.edit.startMs < props.viewEndMs;

  return (
    <div class="flex flex-col gap-1.5">
      <div
        ref={track}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        class="relative h-28 cursor-pointer touch-none overflow-hidden rounded-lg border bg-background select-none"
      >
        <div aria-hidden="true" class="pointer-events-none absolute inset-x-3 inset-y-4">
          <canvas ref={canvas} class="block size-full" />
        </div>

        {/* Selection window and fade ramps clip cleanly at the viewport edges when zoomed in. */}
        <div class="absolute inset-x-3 inset-y-0 overflow-hidden">
          <Show when={selectionVisible()}>
            <div
              data-part="move"
              class="absolute inset-y-1.5 cursor-grab overflow-hidden rounded-md border-2 border-primary/80 bg-primary/10 active:cursor-grabbing"
              style={{ left: pct(props.edit.startMs), width: widthPct(props.edit.endMs - props.edit.startMs) }}
            >
              {/* Fade-in ramp visual */}
              <Show when={props.edit.fadeInMs > 0}>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  class="pointer-events-none absolute inset-y-0 left-0 h-full text-primary"
                  style={{
                    width: `${clamp((props.edit.fadeInMs / Math.max(1, props.edit.endMs - props.edit.startMs)) * 100, 0, 100)}%`,
                  }}
                >
                  <polygon points="0,0 100,0 0,100" class="fill-background/55" />
                  <line x1="0" y1="100" x2="100" y2="0" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" />
                </svg>
              </Show>
              {/* Fade-out ramp visual */}
              <Show when={props.edit.fadeOutMs > 0}>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  class="pointer-events-none absolute inset-y-0 right-0 h-full text-primary"
                  style={{
                    width: `${clamp((props.edit.fadeOutMs / Math.max(1, props.edit.endMs - props.edit.startMs)) * 100, 0, 100)}%`,
                  }}
                >
                  <polygon points="0,0 100,0 100,100" class="fill-background/55" />
                  <line x1="0" y1="0" x2="100" y2="100" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" />
                </svg>
              </Show>
            </div>
          </Show>
        </div>

        {/* Playhead and handles stay unclipped at the 0% and 100% edges. */}
        <div class="pointer-events-none absolute inset-x-3 inset-y-0">
          <Show
            when={
              props.playhead !== null &&
              props.playhead >= props.viewStartMs &&
              props.playhead <= props.viewEndMs
            }
          >
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-y-1.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
              style={{ left: pct(props.playhead ?? 0) }}
            />
          </Show>
          <Handle part="start" />
          <Handle part="end" />
        </div>
      </div>

      <div class="flex justify-between gap-3 text-xs text-muted-foreground tabular-nums">
        <span>{formatTime(props.viewStartMs)}</span>
        <span>
          {formatTime(props.edit.startMs)} – {formatTime(props.edit.endMs)}
        </span>
        <span>{formatTime(props.viewEndMs)}</span>
      </div>
    </div>
  );
}

/** Mini timeline bar shown when zoomed in, letting the member pan across the full file. */
function OverviewBar(props: {
  durationMs: number;
  viewStartMs: number;
  viewEndMs: number;
  startMs: number;
  endMs: number;
  onPan: (viewStartMs: number) => void;
}) {
  let dragging: { x: number; from: number; width: number } | null = null;
  const viewSpan = () => props.viewEndMs - props.viewStartMs;
  const pct = (ms: number) => `${(ms / Math.max(1, props.durationMs)) * 100}%`;

  const onPointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const clickedMs = clamp((event.clientX - rect.left) / width, 0, 1) * props.durationMs;
    const insideThumb = clickedMs >= props.viewStartMs && clickedMs <= props.viewEndMs;
    const from = insideThumb
      ? props.viewStartMs
      : clamp(clickedMs - viewSpan() / 2, 0, Math.max(0, props.durationMs - viewSpan()));
    if (!insideThumb) props.onPan(from);
    dragging = { x: event.clientX, from, width };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    const deltaMs = ((event.clientX - dragging.x) / dragging.width) * props.durationMs;
    props.onPan(dragging.from + deltaMs);
  };

  const onPointerUp = () => {
    dragging = null;
  };

  return (
    <div
      role="scrollbar"
      aria-label="Waveform zoom position"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(props.durationMs)}
      aria-valuenow={Math.round(props.viewStartMs)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      class="relative h-3 cursor-pointer touch-none rounded-full border bg-background select-none"
    >
      {/* Selected clip marker */}
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0.5 rounded-full bg-primary/45"
        style={{ left: pct(props.startMs), width: pct(props.endMs - props.startMs) }}
      />
      {/* Visible viewport thumb */}
      <div
        aria-hidden="true"
        class="absolute inset-y-0 cursor-grab rounded-full border border-foreground/40 bg-foreground/20 active:cursor-grabbing"
        style={{ left: pct(props.viewStartMs), width: pct(viewSpan()) }}
      />
    </div>
  );
}
