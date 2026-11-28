import type { ComponentProps } from "@solidjs/web";
import { Separator as SeparatorPrimitive } from "@ui-sdk/solid/separator";
import { omit } from "solid-js";
import { cn } from "cn";

function Separator(
  props: ComponentProps<typeof SeparatorPrimitive> & { class?: string },
) {
  const rest = omit(props, "class", "orientation", "decorative");
  return (
    <SeparatorPrimitive
      data-slot="separator"
      decorative={props.decorative ?? true}
      orientation={props.orientation ?? "horizontal"}
      class={cn(
        "shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch",
        props.class,
      )}
      {...rest}
    />
  );
}

export { Separator };
