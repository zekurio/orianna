import { Cause, Exit, Result, Schema, SchemaIssue } from "effect";
import { createEffect, createMemo, createSignal, createUniqueId, Match, Show, Switch, untrack } from "solid-js";
import { cn } from "cn";
import { EmojiPicker } from "@/components/EmojiPicker";
import {
  FloppyDiskIcon,
  MusicNotesIcon,
  PlusIcon,
  ProhibitIcon,
  UploadSimpleIcon,
  XIcon,
} from "@/components/icons";
import { Placeholder } from "@/components/loading";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import {
  isSoundName,
  SOUND_NAME_RULE,
  type SoundAudioEdit,
  type Soundboard,
  SoundboardInput,
  type SoundInfo,
  soundKey,
} from "../../rpc.ts";
import { numberValue, type Problems, problemAt } from "../admin/shared.tsx";
import { Api, failureMessage, SOUND_KEYS } from "../api.ts";
import { useAtomSet } from "../atoms.ts";
import { useGuild } from "../guild.tsx";
import {
  type ClipEdit,
  ClipEditor,
  decodeClip,
  type DecodedClip,
  initialClipEdit,
  useClipPreview,
} from "./ClipEditor.tsx";
import { soundAudioUrl } from "./SoundsPage.tsx";

// The soundboard's dialogs: adding a sound, editing one, and the settings.
// Adding and editing both show the interactive waveform editor so members can
// listen, trim, adjust volume and fades, zoom into longer tracks, and toggle
// silence removal or loudness normalization before saving.
//
// A form that saved stays busy while its dialog fades out, so its buttons
// don't change under the member; it's gone once the dialog has closed.

type SoundField = "name" | "emoji" | "file";
type FieldProblems = Partial<Record<SoundField, string>>;

const MIB = 1024 * 1024;

