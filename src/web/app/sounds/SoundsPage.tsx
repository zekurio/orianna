import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  Match,
  onSettled,
  Repeat,
  Show,
  Switch,
} from "solid-js";
import { cn } from "cn";
import {
  DotsThreeIcon,
  GearSixIcon,
  HeadphonesIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon,
  StopIcon,
  TrashIcon,
  WaveformIcon,
} from "@/components/icons";
import { Placeholder, TextSkeleton } from "@/components/loading";
import { PageHeader } from "@/components/page";
import { Problem } from "@/components/Problem";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import type { EmojiInfo, Soundboard, SoundboardVoice, SoundInfo } from "../../rpc.ts";
import { Api, failureMessage, SOUND_KEYS, soundboardQuery, soundboardVoiceQuery } from "../api.ts";
import { useSession } from "../App.tsx";
import { useAtomRefresh, useAtomSet, useAtomValue } from "../atoms.ts";
import { emojiImage } from "../emojis.ts";
import { useGuild } from "../guild.tsx";
import {
  closeDialog,
  dialog,
  enter,
  listen,
  listening,
  openDialog,
  play,
  type Playing,
  playing as startedHere,
  type SoundDialog,
  type SoundSort,
  setSort,
  sort,
} from "./view.ts";
import { type Progress, Waveform } from "./Waveform.tsx";

// The soundboard: a pad for each sound, which plays it in the voice channel
// the member is in. Each pad draws its sound's waveform, and fills it with
// brass while it plays for everyone, or with the blue of links while only the
// member listens. Members who may add sounds, or set the soundboard up, get
// the dialogs for that, whose code loads only for them.

const loadForms = () => import("./forms.tsx");
const AddSoundForm = lazy(() => loadForms().then(({ AddSoundForm }) => ({ default: AddSoundForm })));
const EditSoundForm = lazy(() => loadForms().then(({ EditSoundForm }) => ({ default: EditSoundForm })));
const SoundboardSettings = lazy(() =>
  loadForms().then(({ SoundboardSettings }) => ({ default: SoundboardSettings })),
);

/** Who's in which voice channel changes while the page is open, so it's asked again this often. */
const REFRESH_MS = 15_000;

/** With more sounds than this, a search box helps find one. */
const SEARCH_FROM = 12;

const SORTS = Object.entries({ name: "A to Z", plays: "Most played", newest: "Newest" }) as [SoundSort, string][];

const PADS = "grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]";

export function SoundsPage() {
  const guild = useGuild();
  const result = useAtomValue(() => soundboardQuery(guild().id));
  const voiceResult = useAtomValue(() => soundboardVoiceQuery(guild().id));
  const refreshVoice = useAtomRefresh(() => soundboardVoiceQuery(guild().id));
  createEffect(
    () => guild().id,
    (guildId) => {
      enter(guildId);
    },
  );
  refreshWhileOpen(refreshVoice);

  const board = createMemo(() => {
    const value = result();
    return AsyncResult.isSuccess(value) ? value.value : undefined;
  });
  /** Where the member's sounds play and what plays, once the page has asked. */
  const voice = createMemo(() => {
    const value = voiceResult();
    return AsyncResult.isSuccess(value) ? value.value : undefined;
  });
  const playing = usePlaying(board, voice);
  const failed = () => AsyncResult.isFailure(result());

  return (
    <>
      <PageHeader
        title="Soundboard"
        actions={<Show when={board()}>{(board) => <Actions board={board()} playing={playing()} />}</Show>}
      />
      <Switch fallback={<BoardSkeleton />}>
        <Match when={failed()}>
          <Problem />
        </Match>
        <Match when={board()}>
          {(board) => (
            <Show when={board().on} fallback={<Off canManage={board().canManage} />}>
              <Board board={board()} voice={voice()} playing={playing()} onPlayed={refreshVoice} />
            </Show>
          )}
        </Match>
      </Switch>
      <Show when={board()?.canAdd || board()?.canManage ? board() : undefined}>
        {(board) => <Dialogs board={board()} />}
      </Show>
    </>
  );
}

