import type { ComponentProps } from "@solidjs/web";
import {
  Select as SelectPrimitive,
  SelectContent as SelectContentPrimitive,
  SelectGroup as SelectGroupPrimitive,
  SelectGroupLabel,
  SelectItem as SelectItemPrimitive,
  SelectItemIndicator,
  SelectSeparator as SelectSeparatorPrimitive,
  SelectTrigger as SelectTriggerPrimitive,
  SelectValue as SelectValuePrimitive,
  type SelectProps as SelectPrimitiveProps,
} from "@ui-sdk/solid/select";
import { type Accessor, createContext, omit, useContext } from "solid-js";
import { cn } from "cn";
import { CaretDownIcon, CheckIcon } from "@/components/icons";

type SelectProps = Omit<
  SelectPrimitiveProps<string, false>,
  "multiple" | "value" | "defaultValue" | "onValueChange"
> & {
  /** The chosen value, or `null` for none. Pass it to control the select. */
  value?: string | null;
  /** The value chosen at first, when uncontrolled. */
  defaultValue?: string | null;
  /** Runs with the value that was chosen. */
  onValueChange?: (value: string) => void;
};

/** Whether the enclosing `<Select>` resolves labels from `items` or `itemToLabel`. */
const SelectHasItemsContext = createContext<Accessor<boolean>>(() => false);

/** A list of choices that opens over the page, so nothing has to wrap it. */
function Select(props: SelectProps) {
  const rest = omit(props, "value", "defaultValue", "onValueChange");
  return (
    <SelectHasItemsContext value={() => props.items !== undefined || props.itemToLabel !== undefined}>
      <SelectPrimitive
        // An empty string is nothing chosen, so the placeholder shows. Someone
        // adding an option starts from `value=""`.
        value={props.value === "" ? null : props.value}
        defaultValue={props.defaultValue === "" ? null : props.defaultValue}
        {...rest}
        onValueChange={(value) => {
          // Callers only hear of a choice, not of clearing one.
          if (value !== null) props.onValueChange?.(value);
        }}
      />
    </SelectHasItemsContext>
  );
}

function SelectGroup(props: ComponentProps<typeof SelectGroupPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <SelectGroupPrimitive
      class={cn("scroll-my-1 p-1", props.class)}
      {...rest}
    />
  );
}

/** The selected item's label, or the placeholder while nothing is picked. */
function SelectValue(props: ComponentProps<typeof SelectValuePrimitive>) {
  return <SelectValuePrimitive {...props} />;
}

type SelectTriggerProps = ComponentProps<typeof SelectTriggerPrimitive> & {
  class?: string;
  size?: "sm" | "default";
};

function SelectTrigger(props: SelectTriggerProps) {
  const rest = omit(props, "class", "size", "children");
  return (
    <SelectTriggerPrimitive
      data-size={props.size ?? "default"}
      class={cn(
        "flex w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        props.class,
      )}
      {...rest}
    >
      {props.children}
      <CaretDownIcon class="pointer-events-none size-4 text-muted-foreground" />
    </SelectTriggerPrimitive>
  );
}

type SelectContentProps = ComponentProps<typeof SelectContentPrimitive> & {
  class?: string;
  /**
   * `popper` opens the list under the trigger; `item-aligned` lays it over
   * the trigger so the chosen item sits on it.
   */
  position?: "popper" | "item-aligned";
};

function SelectContent(props: SelectContentProps) {
  const hasItems = useContext(SelectHasItemsContext);
  const itemAligned = () => props.position === "item-aligned";
  const rest = omit(
    props,
    "class",
    "position",
    "children",
    "align",
    "alignItemWithTrigger",
    "keepMounted",
  );
  return (
    <SelectContentPrimitive
      align={props.align ?? "start"}
      alignItemWithTrigger={itemAligned()}
      data-align-trigger={itemAligned() ? "true" : undefined}
      // Callers that supply `items` or `itemToLabel` resolve closed labels
      // directly without mounting hidden option DOM. Keep mounting closed lists
      // only for callers that still resolve labels from children.
      keepMounted={props.keepMounted ?? !hasItems()}
      class={cn(
        "relative z-50 max-h-(--available-height) min-w-[max(9rem,var(--anchor-width))] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        !itemAligned() &&
          "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
        props.class,
      )}
      {...rest}
    >
      {props.children}
    </SelectContentPrimitive>
  );
}

/** A group's heading. */
function SelectLabel(props: ComponentProps<typeof SelectGroupLabel> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <SelectGroupLabel
      class={cn("px-2 py-1.5 text-xs text-muted-foreground", props.class)}
      {...rest}
    />
  );
}

function SelectItem(props: ComponentProps<typeof SelectItemPrimitive> & { class?: string }) {
  const rest = omit(props, "class", "children");
  return (
    <SelectItemPrimitive
      class={cn(
        "relative flex w-full cursor-default items-center gap-2 rounded-md py-2 pr-8 pl-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        props.class,
      )}
      {...rest}
    >
      <span class="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
        <SelectItemIndicator>
          <CheckIcon class="pointer-events-none" />
        </SelectItemIndicator>
      </span>
      {props.children}
    </SelectItemPrimitive>
  );
}

function SelectSeparator(props: ComponentProps<typeof SelectSeparatorPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <SelectSeparatorPrimitive
      class={cn("pointer-events-none -mx-1 my-1 h-px bg-border", props.class)}
      {...rest}
    />
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
