import type { ComponentProps, JSX } from "@solidjs/web";
import { createUniqueId, omit } from "solid-js";
import {
  Menu as MenuPrimitive,
  MenuCheckboxItem as MenuCheckboxItemPrimitive,
  MenuContent as MenuContentPrimitive,
  MenuGroup as MenuGroupPrimitive,
  MenuItem as MenuItemPrimitive,
  MenuItemIndicator,
  MenuRadioGroup as MenuRadioGroupPrimitive,
  MenuRadioItem as MenuRadioItemPrimitive,
  MenuSeparator as MenuSeparatorPrimitive,
  MenuSub as MenuSubPrimitive,
  MenuSubContent as MenuSubContentPrimitive,
  MenuSubTrigger as MenuSubTriggerPrimitive,
  MenuTrigger as MenuTriggerPrimitive,
} from "@ui-sdk/solid/menu";
import { cn } from "cn";
import { CaretRightIcon, CheckIcon } from "@/components/icons";

function DropdownMenu(props: ComponentProps<typeof MenuPrimitive>) {
  return <MenuPrimitive {...props} />;
}

/**
 * ui-sdk renders its popups in place, in the browser's top layer, so there's
 * nothing to portal to. Kept so callers can still say where the content goes.
 */
function DropdownMenuPortal(props: { children?: JSX.Element }) {
  return props.children;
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

function DropdownMenuGroup(props: ComponentProps<typeof MenuGroupPrimitive>) {
  return <MenuGroupPrimitive {...props} />;
}

type DropdownMenuItemProps = ComponentProps<typeof MenuItemPrimitive> & {
  class?: string;
  inset?: boolean;
  variant?: "default" | "destructive";
};

function DropdownMenuItem(props: DropdownMenuItemProps) {
  const rest = omit(props, "class", "inset", "variant");
  return (
    <MenuItemPrimitive
      data-inset={props.inset ? "" : undefined}
      data-variant={props.variant ?? "default"}
      destructive={props.variant === "destructive"}
      class={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-inset:pl-7 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive",
        props.class,
      )}
      {...rest}
    />
  );
}

type DropdownMenuCheckboxItemProps = Omit<
  ComponentProps<typeof MenuCheckboxItemPrimitive>,
  "value" | "checked" | "defaultChecked" | "onCheckedChange" | "class"
> & {
  class?: string;
  inset?: boolean;
  /** Names the item when the menu itself reports its toggle. */
  value?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
};

function DropdownMenuCheckboxItem(props: DropdownMenuCheckboxItemProps) {
  const id = createUniqueId();
  const rest = omit(
    props,
    "class",
    "inset",
    "value",
    "checked",
    "defaultChecked",
    "onCheckedChange",
    "children",
  );
  return (
    <MenuCheckboxItemPrimitive
      value={props.value ?? id}
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      data-inset={props.inset ? "" : undefined}
      class={cn(
        "relative flex cursor-default items-center gap-2 rounded-md py-2 pr-8 pl-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        props.class,
      )}
      onCheckedChange={(checked) => props.onCheckedChange?.(checked)}
      {...rest}
    >
      <span
        class="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuItemIndicator>
          <CheckIcon class="pointer-events-none" />
        </MenuItemIndicator>
      </span>
      {props.children}
    </MenuCheckboxItemPrimitive>
  );
}

function DropdownMenuRadioGroup(props: ComponentProps<typeof MenuRadioGroupPrimitive>) {
  return <MenuRadioGroupPrimitive {...props} />;
}

function DropdownMenuRadioItem(
  props: ComponentProps<typeof MenuRadioItemPrimitive> & { class?: string; inset?: boolean },
) {
  const rest = omit(props, "class", "inset", "children");
  return (
    <MenuRadioItemPrimitive
      data-inset={props.inset ? "" : undefined}
      class={cn(
        "relative flex cursor-default items-center gap-2 rounded-md py-2 pr-8 pl-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        props.class,
      )}
      {...rest}
    >
      <span
        class="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuItemIndicator>
          <CheckIcon class="pointer-events-none" />
        </MenuItemIndicator>
      </span>
      {props.children}
    </MenuRadioItemPrimitive>
  );
}

function DropdownMenuLabel(props: ComponentProps<"div"> & { class?: string; inset?: boolean }) {
  const rest = omit(props, "class", "inset");
  return (
    <div
      data-slot="dropdown-menu-label"
      data-inset={props.inset ? "" : undefined}
      class={cn(
        "px-2 py-1.5 text-xs font-medium text-muted-foreground data-inset:pl-7",
        props.class,
      )}
      {...rest}
    />
  );
}

function DropdownMenuSeparator(props: ComponentProps<typeof MenuSeparatorPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <MenuSeparatorPrimitive class={cn("-mx-1 my-1 h-px bg-border", props.class)} {...rest} />
  );
}

function DropdownMenuShortcut(props: ComponentProps<"span"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      class={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/dropdown-menu-item:text-accent-foreground",
        props.class,
      )}
      {...rest}
    />
  );
}

function DropdownMenuSub(props: ComponentProps<typeof MenuSubPrimitive>) {
  return <MenuSubPrimitive {...props} />;
}

function DropdownMenuSubTrigger(
  props: ComponentProps<typeof MenuSubTriggerPrimitive> & { class?: string; inset?: boolean },
) {
  const rest = omit(props, "class", "inset", "children");
  return (
    <MenuSubTriggerPrimitive
      data-inset={props.inset ? "" : undefined}
      class={cn(
        "flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-inset:pl-7 data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        props.class,
      )}
      {...rest}
    >
      {props.children}
      <CaretRightIcon class="ml-auto" />
    </MenuSubTriggerPrimitive>
  );
}

function DropdownMenuSubContent(props: ComponentProps<typeof MenuSubContentPrimitive> & { class?: string }) {
  const rest = omit(props, "class", "children");
  return (
    <MenuSubContentPrimitive
      class={cn(
        "z-50 min-w-[96px] origin-(--transform-origin) overflow-hidden rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        props.class,
      )}
      {...rest}
    >
      {props.children}
    </MenuSubContentPrimitive>
  );
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
