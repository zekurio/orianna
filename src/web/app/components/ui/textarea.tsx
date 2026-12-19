import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "cn";

function Textarea(props: ComponentProps<"textarea"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <textarea
      data-slot="textarea"
      class={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-input/30 px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/80 disabled:opacity-50 aria-invalid:border-destructive/50 aria-invalid:ring-3 aria-invalid:ring-destructive/40 md:text-sm",
        props.class,
      )}
      {...rest}
    />
  );
}

export { Textarea };
