import type { ComponentProps } from "@solidjs/web";
import { Label as LabelPrimitive } from "@ui-sdk/solid/label";
import { omit } from "solid-js";
import { cn } from "cn";

function Label(props: ComponentProps<typeof LabelPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <LabelPrimitive
      data-slot="label"
      class={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        props.class,
      )}
      {...rest}
    />
  );
}

export { Label };
