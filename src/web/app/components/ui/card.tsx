import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "cn";

function Card(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="card"
      class={cn(
        "flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]",
        props.class,
      )}
      {...rest}
    />
  );
}

function CardHeader(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="card-header"
      class={cn(
        "grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) [.border-b]:pb-(--card-spacing)",
        props.class,
      )}
      {...rest}
    />
  );
}

export { Card, CardHeader };
