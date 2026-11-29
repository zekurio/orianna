import { Cause, Exit, Result, Schema, SchemaIssue } from "effect";
import { createMemo, createSignal, createUniqueId, For, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { cn } from "cn";
import {
  FloppyDiskIcon,
  MusicNotesIcon,
  PlayIcon,
  PlusIcon,
  ProhibitIcon,
  StopIcon,
  UploadSimpleIcon,
  XIcon,
} from "@/components/icons";
import { EmojiPicker } from "@/components/EmojiPicker";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import {
  MAX_SOUND_FILE_BYTES,
  SOUND_NAME,
  type Soundboard,
  SoundboardInput,
  type SoundInfo,
} from "../../rpc.ts";
import { numberValue, type Problems, problemAt } from "../admin/shared.tsx";
import { Api, failureMessage, SOUND_KEYS } from "../api.ts";
import { useAtomSet } from "../atoms.ts";
import { useGuild } from "../guild.tsx";

// The soundboard's dialogs: adding a sound, editing one, and the settings.
// Adding one shows the file's waveform with a window over the part that
// becomes the sound, as long as the soundboard takes at most, to drag into
// place and listen to before it goes up. The bot does the rest: it drops the
// silence at the start, evens out the loudness, and cuts the part out.

type SoundField = "name" | "emoji" | "file";
type FieldProblems = Partial<Record<SoundField, string>>;

/** The shortest part of a file the trimmer lets through, in ms. */
const MIN_MS = 250;
/** How many bars the trimmer draws the whole file with. */
const BARS = 96;
/** How far the arrow keys move a trimmer edge, in ms, and with Shift. */
const STEP_MS = 100;
const BIG_STEP_MS = 1000;

const BAD_NAME = "Use up to 32 lowercase letters, digits, - and _, starting with a letter or digit.";

/** A name members can type, made from a file's name, like `sad-trombone` from `Sad Trombone.mp3`. */
function nameFrom(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 32)
    .replace(/[-_]+$/, "");
}

