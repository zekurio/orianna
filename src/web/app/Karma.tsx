import { AsyncResult } from "effect/reactivity";
import {
  type Accessor,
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
  untrack,
} from "solid-js";
import { ArrowClockwiseIcon, GearSixIcon, MagnifyingGlassIcon, ThumbsUpIcon } from "@/components/icons";
import { cn } from "cn";
import { FieldSkeleton, Placeholder, TextSkeleton } from "@/components/loading";
import { PageHeader } from "@/components/page";
import { Problem } from "@/components/Problem";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import type { KarmaBoard, KarmaEntry } from "../rpc.ts";
import { Api, KARMA_KEYS, karmaSetupQuery } from "./api.ts";
import { useSession } from "./App.tsx";
import { useAtomMount, useAtomRefresh, useAtomValue } from "./atoms.ts";
import { useGuild } from "./guild.tsx";
import { useKarmaView } from "./karmaView.ts";

// The server's karma scoreboard, as shinpuru's `/karma` shows it, with a
// search for members further down. Members with `karma.config` change karma
// here too. A member's own karma is on their profile.

// Few members may change karma, so the form's code loads only for them.
const loadForm = () => import("./KarmaForm.tsx");
const KarmaSettings = lazy(() => loadForm().then(({ KarmaSettings }) => ({ default: KarmaSettings })));

const karmaQuery = (guildId: string) => Api.query("karma", { guildId }, { reactivityKeys: KARMA_KEYS });

/** Which of the scoreboard's shapes the query is in. */
type BoardView = "loading" | "failed" | "board" | "off";

export function KarmaPage() {
  const guild = useGuild();
  const karma = useAtomValue(() => karmaQuery(guild().id));
  const refresh = useAtomRefresh(() => karmaQuery(guild().id));
  const { setSettingsOpen, enter } = useKarmaView();
  createEffect(
    () => guild().id,
    (guildId) => {
      enter(guildId);
    },
  );
  // The board keeps its search across a refresh, so only the shape of the
  // query decides what's shown, not the value.
  const view = createMemo<BoardView>(() =>
    AsyncResult.matchWithError(karma(), {
      onInitial: () => "loading",
      onError: () => "failed",
      onDefect: () => "failed",
      onSuccess: ({ value }) => (value ? "board" : "off"),
    }),
  );
  const board = createMemo(() => {
    const result = karma();
    return AsyncResult.isSuccess(result) ? result.value : undefined;
  });

  return (
    <>
      <PageHeader
        title="Karma"
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh" onClick={refresh}>
              <ArrowClockwiseIcon />
            </Button>
            <Show when={guild().configKarma}>
              <Button variant="outline" class="max-sm:w-8 max-sm:px-0" onClick={() => setSettingsOpen(true)}>
                <GearSixIcon />
                <span class="max-sm:sr-only">Settings</span>
              </Button>
            </Show>
          </>
        }
      />
      <Show when={guild().configKarma}>
        <SettingsDialog />
      </Show>
      <Switch>
        <Match when={view() === "loading"}>
          <BoardSkeleton />
        </Match>
        <Match when={view() === "failed"}>
          <Problem />
        </Match>
        <Match when={view() === "board"}>
          <Show when={board()}>{(board) => <Board board={board()} />}</Show>
        </Match>
        <Match when={view() === "off"}>
          <Off />
        </Match>
      </Switch>
    </>
  );
}

/** The karma settings, over the page. */
function SettingsDialog() {
  const guild = useGuild();
  const { settingsOpen, setSettingsOpen } = useKarmaView();
  // The form and what it offers load with the page, so they're there as soon
  // as the dialog opens.
  useAtomMount(() => karmaSetupQuery(guild().id));
  onSettled(() => void loadForm());
  return (
    <Dialog open={settingsOpen()} onOpenChange={setSettingsOpen}>
      <DialogContent class="sm:max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Karma settings</DialogTitle>
        </DialogHeader>
        <Loading fallback={<KarmaSettingsSkeleton />}>
          <KarmaSettings onCancel={() => setSettingsOpen(false)} onDone={() => setSettingsOpen(false)} />
        </Loading>
      </DialogContent>
    </Dialog>
  );
}

/** The settings form's fields, while they load, so the dialog doesn't jump when they come in. */
export function KarmaSettingsSkeleton() {
  return (
    <Placeholder label="Loading the settings" class="grid gap-x-6 gap-y-5 sm:grid-cols-2">
      <FieldSkeleton />
      <FieldSkeleton />
      <FieldSkeleton />
      <FieldSkeleton />
    </Placeholder>
  );
}

