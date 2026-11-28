import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import { cn } from "cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

// What stands in for content while it loads: skeletons in its shape, which
// fade in only once the wait is noticeable. Spinners are for buttons whose
// action is running, not for loading.

/** Announces the wait, and fades its skeletons in late. */
export function Placeholder(props: {
  label?: string;
  class?: string;
  children: JSX.Element;
}) {
  return (
    <div role="status" aria-label={props.label ?? "Loading"} class={cn("appear-late", props.class)}>
      {props.children}
    </div>
  );
}

/** A line of text, as wide as `class` says, like `w-40`. */
export function TextSkeleton(props: { class?: string }) {
  return <Skeleton class={cn("h-4 w-full", props.class)} />;
}

/** A labelled input, with its hint. */
export function FieldSkeleton(props: { class?: string }) {
  return (
    <div class={cn("flex flex-col gap-2.5", props.class)}>
      <TextSkeleton class="w-24" />
      <Skeleton class="h-9 w-full rounded-lg" />
      <TextSkeleton class="h-3 w-3/4" />
    </div>
  );
}

/** A card with a title, a line of description, and `rows` rows of a list. */
export function ListCardSkeleton(props: { rows?: number; title?: boolean }) {
  return (
    <Card class="gap-0 py-0">
      <Show when={props.title !== false}>
        <CardHeader class="gap-2 border-b py-5">
          <TextSkeleton class="h-5 w-40" />
          <TextSkeleton class="w-2/3" />
        </CardHeader>
      </Show>
      <ul class="divide-y">
        <For each={Array.from({ length: props.rows ?? 3 }, (_, i) => i)}>
          {(i) => (
            <li class="flex flex-col gap-2.5 px-3 py-3.5 sm:px-5 sm:py-4">
              <TextSkeleton class={i % 2 ? "w-56" : "w-72"} />
              <TextSkeleton class={i % 2 ? "w-1/2" : "w-2/3"} />
            </li>
          )}
        </For>
      </ul>
    </Card>
  );
}

/** A group of settings: its heading, and `rows` rows with a control on the right. */
export function SettingsGroupSkeleton(props: { rows?: number }) {
  return (
    <div class="flex flex-col gap-3">
      <TextSkeleton class="mx-1 my-2 h-5 w-32" />
      <div class="divide-y rounded-xl border bg-card">
        <For each={Array.from({ length: props.rows ?? 2 }, (_, i) => i)}>
          {(i) => (
            <div class="flex items-center justify-between gap-6 px-3 py-3.5 sm:px-5 sm:py-4">
              <TextSkeleton class={i % 2 ? "w-40" : "w-56"} />
              <Skeleton class="h-8 w-32 rounded-lg" />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
