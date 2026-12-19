import type { JSX } from "@solidjs/web";
import { cn } from "cn";
import { AsyncResult } from "effect/reactivity";
import { type Accessor, createEffect, createMemo, createSignal, For, Repeat, Show } from "solid-js";
import { InfoButton } from "@/components/InfoButton";
import { Placeholder, TextSkeleton } from "@/components/loading";
import { SettingsGroup } from "@/components/settings";
import { Skeleton } from "@/components/ui/skeleton";
import type { EmojiInfo, KarmaOff, KarmaStanding } from "../rpc.ts";
import { Api, KARMA_KEYS } from "./api.ts";
import { useAtomRefresh, useAtomValue } from "./atoms.ts";
import { guildPath } from "./guild.tsx";
import { GuildIcon } from "./Header.tsx";
import { inlineEmoji } from "./MessageText.tsx";
import { Link } from "./router.tsx";

// The member's karma on the profile: one row for each server, with their
// place on its scoreboard and the votes they have left. Servers where karma
// is off are greyed out. How karma works in a server is behind the row's
// info button.

const myKarmaQuery = Api.query("myKarma", undefined, { reactivityKeys: KARMA_KEYS });

export function ProfileKarma() {
  const standings = useAtomValue(myKarmaQuery);
  return (
    <SettingsGroup title="Karma">
      {AsyncResult.matchWithError(standings(), {
        onInitial: () => <StandingsSkeleton />,
        onError: () => <Note>Couldn't load your karma.</Note>,
        onDefect: () => <Note>Couldn't load your karma.</Note>,
        onSuccess: ({ value }) => (
          <ul class="divide-y">
            <For each={value}>
              {(standing) =>
                "off" in standing ? <Off standing={standing} /> : <Standing standing={standing} />
              }
            </For>
          </ul>
        ),
      })}
    </SettingsGroup>
  );
}

function Note(props: { children: JSX.Element }) {
  return <p class="px-5 py-4 text-muted-foreground">{props.children}</p>;
}

function StandingsSkeleton() {
  return (
    <Placeholder label="Loading your karma">
      <ul class="divide-y">
        <Repeat count={2}>
          {(i) => (
            <li class="flex items-center gap-4 px-5 py-4">
              <Skeleton class="size-10 rounded-lg" />
              <div class="flex flex-1 flex-col gap-2">
                <TextSkeleton class={i % 2 ? "w-28" : "w-40"} />
                <TextSkeleton class="h-3 w-48" />
              </div>
              <Skeleton class="h-7 w-10" />
            </li>
          )}
        </Repeat>
      </ul>
    </Placeholder>
  );
}

/** A server's row: its icon and name, the votes left, the member's karma and place, and how karma works there. */
function Standing(props: { standing: KarmaStanding }) {
  const voting = createMemo(() => props.standing.upvotes.length > 0 || props.standing.downvotes.length > 0);
  return (
    <li class="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-4 px-5 py-4">
      <GuildIcon guild={props.standing.guild} class="size-10" />
      <div class="flex min-w-0 flex-col gap-1">
        <Link
          to={guildPath(props.standing.guild.id, "/karma")}
          class="truncate font-medium text-foreground"
          title={`${props.standing.guild.name}'s scoreboard`}
        >
          {props.standing.guild.name}
        </Link>
        <Show when={voting()}>
          <Votes standing={props.standing} />
        </Show>
      </div>
      <div class="flex flex-col items-end">
        <strong
          class={cn(
            "font-heading text-2xl leading-tight font-semibold tabular-nums",
            props.standing.own < 0 ? "text-destructive" : "text-primary",
          )}
        >
          {props.standing.own}
        </strong>
        <Show when={props.standing.rank ?? undefined}>
          {(rank) => <span class="text-xs text-muted-foreground">{ordinal(rank())}</span>}
        </Show>
      </div>
      <InfoButton label="How karma works here" title={`Karma in ${props.standing.guild.name}`}>
        <Rules standing={props.standing} />
      </InfoButton>
    </li>
  );
}

/** A server where karma is off, greyed out, with what the member had when it was on. */
function Off(props: { standing: KarmaOff }) {
  return (
    <li class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-4 opacity-50 [filter:grayscale(100%)]">
      <GuildIcon guild={props.standing.guild} class="size-10" />
      <div class="flex min-w-0 flex-col gap-1">
        <span class="truncate font-medium text-foreground">{props.standing.guild.name}</span>
        <span class="text-sm text-muted-foreground">Off</span>
      </div>
      <strong class="font-heading text-2xl leading-tight font-semibold text-muted-foreground tabular-nums">
        {props.standing.own}
      </strong>
    </li>
  );
}

const pluralRules = new Intl.PluralRules("en", { type: "ordinal" });

/** 1st, 2nd, 3rd, 4th… */
function ordinal(n: number): string {
  const suffix: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
  return `${n}${suffix[pluralRules.select(n)]}`;
}

/** Past this many votes an hour, the meter is one bar instead of a segment per vote. */
const MAX_SEGMENTS = 12;

