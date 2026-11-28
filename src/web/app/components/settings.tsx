import type { JSX } from "@solidjs/web";
import { children, Show } from "solid-js";
import { cn } from "cn";
import { Label } from "@/components/ui/label";

// Settings as lists, one row each, like the profile's privacy settings and
// the Admin tab. A group has a heading and its rows in one bordered list.
// Each row says what it is on the left and has its control on the right;
// on a phone a wide control, like a select, goes under it. What a
// row holds more of, like a list of channels, goes below it.

/** A heading, something to do with the group beside it, and its rows. */
export function SettingsGroup(props: {
  title: JSX.Element;
  action?: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <section class="flex flex-col gap-3">
      <div class="flex min-h-8 items-center justify-between gap-3 px-1">
        <h2 class="min-w-0 font-heading text-lg/6 font-semibold">{props.title}</h2>
        {props.action}
      </div>
      <div class="divide-y rounded-xl border bg-card">{props.children}</div>
    </section>
  );
}

/**
 * One setting. `id` is its control's, which the title labels and the
 * description and problem describe, as `<id>-description`.
 */
export function SettingRow(props: {
  id?: string;
  title: JSX.Element;
  description?: JSX.Element;
  /** What's wrong with it, under the description. */
  problem?: string;
  control?: JSX.Element;
  /** A control too wide to sit beside the title on a phone, like a select, goes under it there. */
  wide?: boolean;
  /** What goes below it, the row's whole width. */
  children?: JSX.Element;
  class?: string;
}) {
  const description = children(() => props.description);
  const problem = children(() => props.problem);
  return (
    <div class={cn("flex flex-col gap-2.5 px-3 py-3 sm:gap-3 sm:px-5 sm:py-3.5", props.class)}>
      <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div class="flex min-w-0 flex-1 basis-36 flex-col gap-1">
          <Show
            when={props.id}
            fallback={<span class="text-base leading-snug font-medium">{props.title}</span>}
          >
            {(id) => (
              // Only as wide as its text: a label stretched across the row
              // would open or toggle the control from anywhere on it.
              <Label for={id()} class="self-start text-base leading-snug">
                {props.title}
              </Label>
            )}
          </Show>
          <Show when={description() || problem()}>
            <div id={props.id ? `${props.id}-description` : undefined} class="flex flex-col gap-1 text-sm">
              <Show when={description()}>
                <p class="max-w-[72ch] text-muted-foreground">{description()}</p>
              </Show>
              <Show when={problem()}>
                <p role="alert" class="whitespace-pre-line text-destructive">
                  {problem()}
                </p>
              </Show>
            </div>
          </Show>
        </div>
        <Show when={props.control}>
          {(control) => (
            <div class={cn("flex max-w-full min-w-0 items-center justify-end gap-2", props.wide && "max-sm:basis-full")}>
              {control()}
            </div>
          )}
        </Show>
      </div>
      {props.children}
    </div>
  );
}
