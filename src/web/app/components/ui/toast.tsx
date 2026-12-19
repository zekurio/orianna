import {
  Toast as ToastPrimitive,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast as push,
} from "@ui-sdk/solid/toast";
import { Match, Switch } from "solid-js";

import {
  CheckCircleIcon,
  InfoIcon,
  SpinnerIcon,
  WarningIcon,
  XCircleIcon,
} from "@/components/icons";
import { setToasterMounted } from "./toaster-mount.ts";

// Mount `<Toaster />` as soon as any page that imports `toast` loads, so the
// region is ready before the member triggers an action while staying out of the
// initial bundle.
queueMicrotask(() => setToasterMounted(true));

// Feedback for an action that just ran: a saved setting, a call that failed.
// Pages call `toast.success(...)` or `toast.error(...)`; the app renders one
// `<Toaster />`, which shows them bottom right until they go away.

export interface ToastOptions {
  /** A second line under the title. */
  description?: string;
}

/** Shows a toast, and returns its id, so a later call can update or dismiss it. */
export const toast = {
  success(title: string, options?: ToastOptions): string {
    setToasterMounted(true);
    return push.success(title, options);
  },
  error(title: string, options?: ToastOptions): string {
    setToasterMounted(true);
    return push.error(title, options);
  },
  info(title: string, options?: ToastOptions): string {
    setToasterMounted(true);
    return push.info(title, options);
  },
  warning(title: string, options?: ToastOptions): string {
    setToasterMounted(true);
    return push.warning(title, options);
  },
};

/** Where toasts appear: bottom right, above the tab bar on narrow screens. Mount it once. */
export function Toaster() {
  return (
    <ToastRegion
      side="bottom"
      align="end"
      aria-label="Notifications"
      class="pointer-events-none fixed end-4 bottom-[calc(var(--toast-bottom)+var(--keyboard-inset,0px))] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col [&>[data-slot=toast-list]]:flex [&>[data-slot=toast-list]]:flex-col-reverse [&>[data-slot=toast-list]]:gap-2"
    >
      {(data) => (
        <ToastPrimitive class="pointer-events-auto flex items-start gap-3 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-lg transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none [&[data-ending-style]]:translate-y-1 [&[data-ending-style]]:opacity-0 [&[data-ending-style]]:duration-150 [&[data-starting-style]]:translate-y-1 [&[data-starting-style]]:opacity-0">
          <ToastIcon type={data.type} />
          <div class="flex min-w-0 flex-col gap-0.5">
            <ToastTitle class="font-medium" />
            <ToastDescription class="text-muted-foreground" />
          </div>
        </ToastPrimitive>
      )}
    </ToastRegion>
  );
}

function ToastIcon(props: { type: string }) {
  return (
    <Switch>
      <Match when={props.type === "success"}>
        <CheckCircleIcon class="size-4 shrink-0" />
      </Match>
      <Match when={props.type === "error"}>
        <XCircleIcon class="size-4 shrink-0" />
      </Match>
      <Match when={props.type === "warning"}>
        <WarningIcon class="size-4 shrink-0" />
      </Match>
      <Match when={props.type === "info"}>
        <InfoIcon class="size-4 shrink-0" />
      </Match>
      <Match when={props.type === "loading"}>
        <SpinnerIcon class="size-4 shrink-0 animate-spin" />
      </Match>
    </Switch>
  );
}
