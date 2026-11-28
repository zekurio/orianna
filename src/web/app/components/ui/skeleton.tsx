import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "cn";

// bg-accent rather than shadcn's bg-muted, which is the card colour here.

function Skeleton(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="skeleton"
      class={cn("animate-pulse rounded-md bg-accent", props.class)}
      {...rest}
    />
  );
}

export { Skeleton };
