import type { ComponentProps } from "@solidjs/web";
import { Checkbox as CheckboxPrimitive, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import { omit } from "solid-js";
import { cn } from "cn";
import { CheckIcon } from "@/components/icons";

type CheckboxProps = Omit<
  ComponentProps<typeof CheckboxPrimitive>,
  "checked" | "defaultChecked" | "onCheckedChange" | "class"
> & {
  class?: string;
  checked?: boolean | "indeterminate";
  defaultChecked?: boolean | "indeterminate";
  onCheckedChange?: (checked: boolean) => void;
};

/** A box that remembers one yes or no. Its hidden input takes part in forms. */
function Checkbox(props: CheckboxProps) {
  const rest = omit(props, "class", "checked", "defaultChecked", "onCheckedChange", "children");
  return (
    <CheckboxPrimitive
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onCheckedChange={(checked) => props.onCheckedChange?.(checked === true)}
      class={cn(
        "peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors outline-none group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary",
        props.class,
      )}
      {...rest}
    >
      <CheckboxIndicator class="grid place-content-center text-current transition-none [&>svg]:size-3.5">
        <CheckIcon />
      </CheckboxIndicator>
    </CheckboxPrimitive>
  );
}

export { Checkbox };
