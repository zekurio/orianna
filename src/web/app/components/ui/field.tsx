import type { ComponentProps } from "@solidjs/web";
import { omit, Show } from "solid-js";
import { cn } from "cn";

import { Label } from "@/components/ui/label";

function FieldSet(props: ComponentProps<"fieldset"> & { class?: string }) {
  const rest = omit(props, "class");
  return <fieldset data-slot="field-set" class={cn("flex flex-col gap-4", props.class)} {...rest} />;
}

function FieldLegend(props: ComponentProps<"legend"> & { class?: string; variant?: "legend" | "label" }) {
  const rest = omit(props, "class", "variant");
  return (
    <legend
      data-slot="field-legend"
      data-variant={props.variant ?? "legend"}
      class={cn("mb-1.5 font-medium", (props.variant ?? "legend") === "label" ? "text-sm" : "text-base", props.class)}
      {...rest}
    />
  );
}

function FieldGroup(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return <div data-slot="field-group" class={cn("flex w-full flex-col gap-5", props.class)} {...rest} />;
}

function Field(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      role="group"
      data-slot="field"
      class={cn(
        "flex w-full flex-col gap-2 *:w-full data-[invalid=true]:text-destructive [&>.sr-only]:w-auto",
        props.class,
      )}
      {...rest}
    />
  );
}

function FieldLabel(props: ComponentProps<typeof Label> & { class?: string }) {
  const rest = omit(props, "class");
  return <Label data-slot="field-label" class={cn("flex w-fit gap-2 leading-5", props.class)} {...rest} />;
}

function FieldDescription(props: ComponentProps<"p"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <p
      data-slot="field-description"
      class={cn(
        "text-left text-sm leading-normal font-normal text-muted-foreground last:mt-0 nth-last-2:-mt-1",
        props.class,
      )}
      {...rest}
    />
  );
}

function FieldError(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class", "children");
  return (
    <Show when={props.children}>
      {(content) => (
        <div
          role="alert"
          data-slot="field-error"
          class={cn("text-sm font-normal text-destructive", props.class)}
          {...rest}
        >
          {content()}
        </div>
      )}
    </Show>
  );
}

export { Field, FieldLabel, FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet };
