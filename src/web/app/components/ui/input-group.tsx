import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "cn";

import { Input } from "@/components/ui/input";

function InputGroup(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="input-group"
      role="group"
      class={cn(
        "relative flex h-8 w-full min-w-0 items-center rounded-lg border border-input transition-colors outline-none has-disabled:bg-input/80 has-disabled:opacity-50 has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-3 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-3 has-[[data-slot][aria-invalid=true]]:ring-destructive/40 dark:bg-input/30 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
        props.class,
      )}
      {...rest}
    />
  );
}

function InputGroupAddon(
  props: ComponentProps<"div"> & { align?: "inline-start" | "inline-end"; class?: string },
) {
  const rest = omit(props, "class", "align");
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={props.align ?? "inline-start"}
      class={cn(
        "flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium text-muted-foreground select-none [&>svg:not([class*='size-'])]:size-4",
        props.align === "inline-end" ? "order-last pr-2" : "order-first pl-2",
        props.class,
      )}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) {
          return;
        }
        event.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
      {...rest}
    />
  );
}

function InputGroupText(props: ComponentProps<"span"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <span
      class={cn(
        "flex items-center gap-2 text-sm text-muted-foreground [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
        props.class,
      )}
      {...rest}
    />
  );
}

function InputGroupInput(props: ComponentProps<"input"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <Input
      data-slot="input-group-control"
      class={cn(
        "flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 disabled:bg-transparent aria-invalid:ring-0 dark:bg-transparent dark:disabled:bg-transparent",
        props.class,
      )}
      {...rest}
    />
  );
}

export { InputGroup, InputGroupAddon, InputGroupText, InputGroupInput };