const minutes = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** How many votes the member has left this hour, as a meter, and when the next comes back once they're out. */
function Votes(props: { standing: KarmaStanding }) {
  const refresh = useAtomRefresh(myKarmaQuery);
  const now = useNow(() => (props.standing.nextVoteAt === null ? null : 30_000));
  // Ask again once a vote is back, so the meter fills up without a reload.
  createEffect(
    () => props.standing.nextVoteAt,
    (nextVoteAt) => {
      if (nextVoteAt === null) return;
      const timer = setTimeout(refresh, Math.max(0, nextVoteAt - Date.now()) + 1000);
      return () => clearTimeout(timer);
    },
  );

  const label = () => {
    const { votesPerHour, votesLeft, nextVoteAt } = props.standing;
    if (votesLeft > 0) {
      return `${votesLeft} of ${votesPerHour} ${votesPerHour === 1 ? "vote" : "votes"} left`;
    }
    const at = now();
    if (nextVoteAt !== null && at !== null) {
      return `Out of votes, next one ${minutes.format(Math.max(1, Math.ceil((nextVoteAt - at) / 60_000)), "minute")}`;
    }
    return "Out of votes for now";
  };

  return (
    <Show
      when={!props.standing.blocked}
      fallback={<p class="text-sm text-muted-foreground">Your votes don't count here.</p>}
    >
      <div class="flex items-center gap-2.5 text-sm text-muted-foreground">
        <div class="flex h-1.5 w-20 shrink-0 gap-0.5" aria-hidden="true">
          <Show
            when={props.standing.votesPerHour <= MAX_SEGMENTS}
            fallback={
              <span class="flex-1 overflow-hidden rounded-full bg-border">
                <span
                  class="block h-full bg-primary"
                  style={{ width: `${(props.standing.votesLeft / props.standing.votesPerHour) * 100}%` }}
                />
              </span>
            }
          >
            <Repeat count={props.standing.votesPerHour}>
              {(i) => (
                <span
                  class={[
                    "flex-1 rounded-full",
                    { "bg-primary": i < props.standing.votesLeft, "bg-border": i >= props.standing.votesLeft },
                  ]}
                />
              )}
            </Repeat>
          </Show>
        </div>
        <span class="min-w-0">{label()}</span>
      </div>
    </Show>
  );
}

/** The time, every `interval` ms; null while `interval` is. */
function useNow(interval: Accessor<number | null>): Accessor<number | null> {
  const [now, setNow] = createSignal(Date.now());
  createEffect(interval, (interval) => {
    if (interval === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  });
  return createMemo(() => (interval() === null ? null : now()));
}

/** What gives and takes karma in a server, as a key: what to do, and what it's worth. */
function Rules(props: { standing: KarmaStanding }) {
  const up = createMemo(() => props.standing.upvotes.length > 0);
  const down = createMemo(() => props.standing.downvotes.length > 0);
  return (
    <Show
      when={up() || down()}
      fallback={<p class="text-muted-foreground">Nothing gives karma here right now.</p>}
    >
      <div class="flex flex-col gap-4">
        <ul class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3">
          <Show when={up()}>
            <Rule symbol={<Emojis list={props.standing.upvotes} />} amount={1}>
              React to give the author a point
            </Rule>
          </Show>
          <Show when={down()}>
            <Rule symbol={<Emojis list={props.standing.downvotes} />} amount={-1}>
              React to take a point away
              <Show when={props.standing.penalty}>
                <span class="block text-muted-foreground">It costs you a point too.</span>
              </Show>
            </Rule>
          </Show>
        </ul>
        <Show when={up() || down()}>
          <p class="text-muted-foreground">
            You can vote {props.standing.votesPerHour === 1 ? "once" : `${props.standing.votesPerHour} times`} an hour.
          </p>
        </Show>
      </div>
    </Show>
  );
}

/** A row of {@link Rules}: the reaction or event, what to do, and the points. */
function Rule(props: { symbol: JSX.Element; amount: number; children: JSX.Element }) {
  return (
    <li class="col-span-3 grid grid-cols-subgrid items-start">
      <span class="flex h-[1.55em] items-center gap-1">{props.symbol}</span>
      <span>{props.children}</span>
      <span
        class={cn(
          "pl-4 text-right font-heading font-semibold tabular-nums",
          props.amount < 0 ? "text-destructive" : "text-primary",
        )}
      >
        {props.amount < 0 ? `−${-props.amount}` : `+${props.amount}`}
      </span>
    </li>
  );
}

/** Emoji side by side, read out as "👍, 👌 or ✅". */
function Emojis(props: { list: readonly EmojiInfo[] }) {
  return (
    <For each={props.list}>
      {(emoji, i) => (
        <>
          <Show when={i() > 0}>
            <span class="sr-only">{i() === props.list.length - 1 ? " or " : ", "}</span>
          </Show>
          <Show when={emoji.url} fallback={<span class="text-[1.1em] leading-none">{emoji.emoji}</span>}>
            {(url) => <img class={inlineEmoji} src={url()} alt={emoji.emoji} />}
          </Show>
        </>
      )}
    </For>
  );
}