/** A name members can type, made from a file's name, like `sad trombone` from `Sad Trombone (1).mp3`. */
function nameFrom(filename: string): string {
  const name = soundKey(
    filename
      .replace(/\.[^.]+$/, "")
      .normalize("NFC")
      // Like the " (1)" of a second download.
      .replace(/\(\d+\)/g, " ")
      .replace(/[^\p{L}\p{M}\p{N} _.,'’!?&+()-]+/gu, " "),
  );
  return [...name].slice(0, 32).join("").trim();
}

function formatBytes(bytes: number): string {
  const mib = bytes / MIB;
  if (mib >= 1) return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
  return `${Math.ceil(bytes / 1024)} KiB`;
}

/** The SoundRejected the bot answered with, when it did. */
function rejectionOf(cause: Cause.Cause<unknown>): { field: SoundField; message: string } | undefined {
  const failure = Cause.squash(cause) as { _tag?: string; field?: SoundField; message?: string };
  return failure._tag === "SoundRejected" && failure.field && failure.message
    ? { field: failure.field, message: failure.message }
    : undefined;
}

/** How a clip stands while decoding or loading. */
type ClipState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "ready"; clip: DecodedClip }
  | { kind: "undecodable" };

function toAudioEdit(edit: ClipEdit, decoded: DecodedClip | undefined): SoundAudioEdit {
  return {
    startMs: decoded ? Math.round(edit.startMs) : 0,
    // To the end of the file is left to ffmpeg, which knows its length best.
    endMs: decoded && edit.endMs < decoded.durationMs - 1 ? Math.round(edit.endMs) : null,
    volume: edit.volume,
    fadeInMs: Math.round(edit.fadeInMs),
    fadeOutMs: Math.round(edit.fadeOutMs),
    trimSilence: edit.trimSilence,
    normalize: edit.normalize,
  };
}

/** Skeleton shown while an audio file is decoded or fetched for the waveform editor. */
function WaveformSkeleton() {
  return (
    <Placeholder label="Loading the waveform" class="flex flex-col gap-3">
      <Skeleton class="h-28 w-full rounded-lg" />
      <div class="flex items-center gap-2">
        <Skeleton class="h-7 w-20 rounded-lg" />
        <Skeleton class="h-7 w-16 rounded-lg" />
        <Skeleton class="ml-auto h-7 w-24 rounded-lg" />
      </div>
    </Placeholder>
  );
}

export function AddSoundForm(props: { board: Soundboard; onDone: () => void }) {
  const guild = useGuild();
  const add = useAtomSet(Api.mutation("addSound"), { mode: "promiseExit" });
  const transcodePreview = useAtomSet(Api.mutation("previewSound"), { mode: "promiseExit" });
  const preview = useClipPreview();
  const id = createUniqueId();

  const [file, setFile] = createSignal<File | null>(null);
  const [clipState, setClipState] = createSignal<ClipState>({ kind: "none" });
  const [edit, setEdit] = createSignal<ClipEdit>(initialClipEdit(0, 0, { trimSilence: true, normalize: true }));
  const [name, setName] = createSignal("");
  /** The name is the file's until the member types one. */
  const [named, setNamed] = createSignal(false);
  const [emoji, setEmoji] = createSignal("");
  const [problems, setProblems] = createSignal<FieldProblems>({});
  const [busy, setBusy] = createSignal(false);
  /** Only the last file picked counts, if the member picks another while one decodes. */
  let picked = 0;
  /** Bytes of the current picked file, read once and reused on submit. */
  let pickedBytes: Uint8Array | null = null;

  const ready = createMemo(() => {
    const current = clipState();
    return current.kind === "ready" ? current.clip : undefined;
  });

  const pick = async (next: File) => {
    preview.stop();
    const maxFileBytes = props.board.config.maxFileBytes;
    if (maxFileBytes > 0 && next.size > maxFileBytes) {
      return setProblems((p) => ({ ...p, file: `That file is larger than ${formatBytes(maxFileBytes)}.` }));
    }
    const ticket = ++picked;
    pickedBytes = null;
    setProblems((p) => ({ ...p, file: undefined }));
    setFile(next);
    if (!named()) setName(nameFrom(next.name));
    setClipState({ kind: "loading" });

    const bytes = await next.arrayBuffer();
    if (ticket !== picked) return;
    const view = new Uint8Array(bytes);
    pickedBytes = view;

    const decoded = await decodeClip(bytes, async () => {
      const exit = await transcodePreview({
        payload: { guildId: guild().id, file: view },
      });
      if (Exit.isFailure(exit)) return null;
      return exit.value;
    });
    if (ticket !== picked) return;

    if (!decoded) {
      setClipState({ kind: "undecodable" });
      return;
    }
    setClipState({ kind: "ready", clip: decoded });
    setEdit(initialClipEdit(decoded.durationMs, props.board.config.maxSeconds, { trimSilence: true, normalize: true }));
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const chosen = file();
    const trimmed = soundKey(name());
    const found: FieldProblems = {
      file: chosen ? problems().file : "Choose a file first.",
      name: isSoundName(trimmed) ? undefined : SOUND_NAME_RULE,
    };
    if (!chosen || found.file || found.name) return setProblems(found);
    preview.stop();
    setBusy(true);
    const decoded = ready();
    const exit = await add({
      payload: {
        guildId: guild().id,
        name: trimmed,
        emoji: emoji() || null,
        file: pickedBytes ?? new Uint8Array(await chosen.arrayBuffer()),
        ...toAudioEdit(edit(), decoded),
      },
      reactivityKeys: SOUND_KEYS,
    });
    if (Exit.isFailure(exit)) {
      setBusy(false);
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
          <FilePicker
            id={`${id}-file`}
            file={file()}
            maxFileBytes={props.board.config.maxFileBytes}
            invalid={!!problems().file}
            onPick={pick}
          />
          <FieldError>{problems().file}</FieldError>
          <Switch>
            <Match when={clipState().kind === "loading"}>
              <WaveformSkeleton />
            </Match>
            <Match when={ready()}>
              {(clip) => (
                <ClipEditor
                  clip={clip()}
                  maxSeconds={props.board.config.maxSeconds}
                  edit={edit()}
                  onChange={setEdit}
                  preview={preview}
                />
              )}
            </Match>
            <Match when={clipState().kind === "undecodable"}>
              <FieldDescription>
                Couldn't build a preview for this file. The bot will still try to read it when you add it
                <Show when={props.board.config.maxSeconds > 0}>
                  , keeping its first {props.board.config.maxSeconds} seconds
                </Show>
                .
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
        <Button type="submit" disabled={busy() || clipState().kind === "loading"}>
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
function FilePicker(props: {
  id: string;
  file: File | null;
  maxFileBytes: number;
  invalid: boolean;
  emptyLabel?: string;
  currentLabel?: string;
  onPick: (file: File) => void;
}) {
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

  const displayName = () => props.file?.name ?? props.currentLabel ?? null;

  return (
    <Show
      when={displayName()}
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
            {props.emptyLabel ?? "Choose an audio file"}
          </label>
          <span class="text-sm text-muted-foreground">
            or drop one here: any audio or video file
            <Show when={props.maxFileBytes > 0}> up to {formatBytes(props.maxFileBytes)}</Show>
          </span>
          {field()}
        </div>
      }
    >
      {(label) => (
        <div
          {...drag}
          class={cn(
            "flex items-center gap-3 rounded-lg border px-3 py-2",
            over() && "border-primary bg-primary/5",
            props.invalid && "border-destructive",
          )}
        >
          <MusicNotesIcon class="shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate">{label()}</span>
          {field()}
          <Button variant="ghost" size="sm" onClick={() => input?.click()}>
            {props.file ? "Choose another" : "Replace audio"}
          </Button>
        </div>
      )}
    </Show>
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

export function EditSoundForm(props: {
  board: Soundboard;
  sound: SoundInfo;
  onAudioChanged?: (soundId: number) => void;
  onDone: () => void;
}) {
  const guild = useGuild();
  const editSound = useAtomSet(Api.mutation("editSound"), { mode: "promiseExit" });
  const transcodePreview = useAtomSet(Api.mutation("previewSound"), { mode: "promiseExit" });
  const preview = useClipPreview();

  // The form starts from the sound as it was when it opened.
  const [name, setName] = createSignal(untrack(() => props.sound.name));
  const [emoji, setEmoji] = createSignal(untrack(() => props.sound.emoji?.emoji ?? ""));
  const [replacement, setReplacement] = createSignal<File | null>(null);
  const [clipState, setClipState] = createSignal<ClipState>({ kind: "loading" });
  const [edit, setEdit] = createSignal<ClipEdit>(
    initialClipEdit(untrack(() => props.sound.durationMs), untrack(() => props.board.config.maxSeconds), {
      trimSilence: false,
      normalize: false,
    }),
  );
  const [problems, setProblems] = createSignal<FieldProblems>({});
  const [busy, setBusy] = createSignal(false);
  const id = createUniqueId();
  let ticket = 0;
  /** Bytes of the picked replacement file, read once and reused on submit. */
  let replacementBytes: Uint8Array | null = null;

  const ready = createMemo(() => {
    const current = clipState();
    return current.kind === "ready" ? current.clip : undefined;
  });

  // Load the sound's audio into the waveform editor on open and if the target sound changes.
  createEffect(
    () => [guild().id, props.sound.id] as const,
    ([guildId, soundId]) => {
      const run = ++ticket;
      const controller = new AbortController();
      replacementBytes = null;
      preview.stop();
      setName(untrack(() => props.sound.name));
      setEmoji(untrack(() => props.sound.emoji?.emoji ?? ""));
      setReplacement(null);
      setProblems({});
      setClipState({ kind: "loading" });
      void (async () => {
        let buffer: ArrayBuffer;
        try {
          const response = await fetch(soundAudioUrl(guildId, soundId), { signal: controller.signal });
          if (!response.ok) {
            if (run === ticket) setClipState({ kind: "undecodable" });
            return;
          }
          buffer = await response.arrayBuffer();
        } catch {
          if (run === ticket) setClipState({ kind: "undecodable" });
          return;
        }
        if (run !== ticket) return;
        const decoded = await decodeClip(buffer, async () => {
          const transcoded = await transcodePreview({ payload: { guildId, file: new Uint8Array(buffer) } });
          return Exit.isSuccess(transcoded) ? transcoded.value : null;
        });
        if (run !== ticket) return;
        if (!decoded) {
          setClipState({ kind: "undecodable" });
          return;
        }
        setClipState({ kind: "ready", clip: decoded });
        // Existing sound starts full-length with no extra silence-trim or loudness pass.
        setEdit(initialClipEdit(decoded.durationMs, 0, { trimSilence: false, normalize: false }));
      })();
      return () => {
        ticket++;
        controller.abort();
        preview.stop();
      };
    },
  );

  const pickReplacement = async (next: File) => {
    preview.stop();
    const maxFileBytes = props.board.config.maxFileBytes;
    if (maxFileBytes > 0 && next.size > maxFileBytes) {
      return setProblems((p) => ({ ...p, file: `That file is larger than ${formatBytes(maxFileBytes)}.` }));
    }
    const run = ++ticket;
    replacementBytes = null;
    setProblems((p) => ({ ...p, file: undefined }));
    setReplacement(next);
    setClipState({ kind: "loading" });

    const bytes = await next.arrayBuffer();
    if (run !== ticket) return;
    const view = new Uint8Array(bytes);
    replacementBytes = view;
    const decoded = await decodeClip(bytes, async () => {
      const transcoded = await transcodePreview({
        payload: { guildId: guild().id, file: view },
      });
      return Exit.isSuccess(transcoded) ? transcoded.value : null;
    });
    if (run !== ticket) return;
    if (!decoded) {
      setClipState({ kind: "undecodable" });
      return;
    }
    setClipState({ kind: "ready", clip: decoded });
    setEdit(initialClipEdit(decoded.durationMs, props.board.config.maxSeconds, { trimSilence: true, normalize: true }));
  };

  /** True when the member replaced the file or changed trim/volume/fades/processing on the existing clip. */
  const audioChanged = (): boolean => {
    if (replacement() !== null) return true;
    const decoded = ready();
    if (!decoded) return false;
    const current = edit();
    return (
      current.startMs >= 1 ||
      current.endMs < decoded.durationMs - 1 ||
      Math.abs(current.volume - 1) > 0.01 ||
      current.fadeInMs >= 1 ||
      current.fadeOutMs >= 1 ||
      current.trimSilence ||
      current.normalize
    );
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const trimmed = soundKey(name());
    if (!isSoundName(trimmed)) return setProblems({ name: SOUND_NAME_RULE });
    preview.stop();
    setBusy(true);

    const changedAudio = audioChanged();
    const nextFile = replacement();
    const decoded = ready();

    const exit = await editSound({
      payload: {
        guildId: guild().id,
        id: props.sound.id,
        name: trimmed,
        emoji: emoji() || null,
        ...(changedAudio
          ? {
              audio: {
                ...toAudioEdit(edit(), decoded),
                file: nextFile ? (replacementBytes ?? new Uint8Array(await nextFile.arrayBuffer())) : null,
              },
            }
          : {}),
      },
      reactivityKeys: SOUND_KEYS,
    });
    if (Exit.isFailure(exit)) {
      setBusy(false);
      const rejected = rejectionOf(exit.cause);
      if (rejected) {
        setProblems({ [rejected.field]: rejected.message });
        return toast.error("Couldn't save the sound", { description: rejected.message });
      }
      return toast.error(failureMessage(exit.cause));
    }
    if (changedAudio) props.onAudioChanged?.(props.sound.id);
    toast.success(`Saved ${exit.value.name}`);
    props.onDone();
  };

  return (
    <form onSubmit={submit} novalidate class="flex flex-col gap-6">
      <FieldGroup>
        <Field data-invalid={problems().file ? true : undefined}>
          <FieldLabel for={`${id}-file`} class="sr-only">
            Audio
          </FieldLabel>
          <FilePicker
            id={`${id}-file`}
            file={replacement()}
            currentLabel={`${props.sound.name} (${(props.sound.durationMs / 1000).toFixed(1)} s)`}
            maxFileBytes={props.board.config.maxFileBytes}
            invalid={!!problems().file}
            onPick={pickReplacement}
          />
          <FieldError>{problems().file}</FieldError>
          <Switch>
            <Match when={clipState().kind === "loading"}>
              <WaveformSkeleton />
            </Match>
            <Match when={ready()}>
              {(clip) => (
                <ClipEditor
                  clip={clip()}
                  maxSeconds={props.board.config.maxSeconds}
                  edit={edit()}
                  onChange={setEdit}
                  preview={preview}
                />
              )}
            </Match>
            <Match when={clipState().kind === "undecodable"}>
              <FieldDescription>
                Couldn't load a waveform preview for this audio. You can still rename it, change its emoji, or replace
                the audio file.
              </FieldDescription>
            </Match>
          </Switch>
        </Field>

        <div class="grid gap-x-6 gap-y-5 sm:grid-cols-[3fr_2fr]">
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
        </div>
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" onClick={props.onDone} disabled={busy()}>
          <XIcon />
          Cancel
        </Button>
        <Button type="submit" disabled={busy() || clipState().kind === "loading"}>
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
  // Saving turns the soundboard on before the dialog has faded out, which
  // would swap the buttons under it, so the form keeps what it opened on.
  const wasOn = untrack(() => props.board.on);
  const [submitted, setSubmitted] = createSignal(false);
  const [rejected, setRejected] = createSignal<Problems>([]);
  const [busy, setBusy] = createSignal(false);
  const id = createUniqueId();

  const problems = createMemo<Problems>(() => [...(submitted() ? checkSettings(draft()) : []), ...rejected()]);
  const rest = createMemo(() =>
    problems().filter((p) => !/^\/soundboard\/(maxSeconds|maxSounds|maxFileBytes|idleMinutes): /.test(p)),
  );

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const soundboard = draft();
    if (checkSettings(soundboard).length > 0) return setSubmitted(true);
    setBusy(true);
    const exit = await save({ payload: { guildId: guild().id, soundboard }, reactivityKeys: SOUND_KEYS });
    if (Exit.isFailure(exit)) {
      setBusy(false);
      const failure = Cause.squash(exit.cause) as { _tag?: string; problems?: readonly string[] };
      if (failure._tag === "SettingsRejected" && failure.problems) {
        setRejected(failure.problems);
        return toast.error("Couldn't save the soundboard", { description: "Check the marked fields." });
      }
      return toast.error(failureMessage(exit.cause));
    }
    toast.success(wasOn ? "Saved the soundboard" : "The soundboard is on");
    props.onDone();
  };

  const turnOff = async () => {
    setBusy(true);
    const exit = await disable({ payload: { guildId: guild().id }, reactivityKeys: SOUND_KEYS });
    if (Exit.isFailure(exit)) {
      setBusy(false);
      return toast.error(failureMessage(exit.cause));
    }
    toast.success("The soundboard is off", { description: "Its sounds stay for when it's back on." });
    props.onDone();
  };

  const NumberField = (field: {
    key: keyof SoundboardInput;
    label: string;
    unit?: string;
    hint: string;
    step?: number;
    scale?: number;
  }) => {
    const problem = () => problemAt(problems(), `${ROOT}/${field.key}`);
    const shown = () => {
      const scale = field.scale ?? 1;
      const raw = draft()[field.key];
      return Number.isNaN(raw) ? raw : Math.round((raw / scale) * 100) / 100;
    };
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
            value={numberValue(shown())}
            onInput={(event) => {
              const scale = field.scale ?? 1;
              const value = event.currentTarget.valueAsNumber;
              setDraft((d) => ({
                ...d,
                [field.key]: scale === 1 || Number.isNaN(value) ? value : Math.round(value * scale),
              }));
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
          hint="Longer files are cut to this. 0 for no limit."
          step={0.5}
        />
        <NumberField key="maxSounds" label="Sounds kept" hint="How many the server may have. 0 for no limit." />
        <NumberField
          key="maxFileBytes"
          label="Largest upload"
          unit="MiB"
          hint="Largest audio file a member may upload. 0 for no limit."
          scale={MIB}
        />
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
        <Show when={wasOn}>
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
          {busy() ? "Saving…" : wasOn ? "Save" : "Turn on"}
        </Button>
      </DialogFooter>
    </form>
  );
}
