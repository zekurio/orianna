import type { ComponentProps, JSX } from "@solidjs/web";
import {
  Popover as PopoverPrimitive,
  PopoverContent as PopoverContentPrimitive,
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

export { Popover, PopoverContent, PopoverTrigger };
