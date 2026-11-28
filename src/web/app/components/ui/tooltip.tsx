import type { ComponentProps, JSX } from "@solidjs/web";
import {
  Tooltip as TooltipPrimitive,
  TooltipContent as TooltipContentPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
} from "@ui-sdk/solid/tooltip";
import { omit } from "solid-js";
import { cn } from "cn";

// A short hint on hover and keyboard focus. The content is in the page from
// the start, hidden, so it names its trigger before focus reaches it.

/**
 * Kept for the old API: ui-sdk needs no provider, and the delay is a prop of
 * `Tooltip` itself. Its children render as they are.
 */
function TooltipProvider(props: { children?: JSX.Element }) {
  return <>{props.children}</>;
}

const DEFAULT_DELAY = 200;

type TooltipProps = Omit<ComponentProps<typeof TooltipPrimitive>, "delay"> & {
  /** Milliseconds the pointer rests on the trigger before the tooltip opens. */
  delay?: number;
};

function Tooltip(props: TooltipProps) {
  const rest = omit(props, "delay");
  return (
    <TooltipProvider>
      <TooltipPrimitive delay={props.delay ?? DEFAULT_DELAY} {...rest} />
    </TooltipProvider>
  );
}

type TooltipTriggerProps = Omit<ComponentProps<typeof TooltipTriggerPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function TooltipTrigger(props: TooltipTriggerProps) {
  const rest = omit(props, "class");
  return <TooltipTriggerPrimitive data-slot="tooltip-trigger" class={props.class} {...rest} />;
}

type TooltipContentProps = Omit<ComponentProps<typeof TooltipContentPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
  sideOffset?: number;
};

function TooltipContent(props: TooltipContentProps) {
  const rest = omit(props, "class", "sideOffset");
  return (
    <TooltipContentPrimitive
      data-slot="tooltip-content"
      sideOffset={props.sideOffset ?? 6}
      class={cn(
        "z-50 w-fit max-w-xs origin-(--transform-origin) rounded-md bg-foreground px-2.5 py-1.5 text-xs text-background duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        props.class,
      )}
      {...rest}
    />
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