/** Asks again every so often while the page is in view, and as soon as it comes back into view. */
function refreshWhileOpen(refresh: () => void) {
  onSettled(() => {
    const visible = () => document.visibilityState === "visible";
    const onShow = () => visible() && refresh();
    const timer = setInterval(onShow, REFRESH_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  });
}

/**
 * What plays for everyone: the sound the member started from here, or what
 * the bot said it was playing when the page last asked, while it lasts.
 */
function usePlaying(board: () => Soundboard | undefined, voice: () => SoundboardVoice | undefined) {
  // Ticks when a sound is over, since the clock isn't something to track.
  const [tick, setTick] = createSignal(0);
  const remote = createMemo((): Playing | null => {
    const live = voice()?.playing;
    const sound = live && board()?.sounds.find((s) => s.id === live.soundId);
    return live && sound ? { soundId: sound.id, startedAt: live.startedAt, durationMs: sound.durationMs } : null;
  });
  const current = createMemo(() => {
    tick();
    const now = Date.now();
    return [startedHere(), remote()].find((p) => p && p.startedAt + p.durationMs > now) ?? null;
  });
  // Once it's over, the pad and the stop button go back to how they were.
  createEffect(current, (current) => {
    if (!current) return;
    const timer = setTimeout(
      () => {
        if (startedHere() === current) play(null);
        setTick((n) => n + 1);
      },
      current.startedAt + current.durationMs - Date.now(),
    );
    return () => clearTimeout(timer);
  });
  return current;
}

function Actions(props: { board: Soundboard; playing: Playing | null }) {
  const guild = useGuild();
  const stop = useAtomSet(Api.mutation("stopSounds"), { mode: "promiseExit" });
  const [stopping, setStopping] = createSignal(false);

  const onStop = async () => {
    setStopping(true);
    const exit = await stop({ payload: { guildId: guild().id }, reactivityKeys: SOUND_KEYS });
    setStopping(false);
    if (Exit.isFailure(exit)) return toast.error(failureMessage(exit.cause));
    play(null);
  };

  return (
    <>
      <Show when={props.board.on && props.board.canPlay && props.playing}>
        <Button variant="outline" onClick={onStop} disabled={stopping()}>
          <Show when={stopping()} fallback={<StopIcon />}>
            <Spinner />
          </Show>
          Stop
        </Button>
      </Show>
      <Show when={props.board.canManage}>
        <Button
          variant="outline"
          class="max-sm:w-8 max-sm:px-0"
          onClick={() => openDialog({ kind: "settings" })}
        >
          <GearSixIcon />
          <span class="max-sm:sr-only">Settings</span>
        </Button>
      </Show>
      <Show when={props.board.on && props.board.canAdd}>
        <Button onClick={() => openDialog({ kind: "add" })} onPointerEnter={() => void loadForms()}>
          <PlusIcon />
          Add sound
        </Button>
      </Show>
    </>
  );
}

/** Where the member's sounds play, or why they don't. */
function VoiceStatus(props: { board: Soundboard; voice: SoundboardVoice | undefined }) {
  const guild = useGuild();
  const here = () => props.board.canPlay && !!props.voice?.voice;
  return (
    <Show when={props.voice} fallback={<TextSkeleton class="h-5 w-80 max-w-full" />}>
      {(live) => (
        <p class="flex max-w-[65ch] items-start gap-2.5 text-muted-foreground" aria-live="polite">
          <Show when={here()} fallback={<SpeakerSlashIcon class="mt-[0.15em] shrink-0" />}>
            <SpeakerHighIcon weight="fill" class="mt-[0.15em] shrink-0 text-primary" />
          </Show>
          <span>
            <Switch
              fallback={
                <>Join a voice channel in {guild().name} to play sounds there. You can still listen to them here.</>
              }
            >
              <Match when={!props.board.canPlay}>
                You can listen to the sounds here. Playing them in voice takes the soundboard.play permission.
              </Match>
              <Match when={live().voice}>
                {(channel) => (
                  <>
                    Sounds play in <strong class="font-medium text-foreground">{channel().name}</strong>, the voice
                    channel you're in.
                  </>
                )}
              </Match>
            </Switch>
          </span>
        </p>
      )}
    </Show>
  );
}

function Board(props: {
  board: Soundboard;
  voice: SoundboardVoice | undefined;
  playing: Playing | null;
  /** After a sound was played from here, so the page asks the bot what plays. */
  onPlayed: () => void;
}) {
  const guild = useGuild();
  const [query, setQuery] = createSignal("");

  const sounds = createMemo(() => {
    const term = query().trim().toLowerCase();
    const found = term ? props.board.sounds.filter((s) => s.name.includes(term)) : [...props.board.sounds];
    if (sort() === "plays") found.sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
    if (sort() === "newest") found.sort((a, b) => b.addedAt - a.addedAt);
    return found;
  });

  return (
    <Show
      when={props.board.sounds.length > 0}
      fallback={
        <>
          <VoiceStatus board={props.board} voice={props.voice} />
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <WaveformIcon />
              </EmptyMedia>
              <EmptyTitle>No sounds yet</EmptyTitle>
              <EmptyDescription>
                <Show when={props.board.canAdd} fallback="Sounds show up here once members add some.">
                  Add one from any audio file, here or with <code>{guild().prefix}sound add</code>.
                </Show>
              </EmptyDescription>
            </EmptyHeader>
            <Show when={props.board.canAdd}>
              <EmptyContent>
                <Button onClick={() => openDialog({ kind: "add" })}>
                  <PlusIcon />
                  Add the first sound
                </Button>
              </EmptyContent>
            </Show>
          </Empty>
        </>
      }
    >
      <div class="flex flex-col gap-5">
        <VoiceStatus board={props.board} voice={props.voice} />
        <div class="flex flex-wrap items-center gap-3">
          <Show when={props.board.sounds.length > SEARCH_FROM}>
            <InputGroup class="h-9 min-w-0 flex-1 basis-56 sm:max-w-sm">
              <InputGroupAddon>
                <MagnifyingGlassIcon />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                placeholder="Find a sound"
                aria-label="Find a sound"
                maxlength={32}
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
              />
            </InputGroup>
          </Show>
          <Select value={sort()} onValueChange={(value) => setSort(value as SoundSort)}>
            <SelectTrigger class="h-9 w-40" aria-label="Sort sounds">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <For each={SORTS}>{([value, label]) => <SelectItem value={value}>{label}</SelectItem>}</For>
            </SelectContent>
          </Select>
          <Show when={props.board.canAdd}>
            <span class="ml-auto text-sm text-muted-foreground tabular-nums">
              {props.board.config.maxSounds > 0
                ? `${props.board.sounds.length} of ${props.board.config.maxSounds} sounds`
                : `${props.board.sounds.length} ${props.board.sounds.length === 1 ? "sound" : "sounds"}`}
            </span>
          </Show>
        </div>
        <Show
          when={sounds().length > 0}
          fallback={
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MagnifyingGlassIcon />
                </EmptyMedia>
                <EmptyTitle>No sound called "{query().trim()}"</EmptyTitle>
                <EmptyDescription>Sound names are lowercase, like airhorn or sad-trombone.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        >
          <Pads board={props.board} sounds={sounds()} playing={props.playing} onPlayed={props.onPlayed} />
        </Show>
      </div>
    </Show>
  );
}

function Pads(props: {
  board: Soundboard;
  sounds: readonly SoundInfo[];
  playing: Playing | null;
  onPlayed: () => void;
}) {
  const guild = useGuild();
  const playSound = useAtomSet(Api.mutation("playSound"), { mode: "promiseExit" });
  const listenTo = useListen();
  const [starting, setStarting] = createSignal<number | null>(null);

  const onPlay = async (sound: SoundInfo) => {
    if (starting() !== null) return;
    setStarting(sound.id);
    const exit = await playSound({ payload: { guildId: guild().id, id: sound.id } });
    props.onPlayed();
    setStarting(null);
    if (Exit.isFailure(exit)) return toast.error(failureMessage(exit.cause));
    // The bot answers once the sound has started.
    play({ soundId: sound.id, startedAt: Date.now(), durationMs: sound.durationMs });
  };

  /** How far `sound` is, when it plays for everyone or here. */
  const progressOf = (sound: SoundInfo): Progress | null => {
    const live = props.playing;
    if (live?.soundId === sound.id) {
      return {
        key: live.startedAt,
        elapsedMs: Date.now() - live.startedAt,
        durationMs: live.durationMs,
        tone: "text-primary",
      };
    }
    const here = listening();
    return here?.soundId === sound.id
      ? { key: here.startedAt, elapsedMs: 0, durationMs: sound.durationMs, tone: "text-link" }
      : null;
  };

  return (
    <ul class={PADS}>
      {/* Keyed by ID, so a refresh doesn't start a running sweep over. */}
      <For each={props.sounds} keyed={(sound) => sound.id}>
        {(sound) => (
          <Pad
            sound={sound()}
            progress={progressOf(sound())}
            starting={starting() === sound().id}
            disabled={!props.board.canPlay}
            onPlay={() => onPlay(sound())}
            onListen={() => listenTo(sound())}
          />
        )}
      </For>
    </ul>
  );
}

function Pad(props: {
  sound: SoundInfo;
  progress: Progress | null;
  starting: boolean;
  disabled: boolean;
  onPlay: () => void;
  onListen: () => void;
}) {
  const seconds = () => `${(props.sound.durationMs / 1000).toFixed(1)} s`;
  return (
    <li class="relative">
      <button
        type="button"
        onClick={() => (props.disabled ? props.onListen() : props.onPlay())}
        aria-label={`${props.disabled ? "Listen to" : "Play"} ${props.sound.name}, ${seconds()}`}
        class={[
          "flex h-full w-full flex-col gap-2.5 rounded-xl border bg-card p-3 text-left outline-none transition-[background-color,border-color,translate] hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px sm:px-4",
          { "border-primary/70": props.progress?.tone === "text-primary" },
        ]}
      >
        {/* Room on the right for the menu, which sits over the pad. */}
        <span class="flex min-w-0 items-center gap-2 pr-7">
          <Show when={props.sound.emoji}>{(emoji) => <Emoji emoji={emoji()} />}</Show>
          <span class="truncate font-heading text-[1.0625rem]/6 font-semibold">{props.sound.name}</span>
        </span>
        <Waveform peaks={props.sound.peaks} progress={props.progress} class="text-muted-foreground/55" />
        <span class="flex items-center justify-between gap-2 text-sm text-muted-foreground tabular-nums">
          <Show when={props.starting} fallback={<span>{seconds()}</span>}>
            <span class="flex items-center gap-1.5 text-foreground">
              <Spinner />
              Joining
            </span>
          </Show>
          <Show when={props.sound.plays > 0}>
            <span>{props.sound.plays === 1 ? "1 play" : `${props.sound.plays} plays`}</span>
          </Show>
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          class={buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            className: "absolute top-2 right-2 text-muted-foreground",
          })}
          aria-label={`More for ${props.sound.name}`}
        >
          <DotsThreeIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-52">
          <DropdownMenuLabel class="font-normal text-muted-foreground">
            Added by {props.sound.addedBy.name ?? "a former member"}
          </DropdownMenuLabel>
          <DropdownMenuItem onSelect={props.onListen}>
            <HeadphonesIcon />
            Listen here
          </DropdownMenuItem>
          <Show when={props.sound.editable}>
            <DropdownMenuItem onSelect={() => openDialog({ kind: "edit", sound: props.sound })}>
              <PencilSimpleIcon />
              Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => openDialog({ kind: "remove", sound: props.sound })}>
              <TrashIcon />
              Delete
            </DropdownMenuItem>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** A sound's emoji, the way Fluxer draws it. */
function Emoji(props: { emoji: EmojiInfo }) {
  const session = useSession();
  return (
    <img
      src={props.emoji.url ?? emojiImage(session().emojiImages, props.emoji.emoji)}
      alt=""
      class="size-6 shrink-0 object-contain"
      loading="lazy"
    />
  );
}

/** One audio element for listening in the browser, so starting a sound stops the last one. */
const speaker = typeof Audio === "undefined" ? undefined : new Audio();
/** Each sound's audio, fetched once, as an object URL. */
const fetched = new Map<string, Promise<string | null>>();

/** Drops cached browser audio after a sound's audio is edited or replaced. */
function dropCachedAudio(guildId: string, soundId: number): void {
  const key = `${guildId}:${soundId}`;
  const existing = fetched.get(key);
  if (existing) {
    fetched.delete(key);
    void existing.then((url) => url && URL.revokeObjectURL(url));
  }
  if (listening()?.soundId === soundId) {
    speaker?.pause();
    listen(null);
  }
}

/** Plays a sound in the browser, for the member only. */
function useListen() {
  const guild = useGuild();
  const load = useAtomSet(Api.mutation("soundAudio"), { mode: "promiseExit" });

  return async (sound: SoundInfo) => {
    if (!speaker) return;
    const guildId = guild().id;
    const key = `${guildId}:${sound.id}`;
    let url = fetched.get(key);
    if (!url) {
      url = load({ payload: { guildId, id: sound.id } }).then((exit) => {
        if (Exit.isFailure(exit)) {
          fetched.delete(key);
          toast.error(failureMessage(exit.cause));
          return null;
        }
        return URL.createObjectURL(new Blob([exit.value as Uint8Array<ArrayBuffer>], { type: "audio/webm" }));
      });
      fetched.set(key, url);
    }
    const src = await url;
    if (!src) return;
    speaker.pause();
    speaker.src = src;
    speaker.onended = () => listen(null);
    try {
      await speaker.play();
      listen({ soundId: sound.id, startedAt: Date.now() });
    } catch {
      toast.error("Your browser can't play this sound.");
    }
  };
}

type FormDialog = Exclude<SoundDialog, { kind: "remove" }>;

const TITLES: Record<FormDialog["kind"], string> = {
  add: "Add a sound",
  edit: "Edit the sound",
  settings: "Soundboard settings",
};

/** The dialogs for adding, editing and deleting sounds, and for the settings. */
function Dialogs(props: { board: Soundboard }) {
  const guild = useGuild();
  // The forms' code loads with the page, so a dialog opens without a wait.
  onSettled(() => void loadForms());
  const open = () => {
    const current = dialog();
    return current !== null && current.kind !== "remove";
  };
  // Kept while the dialog closes, so its form doesn't vanish as it fades.
  const form = createMemo<FormDialog | undefined>((last) => {
    const current = dialog();
    return current && current.kind !== "remove" ? current : last;
  });
  const editing = () => {
    const current = form();
    return current?.kind === "edit" ? current.sound : undefined;
  };
  return (
    <>
      <Dialog open={open()} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent
          class={form()?.kind === "add" || form()?.kind === "edit" ? "sm:max-w-xl" : "sm:max-w-md"}
          aria-describedby={undefined}
        >
          <Show when={form()}>
            {(form) => (
              <>
                <DialogHeader>
                  <DialogTitle>{TITLES[form().kind]}</DialogTitle>
                </DialogHeader>
                <Loading fallback={<FormSkeleton />}>
                  <Switch>
                    <Match when={form().kind === "add"}>
                      <AddSoundForm board={props.board} onDone={closeDialog} />
                    </Match>
                    <Match when={editing()}>
                      {(sound) => (
                        <EditSoundForm
                          board={props.board}
                          sound={sound()}
                          onAudioChanged={(id) => dropCachedAudio(guild().id, id)}
                          onDone={closeDialog}
                        />
                      )}
                    </Match>
                    <Match when={form().kind === "settings"}>
                      <SoundboardSettings board={props.board} onDone={closeDialog} />
                    </Match>
                  </Switch>
                </Loading>
              </>
            )}
          </Show>
        </DialogContent>
      </Dialog>
      <RemoveDialog />
    </>
  );
}

function RemoveDialog() {
  const guild = useGuild();
  const remove = useAtomSet(Api.mutation("removeSound"), { mode: "promiseExit" });
  const [busy, setBusy] = createSignal(false);
  // Kept while the dialog closes, so its text doesn't vanish as it fades.
  const sound = createMemo<SoundInfo | undefined>((last) => {
    const current = dialog();
    return current?.kind === "remove" ? current.sound : last;
  });

  const onRemove = async () => {
    const target = sound();
    if (!target) return;
    setBusy(true);
    const exit = await remove({ payload: { guildId: guild().id, id: target.id }, reactivityKeys: SOUND_KEYS });
    setBusy(false);
    if (Exit.isFailure(exit)) return toast.error(failureMessage(exit.cause));
    toast.success(`Deleted ${target.name}`);
    closeDialog();
  };

  return (
    <AlertDialog open={dialog()?.kind === "remove"} onOpenChange={(open) => !open && closeDialog()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {sound()?.name}?</AlertDialogTitle>
          <AlertDialogDescription>Nobody can play it after this, and it can't be brought back.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy()}>Keep it</AlertDialogCancel>
          {/* Not one of the dialog's own answers, which close it at once: this one closes once the bot has deleted it. */}
          <Button variant="destructive" disabled={busy()} onClick={() => void onRemove()}>
            <Show when={busy()} fallback={<TrashIcon />}>
              <Spinner />
            </Show>
            Delete
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** While the soundboard is off, with a way to set it up for members who may. */
function Off(props: { canManage: boolean }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SpeakerHighIcon />
        </EmptyMedia>
        <EmptyTitle>The soundboard is off here</EmptyTitle>
        <EmptyDescription>With it on, members play short sounds in the voice channel they're in.</EmptyDescription>
      </EmptyHeader>
      <Show when={props.canManage}>
        <EmptyContent>
          <Button onClick={() => openDialog({ kind: "settings" })} onPointerEnter={() => void loadForms()}>
            <GearSixIcon />
            Set up the soundboard
          </Button>
        </EmptyContent>
      </Show>
    </Empty>
  );
}

/** {@link Board} while it loads: the voice line, the sort, and a few pads. */
function BoardSkeleton() {
  return (
    <Placeholder label="Loading the soundboard" class="flex flex-col gap-5">
      <TextSkeleton class="w-80 max-w-full" />
      <Skeleton class="h-9 w-40 rounded-lg" />
      <ul class={PADS}>
        <Repeat count={8}>
          {(i) => (
            <li class="flex flex-col gap-3 rounded-xl border bg-card p-3 sm:px-4">
              <TextSkeleton class={i % 3 ? "w-20" : "w-28"} />
              <Skeleton class="h-8 w-full" />
              <TextSkeleton class="h-3 w-10" />
            </li>
          )}
        </Repeat>
      </ul>
    </Placeholder>
  );
}

/** A form's fields while its code loads. */
export function FormSkeleton() {
  return (
    <Placeholder label="Loading the form" class="flex flex-col gap-5">
      <Skeleton class="h-28 w-full rounded-lg" />
      <div class="grid gap-5 sm:grid-cols-2">
        <Skeleton class="h-9 w-full rounded-lg" />
        <Skeleton class="h-9 w-full rounded-lg" />
      </div>
    </Placeholder>
  );
}
