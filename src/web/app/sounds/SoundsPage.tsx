import { createMenuController, type MenuController } from "@ui-sdk/solid/menu";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  createEffect,
  createMemo,
  createProjection,
  createSignal,
  For,
  lazy,
  Loading,
  Match,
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
import { type EmojiInfo, type Soundboard, type SoundboardVoice, type SoundInfo, soundKey } from "../../rpc.ts";
import { Api, failureMessage, SOUND_KEYS, soundboardQuery } from "../api.ts";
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
const prefetchForms = () => void loadForms();
const AddSoundForm = lazy(() => loadForms().then(({ AddSoundForm }) => ({ default: AddSoundForm })));
const EditSoundForm = lazy(() => loadForms().then(({ EditSoundForm }) => ({ default: EditSoundForm })));
const SoundboardSettings = lazy(() =>
  loadForms().then(({ SoundboardSettings }) => ({ default: SoundboardSettings })),
);

/** Who's in which voice channel changes while the page is open, so it's asked again this often. */
const REFRESH_MS = 15_000;
/** Minimum gap between focus/visibility-triggered voice refreshes so both events coalesce. */
const FOCUS_COALESCE_MS = 500;

/**
 * How long a sound may take to start before its pad says the bot is joining,
 * so a quick answer, or a quick no, doesn't flash it.
 */
const JOINING_AFTER_MS = 400;

/** With more sounds than this, a search box helps find one. */
const SEARCH_FROM = 12;

const SORT_ITEMS: { value: SoundSort; label: string }[] = [
  { value: "name", label: "A to Z" },
  { value: "plays", label: "Most played" },
  { value: "newest", label: "Newest" },
];

const PADS = "grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]";

/** Live voice state is short-lived and shouldn't sit in the registry's idle cache. */
const liveVoiceQuery = (guildId: string) =>
  Api.query("soundboardVoice", { guildId }, { reactivityKeys: SOUND_KEYS, timeToLive: 0 });

