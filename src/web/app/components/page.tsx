import type { JSX } from "@solidjs/web";
import { createEffect, Show } from "solid-js";

// How a page is laid out. The primitives inside a page are in components/ui.

/** The width of every page, with its gutters. The header spans the whole window instead. */
export const container = "mx-auto w-full max-w-page px-4 sm:px-6 lg:px-10";

/** Pages without the header, like signing in, centred on the screen. */
export const standalone =
  "flex min-h-dvh flex-col items-center justify-center gap-4 px-6 py-8 text-center text-muted-foreground";

/** A page's title, what it's for, and what can be done on it. */
export function PageHeader(props: { title: string; lead?: JSX.Element; actions?: JSX.Element }) {
  createEffect(
    () => props.title,
    (title) => {
      document.title = `${title} – Orianna`;
    },
  );
  return (
    <header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div class="flex min-w-0 flex-col gap-2">
        <h1 class="text-3xl/9 sm:text-4xl/11">{props.title}</h1>
        <Show when={props.lead}>{(lead) => <Lead>{lead()}</Lead>}</Show>
      </div>
      <Show when={props.actions}>{(actions) => <div class="flex flex-wrap gap-3">{actions()}</div>}</Show>
    </header>
  );
}

/** Running text under a title, held to a readable length. */
export function Lead(props: { children: JSX.Element }) {
  return <p class="max-w-[65ch] text-lg text-muted-foreground">{props.children}</p>;
}

/** A section's title within a page. */
export function SectionTitle(props: { children: JSX.Element }) {
  return <h2 class="text-2xl leading-tight">{props.children}</h2>;
}

/**
 * A page with a column of its own, like the commands page's search and
 * section links. On wide screens the column runs down the window's left
 * edge, 16rem wide, and stays put while the page scrolls; the page stays
 * centred like the others, moving right only as far as it takes to keep 2rem
 * clear of it. Its content starts at the centred page's edge,
 * (100vw - 72rem) / 2, plus its 2.5rem padding. On narrow screens the column
 * goes between the header and the content.
 */
export function WithSidebar(props: {
  header: JSX.Element;
  sidebar: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <div class="flex flex-1 flex-col gap-6 lg:ml-[max(0px,calc(15.5rem_-_max(0px,50vw_-_36rem)))]">
      {props.header}
      {/* Below the header, which is 4rem tall on wide screens. */}
      <Show when={props.sidebar}>
        {(sidebar) => (
          <aside class="flex flex-col gap-4 lg:fixed lg:top-16 lg:bottom-0 lg:left-0 lg:w-64 lg:overflow-y-auto lg:border-r lg:px-6 lg:pt-12 lg:pb-6">
            {sidebar()}
          </aside>
        )}
      </Show>
      <div class="flex min-w-0 flex-1 flex-col">{props.children}</div>
    </div>
  );
}