/** `0:04.2`, as precise as the trimmer moves. */
function formatTime(ms: number): string {
  const tenths = Math.round(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** The SoundRejected the bot answered with, when it did. */
function rejectionOf(cause: Cause.Cause<unknown>): { field: SoundField; message: string } | undefined {
  const failure = Cause.squash(cause) as { _tag?: string; field?: SoundField; message?: string };
  return failure._tag === "SoundRejected" && failure.field && failure.message
    ? { field: failure.field, message: failure.message }
    : undefined;
}

/** How a file looks once the browser has had a go at it. */
type Clip =
  | { kind: "none" }
  | { kind: "decoding" }
  | { kind: "ready"; buffer: AudioBuffer; bars: number[]; durationMs: number }
  /** The browser can't decode it, but ffmpeg may well. */
  | { kind: "undecodable" };

/** The part of the file that becomes the sound, in ms. */
interface Range {
  start: number;
  end: number;
}

/** Each bar's loudness from 0 to 100, relative to the loudest, like the bot's peaks. */
function barsOf(buffer: AudioBuffer): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const size = Math.max(1, Math.floor(buffer.length / BARS));
  const bars = Array.from({ length: BARS }, (_, bar) => {
    let peak = 0;
    const end = Math.min(buffer.length, (bar + 1) * size);
    // Every few samples is plenty for a picture, and quick for a long file.
    for (let i = bar * size; i < end; i += 16) {
      for (const data of channels) peak = Math.max(peak, Math.abs(data[i]!));
    }
    return peak;
  });
  const loudest = Math.max(...bars, 1e-6);
  return bars.map((peak) => Math.round((100 * peak) / loudest));
}

/**
 * Plays a part of the file in the browser, and says where it's at. Its
 * AudioContext is made on first use, since browsers want a click first, and
 * closes with the dialog.
 */
function usePreview() {
  const [playhead, setPlayhead] = createSignal<number | null>(null);
  let context: AudioContext | undefined;
  let source: AudioBufferSourceNode | null = null;
  let frame = 0;

  const stop = () => {
    const current = source;
    source = null;
    cancelAnimationFrame(frame);
    setPlayhead(null);
    try {
      current?.stop();
    } catch {
      // It had already ended.
    }
  };

  const play = async (buffer: AudioBuffer, range: Range) => {
    stop();
    const audio = (context ??= new AudioContext());
    await audio.resume();
    const node = audio.createBufferSource();
    node.buffer = buffer;
    node.connect(audio.destination);
    const startedAt = audio.currentTime;
    node.start(0, range.start / 1000, (range.end - range.start) / 1000);
    node.onended = () => source === node && stop();
    source = node;
    const tick = () => {
      setPlayhead(Math.min(range.end, range.start + (audio.currentTime - startedAt) * 1000));
      frame = requestAnimationFrame(tick);
    };
    tick();
  };

  onSettled(() => () => {
    stop();
    void context?.close();
  });
  return { playhead, playing: () => playhead() !== null, play, stop };
}

export function AddSoundForm(props: { board: Soundboard; onDone: () => void }) {
  const guild = useGuild();
  const add = useAtomSet(Api.mutation("addSound"), { mode: "promiseExit" });
  const maxMs = () => props.board.config.maxSeconds * 1000;
  const preview = usePreview();
  const id = createUniqueId();

  const [file, setFile] = createSignal<File | null>(null);
  const [clip, setClip] = createSignal<Clip>({ kind: "none" });
  const [range, setRange] = createSignal<Range>({ start: 0, end: 0 });
  const [name, setName] = createSignal("");
  /** The name is the file's until the member types one. */
  const [named, setNamed] = createSignal(false);
  const [emoji, setEmoji] = createSignal("");
  const [problems, setProblems] = createSignal<FieldProblems>({});
  const [busy, setBusy] = createSignal(false);
  /** Only the last file picked counts, if the member picks another while one decodes. */
  let picked = 0;

  const ready = createMemo(() => {
    const current = clip();
    return current.kind === "ready" ? current : undefined;
  });

  const pick = async (next: File) => {
    preview.stop();
    if (next.size > MAX_SOUND_FILE_BYTES) {
      return setProblems((p) => ({ ...p, file: "That file is larger than 8 MiB." }));
    }
    const ticket = ++picked;
    setProblems((p) => ({ ...p, file: undefined }));
    setFile(next);
    if (!named()) setName(nameFrom(next.name));
    setClip({ kind: "decoding" });
    try {
      // Decoding needs no speakers, and a context that plays waits for the
      // member to press Listen, as browsers like it.
      const buffer = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(await next.arrayBuffer());
      if (ticket !== picked) return;
      const durationMs = buffer.duration * 1000;
      setClip({ kind: "ready", buffer, bars: barsOf(buffer), durationMs });
      setRange({ start: 0, end: Math.min(durationMs, maxMs()) });
    } catch {
      if (ticket === picked) setClip({ kind: "undecodable" });
    }
  };

  const changeRange = (next: Range) => {
    preview.stop();
    setRange(next);
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const chosen = file();
    const trimmed = name().trim().toLowerCase();
    const found: FieldProblems = {
      file: chosen ? problems().file : "Choose a file first.",
      name: SOUND_NAME.test(trimmed) ? undefined : BAD_NAME,
    };
    if (!chosen || found.file || found.name) return setProblems(found);
    preview.stop();
    setBusy(true);
    const decoded = ready();
    const { start, end } = range();
    const exit = await add({
      payload: {
        guildId: guild().id,
        name: trimmed,
        emoji: emoji() || null,
        file: new Uint8Array(await chosen.arrayBuffer()),
        startMs: decoded ? Math.round(start) : 0,
        // To the end of the file is left to ffmpeg, which knows its length best.
        endMs: decoded && end < decoded.durationMs - 1 ? Math.round(end) : null,
      },
      reactivityKeys: SOUND_KEYS,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const rejected = rejectionOf(exit.cause);
      if (rejected) {
        setProblems({ [rejected.field]: rejected.message });
        return toast.error("Couldn't add the sound", { description: rejected.message });
      }
      return toast.error(failureMessage(exit.cause));
    }
    toast.success(`Added ${exit.value.name}`, {
      description: `Play it with ${guild().prefix}sound ${exit.value.name}.`,
    });
    props.onDone();
  };

  return (
    <form onSubmit={submit} novalidate class="flex flex-col gap-6">
      <FieldGroup>
        <Field data-invalid={problems().file ? true : undefined}>
          <FieldLabel for={`${id}-file`} class={file() ? "sr-only" : undefined}>
            Audio file
          </FieldLabel>
          <FilePicker id={`${id}-file`} file={file()} invalid={!!problems().file} onPick={pick} />
          <FieldError>{problems().file}</FieldError>
          <Switch>
            <Match when={clip().kind === "decoding"}>
              <div class="flex h-28 items-center justify-center gap-2 rounded-lg border bg-background text-muted-foreground">
                <Spinner />
                Reading the file
              </div>
            </Match>
            <Match when={ready()}>
              {(clip) => (
                <>
                  <Trimmer
                    bars={clip().bars}
                    durationMs={clip().durationMs}
                    maxMs={maxMs()}
                    range={range()}
                    playhead={preview.playhead()}
                    onChange={changeRange}
                  />
                  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <Button
                      variant="outline"
                      onClick={() => (preview.playing() ? preview.stop() : void preview.play(clip().buffer, range()))}
                    >
                      <Show when={preview.playing()} fallback={<PlayIcon />}>
                        <StopIcon />
                      </Show>
                      {preview.playing() ? "Stop" : "Listen"}
                    </Button>
                    <FieldDescription class="min-w-0 flex-1 basis-60">
                      Drag the window over the part you want, {props.board.config.maxSeconds} seconds at most. The bot
                      drops the silence at its start and evens out its volume.
                    </FieldDescription>
                  </div>
                </>
              )}
            </Match>
            <Match when={clip().kind === "undecodable"}>
              <FieldDescription>
                Your browser can't open this file to trim it. The bot will try, and keep its first{" "}
                {props.board.config.maxSeconds} seconds.
              </FieldDescription>
            </Match>
          </Switch>
        </Field>

        <div class="grid gap-x-6 gap-y-5 sm:grid-cols-[3fr_2fr]">
          <NameField
            id={`${id}-name`}
            value={name()}
            problem={problems().name}
            hint="What members type to play it."
            onInput={(next) => {
              setNamed(true);
              setName(next);
              setProblems((p) => ({ ...p, name: undefined }));
            }}
          />
          <EmojiField
            id={`${id}-emoji`}
            value={emoji()}
            board={props.board}
            problem={problems().emoji}
            onChange={(next) => {
              setEmoji(next);
              setProblems((p) => ({ ...p, emoji: undefined }));
            }}
          />
        </div>
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" onClick={props.onDone} disabled={busy()}>
          <XIcon />
          Cancel
        </Button>
        <Button type="submit" disabled={busy() || clip().kind === "decoding"}>
          <Show when={busy()} fallback={<PlusIcon />}>
            <Spinner />
          </Show>
          {busy() ? "Adding…" : "Add sound"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Where the file goes in: a target to click or drop it on, and once there is
 * one, its name with a way to pick another.
 */
function FilePicker(props: { id: string; file: File | null; invalid: boolean; onPick: (file: File) => void }) {
  const [over, setOver] = createSignal(false);
  let input: HTMLInputElement | undefined;
  const drag = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(false);
      const dropped = event.dataTransfer?.files[0];
      if (dropped) props.onPick(dropped);
    },
  };
  const field = () => (
    <input
      ref={input}
      id={props.id}
      type="file"
      accept="audio/*,video/*"
      class="sr-only"
      aria-invalid={props.invalid ? "true" : undefined}
      onChange={(event) => {
        const chosen = event.currentTarget.files?.[0];
        if (chosen) props.onPick(chosen);
        // Picking the same file again still counts.
        event.currentTarget.value = "";
      }}
    />
  );

  return (
    <Show
      when={props.file}
      fallback={
        <div
          {...drag}
          class={cn(
            "relative flex flex-col items-center gap-1.5 rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
            over() ? "border-primary bg-primary/5" : "hover:bg-muted/60",
            props.invalid && "border-destructive",
          )}
        >
          <UploadSimpleIcon class="mb-1 size-7 text-muted-foreground" />
          {/* The whole target opens the file picker. */}
          <label for={props.id} class="font-medium after:absolute after:inset-0 after:cursor-pointer">
            Choose an audio file
          </label>
          <span class="text-sm text-muted-foreground">or drop one here: any audio or video file up to 8 MiB</span>
          {field()}
        </div>
      }
    >
      {(file) => (
        <div
          {...drag}
          class={cn("flex items-center gap-3 rounded-lg border px-3 py-2", over() && "border-primary bg-primary/5")}
        >
          <MusicNotesIcon class="shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate">{file().name}</span>
          {field()}
          <Button variant="ghost" size="sm" onClick={() => input?.click()}>
            Choose another
          </Button>
        </div>
      )}
    </Show>
  );
}

type Part = "start" | "end" | "move";

/**
 * The whole file as bars, with a window over the part that becomes the
 * sound. Its edges drag, and move with the arrow keys; the window itself
 * drags along the file, and clicking beside it brings it there.
 */
function Trimmer(props: {
  bars: readonly number[];
  durationMs: number;
  maxMs: number;
  range: Range;
  playhead: number | null;
  onChange: (range: Range) => void;
}) {
  let track: HTMLDivElement | undefined;
  let drag: { part: Part; x: number; from: Range } | null = null;
  const pct = (ms: number) => `${(ms / props.durationMs) * 100}%`;
  const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

  /** Where `part` ends up moved by `by` ms from `from`, within the file and the longest a sound may be. */
  const moved = (part: Part, from: Range, by: number): Range => {
    const { durationMs, maxMs } = props;
    const minMs = Math.min(MIN_MS, durationMs);
    if (part === "start") {
      return { start: clamp(from.start + by, Math.max(0, from.end - maxMs), from.end - minMs), end: from.end };
    }
    if (part === "end") {
      return { start: from.start, end: clamp(from.end + by, from.start + minMs, Math.min(durationMs, from.start + maxMs)) };
    }
    const length = from.end - from.start;
    const start = clamp(from.start + by, 0, durationMs - length);
    return { start, end: start + length };
  };

  const msPerPixel = () => props.durationMs / (track?.getBoundingClientRect().width || 1);

  const onPointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (event.button !== 0) return;
    const part = (event.target as HTMLElement).closest<HTMLElement>("[data-part]")?.dataset.part as Part | undefined;
    let from = props.range;
    if (!part) {
      // Beside the window: centre it where the member pointed, then let them drag it on from there.
      const at = (event.clientX - event.currentTarget.getBoundingClientRect().left) * msPerPixel();
      from = moved("move", from, at - (from.start + from.end) / 2);
      props.onChange(from);
    }
    drag = { part: part ?? "move", x: event.clientX, from };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return;
    props.onChange(moved(drag.part, drag.from, (event.clientX - drag.x) * msPerPixel()));
  };
  const onPointerUp = () => {
    drag = null;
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
    props.onChange(moved(part, props.range, by));
  };

  const Handle = (handle: { part: "start" | "end" }) => (
    <div
      data-part={handle.part}
      role="slider"
      tabindex={0}
      aria-label={handle.part === "start" ? "Start of the sound" : "End of the sound"}
      aria-valuemin={0}
      aria-valuemax={Math.round(props.durationMs)}
      aria-valuenow={Math.round(props.range[handle.part])}
      aria-valuetext={formatTime(props.range[handle.part])}
      onKeyDown={(event) => onKey(handle.part, event)}
      class="group/handle absolute inset-y-0 z-10 flex w-6 -translate-x-1/2 cursor-ew-resize items-center justify-center outline-none"
      style={{ left: pct(props.range[handle.part]) }}
    >
      <span class="h-10 w-1.5 rounded-full bg-primary ring-ring/50 group-focus-visible/handle:ring-3" />
    </div>
  );

  return (
    <div class="flex flex-col gap-1.5">
      <div
        ref={track}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        class="relative h-28 cursor-pointer touch-none rounded-lg border bg-background select-none"
      >
        <div aria-hidden="true" class="absolute inset-x-3 inset-y-4 flex items-center gap-[2px]">
          <For each={props.bars} keyed={false}>
            {(bar, i) => {
              const inside = () => {
                const at = ((i + 0.5) / props.bars.length) * props.durationMs;
                return at >= props.range.start && at <= props.range.end;
              };
              return (
                <span
                  class={["min-h-[3px] flex-1 rounded-full", inside() ? "bg-primary" : "bg-muted-foreground/35"]}
                  style={{ height: `${Math.max(bar(), 6)}%` }}
                />
              );
            }}
          </For>
        </div>
        {/* The bars sit inside a little padding; the window and edges line up with them. */}
        <div class="absolute inset-x-3 inset-y-0">
          <div
            data-part="move"
            class="absolute inset-y-1.5 cursor-grab rounded-md border-2 border-primary/80 bg-primary/10 active:cursor-grabbing"
            style={{ left: pct(props.range.start), width: pct(props.range.end - props.range.start) }}
          />
          <Show when={props.playhead !== null}>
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
      <div class="flex justify-between gap-3 text-sm text-muted-foreground tabular-nums">
        <span>{formatTime(props.range.start)}</span>
        <span class="text-foreground">{seconds(props.range.end - props.range.start)} selected</span>
        <span>{formatTime(props.range.end)}</span>
      </div>
    </div>
  );
}

/** What members type after `!sound` to play it. */
function NameField(props: {
  id: string;
  value: string;
  problem: string | undefined;
  hint?: string;
  onInput: (value: string) => void;
}) {
  const guild = useGuild();
  return (
    <Field data-invalid={props.problem ? true : undefined}>
      <FieldLabel for={props.id}>Name</FieldLabel>
      <InputGroup class="h-9">
        <InputGroupAddon>
          <InputGroupText>{guild().prefix}sound</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={props.id}
          value={props.value}
          maxlength={32}
          autocomplete="off"
          spellcheck={false}
          placeholder="airhorn"
          aria-invalid={props.problem ? "true" : undefined}
          onInput={(event) => props.onInput(event.currentTarget.value)}
        />
      </InputGroup>
      <Show when={props.hint}>
        <FieldDescription>{props.hint}</FieldDescription>
      </Show>
      <FieldError>{props.problem}</FieldError>
    </Field>
  );
}

/** A sound's emoji, which it can do without. */
function EmojiField(props: {
  id: string;
  value: string;
  board: Soundboard;
  problem: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <Field data-invalid={props.problem ? true : undefined}>
      <FieldLabel for={props.id}>Emoji</FieldLabel>
      <div class="flex gap-2">
        <EmojiPicker
          id={props.id}
          value={props.value}
          server={props.board.emojis}
          aria-invalid={props.problem ? "true" : undefined}
          onChange={props.onChange}
        />
        <Show when={props.value}>
          <Button variant="ghost" size="icon-lg" aria-label="No emoji" onClick={() => props.onChange("")}>
            <XIcon />
          </Button>
        </Show>
      </div>
      <FieldDescription>Shown on its button.</FieldDescription>
      <FieldError>{props.problem}</FieldError>
    </Field>
  );
}

export function EditSoundForm(props: { board: Soundboard; sound: SoundInfo; onDone: () => void }) {
  const guild = useGuild();
  const edit = useAtomSet(Api.mutation("editSound"), { mode: "promiseExit" });
  // The form starts from the sound as it was when it opened.
  const [name, setName] = createSignal(untrack(() => props.sound.name));
  const [emoji, setEmoji] = createSignal(untrack(() => props.sound.emoji?.emoji ?? ""));
  const [problems, setProblems] = createSignal<FieldProblems>({});
  const [busy, setBusy] = createSignal(false);
  const id = createUniqueId();

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const trimmed = name().trim().toLowerCase();
    if (!SOUND_NAME.test(trimmed)) return setProblems({ name: BAD_NAME });
    setBusy(true);
    const exit = await edit({
      payload: { guildId: guild().id, id: props.sound.id, name: trimmed, emoji: emoji() || null },
      reactivityKeys: SOUND_KEYS,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const rejected = rejectionOf(exit.cause);
      if (rejected) return setProblems({ [rejected.field]: rejected.message });
      return toast.error(failureMessage(exit.cause));
    }
    toast.success(`Saved ${exit.value.name}`);
    props.onDone();
  };

  return (
    <form onSubmit={submit} novalidate class="flex flex-col gap-6">
      <FieldGroup>
        <NameField
          id={`${id}-name`}
          value={name()}
          problem={problems().name}
          onInput={(next) => {
            setName(next);
            setProblems((p) => ({ ...p, name: undefined }));
          }}
        />
        <EmojiField
          id={`${id}-emoji`}
          value={emoji()}
          board={props.board}
          problem={problems().emoji}
          onChange={(next) => {
            setEmoji(next);
            setProblems((p) => ({ ...p, emoji: undefined }));
          }}
        />
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" onClick={props.onDone} disabled={busy()}>
          <XIcon />
          Cancel
        </Button>
        <Button type="submit" disabled={busy()}>
          <Show when={busy()} fallback={<FloppyDiskIcon />}>
            <Spinner />
          </Show>
          {busy() ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

const ROOT = "/soundboard";
const decodeSettings = Schema.decodeUnknownResult(SoundboardInput);
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

/** What's wrong with the settings before the bot sees them, with paths like the bot's. */
function checkSettings(draft: SoundboardInput): string[] {
  const decoded = decodeSettings(draft, { errors: "all" });
  if (Result.isSuccess(decoded)) return [];
  return formatIssue(decoded.failure.issue).issues.map(
    ({ path = [], message }) =>
      `${ROOT}/${path.map((p) => String(typeof p === "object" ? p.key : p)).join("/")}: ${message}`,
  );
}

/** The `soundboard` section of the settings, for members with `soundboard.manage`. */
export function SoundboardSettings(props: { board: Soundboard; onDone: () => void }) {
  const guild = useGuild();
  const save = useAtomSet(Api.mutation("setSoundboard"), { mode: "promiseExit" });
  const disable = useAtomSet(Api.mutation("disableSoundboard"), { mode: "promiseExit" });
  // What was saved when the form opened.
  const [draft, setDraft] = createSignal<SoundboardInput>(untrack(() => props.board.config));
  const [submitted, setSubmitted] = createSignal(false);
  const [rejected, setRejected] = createSignal<Problems>([]);
  const [busy, setBusy] = createSignal(false);
  const id = createUniqueId();

  const problems = createMemo<Problems>(() => [...(submitted() ? checkSettings(draft()) : []), ...rejected()]);
  const rest = createMemo(() =>
    problems().filter((p) => !/^\/soundboard\/(maxSeconds|maxSounds|idleMinutes): /.test(p)),
  );

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const soundboard = draft();
    if (checkSettings(soundboard).length > 0) return setSubmitted(true);
    setBusy(true);
    const exit = await save({ payload: { guildId: guild().id, soundboard }, reactivityKeys: SOUND_KEYS });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.squash(exit.cause) as { _tag?: string; problems?: readonly string[] };
      if (failure._tag === "SettingsRejected" && failure.problems) {
        setRejected(failure.problems);
        return toast.error("Couldn't save the soundboard", { description: "Check the marked fields." });
      }
      return toast.error(failureMessage(exit.cause));
    }
    toast.success(props.board.on ? "Saved the soundboard" : "The soundboard is on");
    props.onDone();
  };

  const turnOff = async () => {
    setBusy(true);
    const exit = await disable({ payload: { guildId: guild().id }, reactivityKeys: SOUND_KEYS });
    setBusy(false);
    if (Exit.isFailure(exit)) return toast.error(failureMessage(exit.cause));
    toast.success("The soundboard is off", { description: "Its sounds stay for when it's back on." });
    props.onDone();
  };

  const NumberField = (field: {
    key: keyof SoundboardInput;
    label: string;
    unit?: string;
    hint: string;
    step?: number;
  }) => {
    const problem = () => problemAt(problems(), `${ROOT}/${field.key}`);
    return (
      <Field data-invalid={problem() ? true : undefined}>
        <FieldLabel for={`${id}-${field.key}`}>{field.label}</FieldLabel>
        <InputGroup class="h-9">
          <InputGroupInput
            id={`${id}-${field.key}`}
            type="number"
            inputmode="decimal"
            step={field.step ?? 1}
            min={0}
            value={numberValue(draft()[field.key])}
            onInput={(event) => {
              const value = event.currentTarget.valueAsNumber;
              setDraft((d) => ({ ...d, [field.key]: value }));
            }}
            aria-invalid={problem() ? "true" : undefined}
          />
          <Show when={field.unit}>
            <InputGroupAddon align="inline-end">
              <InputGroupText>{field.unit}</InputGroupText>
            </InputGroupAddon>
          </Show>
        </InputGroup>
        <FieldDescription>{field.hint}</FieldDescription>
        <FieldError>{problem()}</FieldError>
      </Field>
    );
  };

  return (
    <form onSubmit={submit} novalidate class="flex flex-col gap-6">
      <FieldGroup>
        <NumberField
          key="maxSeconds"
          label="Longest sound"
          unit="seconds"
          hint="Longer files are cut to this. 30 seconds at most."
          step={0.5}
        />
        <NumberField key="maxSounds" label="Sounds kept" hint="How many the server may have, 500 at most." />
        <NumberField
          key="idleMinutes"
          label="Leave voice after"
          unit="minutes"
          hint="Of quiet, so the next sound starts at once. 0 leaves right after each sound."
        />
        <Show when={rest().length > 0}>
          <p class="text-sm whitespace-pre-line text-destructive">{rest().join("\n")}</p>
        </Show>
      </FieldGroup>
      <DialogFooter>
        <Show when={props.board.on}>
          <Button variant="destructive" class="sm:mr-auto" disabled={busy()} onClick={turnOff}>
            <ProhibitIcon />
            Turn off
          </Button>
        </Show>
        <Button variant="outline" onClick={props.onDone} disabled={busy()}>
          <XIcon />
          Cancel
        </Button>
        <Button type="submit" disabled={busy()}>
          <Show when={busy()} fallback={<FloppyDiskIcon />}>
            <Spinner />
          </Show>
          {busy() ? "Saving…" : props.board.on ? "Save" : "Turn on"}
        </Button>
      </DialogFooter>
    </form>
  );
}
