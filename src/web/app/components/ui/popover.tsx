import type { ComponentProps, JSX } from "@solidjs/web";
import {
  Popover as PopoverPrimitive,
  PopoverClose as PopoverClosePrimitive,
  PopoverContent as PopoverContentPrimitive,
  PopoverDescription as PopoverDescriptionPrimitive,
  PopoverTitle as PopoverTitlePrimitive,
  PopoverTrigger as PopoverTriggerPrimitive,
} from "@ui-sdk/solid/popover";
import { omit } from "solid-js";
import { cn } from "cn";

// A panel of controls beside the thing they change. It's placed against its
// trigger and flipped into the page when there's no room.

function Popover(props: ComponentProps<typeof PopoverPrimitive>) {
  return <PopoverPrimitive {...props} />;
}

type PopoverTriggerProps = Omit<ComponentProps<typeof PopoverTriggerPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function PopoverTrigger(props: PopoverTriggerProps) {
  const rest = omit(props, "class");
  return <PopoverTriggerPrimitive data-slot="popover-trigger" class={props.class} {...rest} />;
}

type PopoverContentProps = Omit<ComponentProps<typeof PopoverContentPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
  align?: "start" | "center" | "end";
  sideOffset?: number;
};

function PopoverContent(props: PopoverContentProps) {
  const rest = omit(props, "class", "align", "sideOffset");
  return (
    <PopoverContentPrimitive
      data-slot="popover-content"
      align={props.align ?? "center"}
      sideOffset={props.sideOffset ?? 4}
      class={cn(
        "z-50 flex w-72 origin-(--transform-origin) flex-col gap-2.5 rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        props.class,
      )}
      {...rest}
    />
  );
}

/**
 * Kept for the old API. A popover is now anchored to its trigger, or to the
 * element its `anchor` prop names, so this renders a plain element.
 */
function PopoverAnchor(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return <div data-slot="popover-anchor" class={props.class} {...rest} />;
}

function PopoverClose(props: Omit<ComponentProps<typeof PopoverClosePrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
}) {
  const rest = omit(props, "class");
  return <PopoverClosePrimitive data-slot="popover-close" class={props.class} {...rest} />;
}

function PopoverHeader(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return <div data-slot="popover-header" class={cn("flex flex-col gap-0.5 text-sm", props.class)} {...rest} />;
}

/** Names the popover, which is what screen readers hear for it. */
function PopoverTitle(props: Omit<ComponentProps<typeof PopoverTitlePrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
}) {
  const rest = omit(props, "class");
  return (
    <PopoverTitlePrimitive
      data-slot="popover-title"
      class={cn("font-sans font-medium", props.class)}
      {...rest}
    />
  );
}

function PopoverDescription(props: Omit<ComponentProps<typeof PopoverDescriptionPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
}) {
  const rest = omit(props, "class");
  return (
    <PopoverDescriptionPrimitive
      data-slot="popover-description"
      class={cn("text-muted-foreground", props.class)}
      {...rest}
    />
  );
}

export {
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
};
