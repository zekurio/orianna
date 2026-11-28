import type { ComponentProps } from "@solidjs/web";
import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/solid/switch";
import { omit } from "solid-js";
import { cn } from "cn";

type SwitchProps = Omit<
  ComponentProps<typeof SwitchPrimitive>,
  "checked" | "defaultChecked" | "onCheckedChange" | "class"
> & {
  class?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  size?: "sm" | "default";
};

/** A setting that takes effect as soon as it flips. Its hidden input takes part in forms. */
function Switch(props: SwitchProps) {
  const rest = omit(props, "class", "size", "checked", "defaultChecked", "onCheckedChange");
  return (
    <SwitchPrimitive
      data-size={props.size ?? "default"}
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onCheckedChange={(checked) => props.onCheckedChange?.(checked)}
      class={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-all outline-none group-has-[:focus-visible]/field-label:border-transparent group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-4.5 data-[size=default]:w-8 data-[size=sm]:h-[14px] data-[size=sm]:w-[24px] dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:bg-primary data-unchecked:bg-input dark:data-unchecked:bg-input/80 data-disabled:cursor-not-allowed data-disabled:opacity-50",
        props.class,
      )}
      {...rest}
    >
      <SwitchThumb class="pointer-events-none block rounded-full bg-background ring-0 transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=sm]/switch:data-checked:translate-x-[calc(100%-2px)] dark:data-checked:bg-primary-foreground group-data-[size=default]/switch:data-unchecked:translate-x-0 group-data-[size=sm]/switch:data-unchecked:translate-x-0 dark:data-unchecked:bg-foreground" />
    </SwitchPrimitive>
  );
}

export { Switch };
