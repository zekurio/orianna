import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import {
  Menu as MenuPrimitive,
  MenuContent as MenuContentPrimitive,
  MenuItem as MenuItemPrimitive,
  MenuSeparator as MenuSeparatorPrimitive,
  MenuTrigger as MenuTriggerPrimitive,
} from "@ui-sdk/solid/menu";
import { cn } from "cn";

function DropdownMenu(props: ComponentProps<typeof MenuPrimitive>) {
  return <MenuPrimitive {...props} />;
}

function DropdownMenuTrigger(props: ComponentProps<typeof MenuTriggerPrimitive>) {
  return <MenuTriggerPrimitive {...props} />;
}

function DropdownMenuContent(props: ComponentProps<typeof MenuContentPrimitive> & { class?: string }) {
  const rest = omit(props, "class", "align", "sideOffset", "children");
  return (
    <MenuContentPrimitive
      align={props.align ?? "start"}
      sideOffset={props.sideOffset ?? 4}
      class={cn(
        "z-50 max-h-(--available-height) w-(--anchor-width) min-w-32 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-closed:overflow-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        props.class,
      )}
      {...rest}
    >
      {props.children}
    </MenuContentPrimitive>
  );
}

type DropdownMenuItemProps = ComponentProps<typeof MenuItemPrimitive> & {
  class?: string;
  variant?: "default" | "destructive";
};

function DropdownMenuItem(props: DropdownMenuItemProps) {
  const rest = omit(props, "class", "variant");
  return (
    <MenuItemPrimitive
      data-variant={props.variant ?? "default"}
      destructive={props.variant === "destructive"}
      class={cn(
        "relative flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-destructive data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive",
        props.class,
      )}
      {...rest}
    />
  );
}

function DropdownMenuLabel(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="dropdown-menu-label"
      class={cn("px-2 py-1.5 text-xs font-medium text-muted-foreground", props.class)}
      {...rest}
    />
  );
}

function DropdownMenuSeparator(props: ComponentProps<typeof MenuSeparatorPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return <MenuSeparatorPrimitive class={cn("-mx-1 my-1 h-px bg-border", props.class)} {...rest} />;
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
};
