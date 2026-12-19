import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "cn";

function Input(props: ComponentProps<"input"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <input
      data-slot="input"
      class={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-input/30 px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/80 disabled:opacity-50 aria-invalid:border-destructive/50 aria-invalid:ring-3 aria-invalid:ring-destructive/40 md:text-sm",
        props.class,
      )}
      {...rest}
    />
  );
}

export { Input };