export function SoundsPage() {
  const guild = useGuild();
  const result = useAtomValue(() => soundboardQuery(guild().id));
  const voiceResult = useAtomValue(() => liveVoiceQuery(guild().id));
  const refreshVoice = useAtomRefresh(() => liveVoiceQuery(guild().id));
  createEffect(
    () => guild().id,
    (guildId) => {
      enter(guildId);
    },
  );

  const board = createMemo(() => {
    const value = result();
    return AsyncResult.isSuccess(value) ? value.value : undefined;
  });
  refreshWhileOpen(() => board()?.on === true, refreshVoice);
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
        actions={<Show when={board()}>{(board) => <Actions board={board()} />}</Show>}
      />
      <Switch fallback={<BoardSkeleton />}>
        <Match when={failed()}>
          <Problem />
        </Match>
        <Match when={board()}>
          {(board) => (
            <Show when={board().on} fallback={<Off canManage={board().canManage} />}>
              <Board board={board()} playing={playing()} onPlayed={refreshVoice} />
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

/** Asks again every so often while the page is in view and the soundboard is on. */
function refreshWhileOpen(enabled: () => boolean, refresh: () => void) {
  const active = createMemo(enabled);
  createEffect(active, (on) => {
    if (!on) return;
    let lastRefresh = Date.now();
    const trigger = (coalesce: boolean) => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (coalesce && now - lastRefresh < FOCUS_COALESCE_MS) return;
      lastRefresh = now;
      refresh();
    };
    const onInterval = () => trigger(false);
    const onShow = () => trigger(true);
    const timer = setInterval(onInterval, REFRESH_MS);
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
  // Once it's over, the pad goes back to how it was.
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

function Actions(props: { board: Soundboard }) {
  return (
    <>
      <Show when={props.board.canManage}>
        <Button
          variant="outline"
          class="max-sm:w-8 max-sm:px-0"
          onClick={() => openDialog({ kind: "settings" })}
          onPointerEnter={prefetchForms}
          onFocus={prefetchForms}
        >
          <GearSixIcon />
          <span class="max-sm:sr-only">Settings</span>
        </Button>
      </Show>
      <Show when={props.board.on && props.board.canAdd}>
        <Button onClick={() => openDialog({ kind: "add" })} onPointerEnter={prefetchForms} onFocus={prefetchForms}>
          <PlusIcon />
          Add sound
        </Button>
      </Show>
    </>
  );
}

function Board(props: {
  board: Soundboard;
  playing: Playing | null;
  /** After a sound was played from here, so the page asks the bot what plays. */
  onPlayed: () => void;
}) {
  const guild = useGuild();
  const [query, setQuery] = createSignal("");

  const sounds = createMemo(() => {
    const term = soundKey(query());
    const found = term ? props.board.sounds.filter((s) => s.name.includes(term)) : [...props.board.sounds];
    if (sort() === "plays") found.sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
    if (sort() === "newest") found.sort((a, b) => b.addedAt - a.addedAt);
    return found;
  });

  return (
    <Show
      when={props.board.sounds.length > 0}
      fallback={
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
              <Button onClick={() => openDialog({ kind: "add" })} onPointerEnter={prefetchForms} onFocus={prefetchForms}>
                <PlusIcon />
                Add the first sound
              </Button>
            </EmptyContent>
          </Show>
        </Empty>
      }
    >
      <div class="flex flex-col gap-5">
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
          <Select items={SORT_ITEMS} value={sort()} onValueChange={(value) => setSort(value as SoundSort)}>
            <SelectTrigger class="h-9 w-40" aria-label="Sort sounds">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <For each={SORT_ITEMS}>{(item) => <SelectItem value={item.value}>{item.label}</SelectItem>}</For>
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
                <EmptyDescription>Try part of its name.</EmptyDescription>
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
  const [joining, setJoining] = createSignal<number | null>(null);
  const menu = createMenuController<SoundInfo>();
  const soundById = createMemo(() => new Map(props.board.sounds.map((s) => [s.id, s])));

  const onPlay = async (sound: SoundInfo) => {
    if (starting() !== null) return;
    setStarting(sound.id);
    const timer = setTimeout(() => setJoining(sound.id), JOINING_AFTER_MS);
    const exit = await playSound({ payload: { guildId: guild().id, id: sound.id } });
    clearTimeout(timer);
    props.onPlayed();
    setStarting(null);
    setJoining(null);
    if (Exit.isFailure(exit)) return toast.error(failureMessage(exit.cause));
    // The bot answers once the sound has started.
    play({ soundId: sound.id, startedAt: Date.now(), durationMs: sound.durationMs });
  };

  // Keyed projections update only the 1-2 active pads instead of all N pads.
  const activeProgress = createProjection<Record<number, Progress | undefined>>((draft) => {
    const live = props.playing;
    const here = listening();
    const liveId = live?.soundId;
    const hereId = here && here.soundId !== liveId ? here.soundId : undefined;

    for (const key in draft) {
      const id = Number(key);
      if (id !== liveId && id !== hereId) delete draft[id];
    }

    if (live) {
      const existing = draft[live.soundId];
      if (!existing || existing.key !== live.startedAt || existing.tone !== "text-primary") {
        draft[live.soundId] = {
          key: live.startedAt,
          elapsedMs: Date.now() - live.startedAt,
          durationMs: live.durationMs,
          tone: "text-primary",
        };
      }
    }

    if (here && hereId !== undefined) {
      const sound = soundById().get(hereId);
      if (sound) {
        const existing = draft[hereId];
        if (!existing || existing.key !== here.startedAt || existing.tone !== "text-link") {
          draft[hereId] = {
            key: here.startedAt,
            elapsedMs: 0,
            durationMs: sound.durationMs,
            tone: "text-link",
          };
        }
      } else {
        delete draft[hereId];
      }
    }
  }, {});

  const activeJoining = createProjection<Record<number, boolean | undefined>>((draft) => {
    const id = joining();
    for (const key in draft) {
      if (Number(key) !== id) delete draft[Number(key)];
    }
    if (id !== null) draft[id] = true;
  }, {});

  return (
    <>
      {/* Mounted before the pad list so each pad trigger binds to the one shared menu directly. */}
      <DropdownMenu controller={menu}>
        <DropdownMenuContent align="end" class="w-52">
          {(state) => (
            <Show when={state.payload as SoundInfo | undefined}>
              {(target) => (
                <>
                  <DropdownMenuLabel class="font-normal text-muted-foreground">
                    Added by {target().addedBy.name ?? "a former member"}
                  </DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => listenTo(target())}>
                    <HeadphonesIcon />
                    Listen here
                  </DropdownMenuItem>
                  <Show when={target().editable}>
                    <DropdownMenuItem
                      onPointerEnter={prefetchForms}
                      onFocus={prefetchForms}
                      onSelect={() => openDialog({ kind: "edit", sound: target() })}
                    >
                      <PencilSimpleIcon />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => openDialog({ kind: "remove", sound: target() })}
                    >
                      <TrashIcon />
                      Delete
                    </DropdownMenuItem>
                  </Show>
                </>
              )}
            </Show>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ul class={PADS}>
        {/* Keyed by ID, so a refresh doesn't start a running sweep over. */}
        <For each={props.sounds} keyed={(sound) => sound.id}>
          {(sound) => (
            <Pad
              sound={sound()}
              progress={activeProgress[sound().id] ?? null}
              joining={activeJoining[sound().id] === true}
              disabled={!props.board.canPlay}
              menu={menu}
              onPlay={() => onPlay(sound())}
              onListen={() => listenTo(sound())}
            />
          )}
        </For>
      </ul>
    </>
  );
}

function Pad(props: {
  sound: SoundInfo;
  progress: Progress | null;
  joining: boolean;
  disabled: boolean;
  menu: MenuController<SoundInfo>;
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
        // It stays put when pressed: its menu sits over it and wouldn't move with it.
        class={[
          "flex h-full w-full flex-col gap-2.5 rounded-xl border bg-card p-3 text-left outline-none transition-[background-color,border-color] hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-4",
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
          <Show when={props.joining} fallback={<span>{seconds()}</span>}>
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
      <DropdownMenuTrigger
        controller={props.menu}
        payload={props.sound}
        class={buttonVariants({
          variant: "ghost",
          size: "icon-sm",
          className: "absolute top-2 right-2 text-muted-foreground",
        })}
        aria-label={`More for ${props.sound.name}`}
        onPointerEnter={() => props.sound.editable && prefetchForms()}
        onFocus={() => props.sound.editable && prefetchForms()}
      >
        <DotsThreeIcon />
      </DropdownMenuTrigger>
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
/** Bumped only for sounds whose audio was replaced in this visit, busting browser HTTP cache. */
const audioVersions = new Map<string, number>();

/** Binary HTTP URL for a sound's Opus WebM audio. */
export function soundAudioUrl(guildId: string, soundId: number): string {
  const base = `/api/guilds/${encodeURIComponent(guildId)}/sounds/${soundId}/audio`;
  const version = audioVersions.get(`${guildId}:${soundId}`);
  return version ? `${base}?v=${version}` : base;
}

/** Stops browser playback and busts the HTTP cache after a sound's audio is replaced. */
function invalidateSoundAudio(guildId: string, soundId: number): void {
  const key = `${guildId}:${soundId}`;
  audioVersions.set(key, (audioVersions.get(key) ?? 0) + 1);
  if (listening()?.soundId === soundId) {
    speaker?.pause();
    listen(null);
  }
}

/** Plays a sound in the browser, for the member only. */
function useListen() {
  const guild = useGuild();
  let playTicket = 0;

  return async (sound: SoundInfo) => {
    if (!speaker) return;
    const ticket = ++playTicket;
    const url = soundAudioUrl(guild().id, sound.id);
    const fullUrl = new URL(url, window.location.origin).href;
    speaker.pause();
    if (speaker.src !== fullUrl || speaker.error) {
      speaker.src = url;
    } else {
      speaker.currentTime = 0;
    }
    speaker.onended = () => {
      if (ticket === playTicket) listen(null);
    };
    try {
      await speaker.play();
      if (ticket === playTicket) {
        listen({ soundId: sound.id, startedAt: Date.now() });
      }
    } catch (error) {
      if (ticket !== playTicket) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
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
                          onAudioChanged={(id) => invalidateSoundAudio(guild().id, id)}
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
    if (listening()?.soundId === target.id) {
      speaker?.pause();
      listen(null);
    }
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
          <Button onClick={() => openDialog({ kind: "settings" })} onPointerEnter={prefetchForms} onFocus={prefetchForms}>
            <GearSixIcon />
            Set up the soundboard
          </Button>
        </EmptyContent>
      </Show>
    </Empty>
  );
}

/** {@link Board} while it loads: the sort and a few pads. */
function BoardSkeleton() {
  return (
    <Placeholder label="Loading the soundboard" class="flex flex-col gap-5">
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