/** {@link Board} while it loads. */
function BoardSkeleton() {
  return (
    <Placeholder label="Loading karma" class="flex flex-col gap-4">
      <Skeleton class="h-8 w-full rounded-lg sm:max-w-sm" />
      <ScoreboardSkeleton />
    </Placeholder>
  );
}

function ScoreboardSkeleton(props: { rows?: number }) {
  return (
    <Card class="gap-0 py-0">
      <ul class="divide-y">
        <Repeat count={props.rows ?? 5}>
          {(i) => (
            <li class="flex items-center gap-3 px-3 py-3 sm:px-5">
              <TextSkeleton class="w-5" />
              <Skeleton class="size-8 rounded-full" />
              <TextSkeleton class={i % 2 ? "w-28" : "w-40"} />
              <TextSkeleton class="ml-auto w-8" />
            </li>
          )}
        </Repeat>
      </ul>
    </Card>
  );
}

/** Karma while it's off; with a way to set it up for members who may. */
function Off() {
  const guild = useGuild();
  const { setSettingsOpen } = useKarmaView();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ThumbsUpIcon />
        </EmptyMedia>
        <EmptyTitle>Karma is off here</EmptyTitle>
        <EmptyDescription>Members give each other karma by reacting to messages.</EmptyDescription>
      </EmptyHeader>
      <Show when={guild().configKarma}>
        <EmptyContent>
          <Button onClick={() => setSettingsOpen(true)}>
            <GearSixIcon />
            Set up karma
          </Button>
        </EmptyContent>
      </Show>
    </Empty>
  );
}

function Board(props: { board: KarmaBoard }) {
  const [query, setQuery] = createSignal("");
  const debounced = useDebounced(() => query().trim(), 300);
  // Back to the scoreboard as soon as the box is empty.
  const search = () => (query().trim() ? debounced() : "");
  return (
    <Show
      when={props.board.top.length > 0}
      fallback={
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ThumbsUpIcon />
            </EmptyMedia>
            <EmptyTitle>Nobody has karma here yet</EmptyTitle>
            <EmptyDescription>Members get it when others react to their messages.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
    >
      <div class="flex flex-col gap-4">
        <InputGroup class="h-9 sm:max-w-sm">
          <InputGroupAddon>
            <MagnifyingGlassIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Search members"
            aria-label="Search members"
            maxlength={100}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </InputGroup>
        <Show when={search()} keyed fallback={<Scoreboard entries={props.board.top} />}>
          {(search) => <SearchResults query={search} />}
        </Show>
      </div>
    </Show>
  );
}

/** The members matching a search, with their places on the whole scoreboard. */
function SearchResults(props: { query: string }) {
  const guild = useGuild();
  const results = useAtomValue(() =>
    Api.query("karmaSearch", { guildId: guild().id, query: props.query }, { reactivityKeys: KARMA_KEYS }),
  );
  return (
    <>
      {AsyncResult.matchWithError(results(), {
        onInitial: () => (
          <Placeholder label="Searching">
            <ScoreboardSkeleton rows={3} />
          </Placeholder>
        ),
        onError: () => <Problem />,
        onDefect: () => <Problem />,
        onSuccess: ({ value }) =>
          value.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MagnifyingGlassIcon />
                </EmptyMedia>
                <EmptyTitle>No one called "{props.query}" has karma</EmptyTitle>
                <EmptyDescription>Members show up here once they have some.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Scoreboard entries={value} />
          ),
      })}
    </>
  );
}

function Scoreboard(props: { entries: readonly KarmaEntry[] }) {
  const session = useSession();
  return (
    <Card class="gap-0 py-0">
      <ol class="divide-y">
        <For each={props.entries}>
          {(entry) => (
            <li class="flex items-center gap-3 px-3 py-3 sm:px-5">
              <span class="w-6 shrink-0 text-right text-muted-foreground tabular-nums">{entry.rank}</span>
              <Avatar class="size-8">
                <AvatarImage src={entry.avatarUrl} alt="" />
                <AvatarFallback>{entry.name.slice(0, 1)}</AvatarFallback>
              </Avatar>
              <span class="min-w-0 flex-1 truncate">
                {entry.name}
                <Show when={entry.userId === session().user.id}>
                  <span class="text-muted-foreground"> (you)</span>
                </Show>
              </span>
              <strong class={cn("tabular-nums", entry.value < 0 ? "text-destructive" : "text-primary")}>
                {entry.value}
              </strong>
            </li>
          )}
        </For>
      </ol>
    </Card>
  );
}

/** `value`, once it has stayed the same for `delay` ms. */
function useDebounced(value: Accessor<string>, delay: number): Accessor<string> {
  const [settled, setSettled] = createSignal(untrack(value));
  createEffect(value, (next) => {
    const timer = setTimeout(() => setSettled(next), delay);
    return () => clearTimeout(timer);
  });
  return settled;
}
