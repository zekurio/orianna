import type { ComponentProps, JSX } from "@solidjs/web";
import {
  AlertDialog as AlertDialogPrimitive,
  AlertDialogBackdrop as AlertDialogBackdropPrimitive,
  AlertDialogClose as AlertDialogClosePrimitive,
  AlertDialogContent as AlertDialogContentPrimitive,
  AlertDialogDescription as AlertDialogDescriptionPrimitive,
  AlertDialogTitle as AlertDialogTitlePrimitive,
} from "@ui-sdk/solid/alert-dialog";
import { type VariantProps } from "class-variance-authority";
import { omit } from "solid-js";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";

// A question that waits for an answer. Both buttons close it; the one that
// agrees passes `value="confirm"`.

function AlertDialog(props: ComponentProps<typeof AlertDialogPrimitive>) {
  return <AlertDialogPrimitive {...props} />;
}

type AlertDialogOverlayProps = Omit<ComponentProps<typeof AlertDialogBackdropPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function AlertDialogOverlay(props: AlertDialogOverlayProps) {
  const rest = omit(props, "class");
  return (
    <AlertDialogBackdropPrimitive
      data-slot="alert-dialog-overlay"
      class={cn(
        "fixed inset-0 z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        props.class,
      )}
      {...rest}
    />
  );
}

type AlertDialogContentProps = Omit<ComponentProps<typeof AlertDialogContentPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function AlertDialogContent(props: AlertDialogContentProps) {
  const rest = omit(props, "class", "children");
  return (
    <>
      <AlertDialogOverlay />
      <AlertDialogContentPrimitive
        data-slot="alert-dialog-content"
        class={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-xs -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          props.class,
        )}
        {...rest}
      >
        {props.children}
      </AlertDialogContentPrimitive>
    </>
  );
}

function AlertDialogHeader(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="alert-dialog-header"
      class={cn(
        "grid grid-rows-[auto_1fr] place-items-center gap-1.5 text-center sm:place-items-start sm:text-left",
        props.class,
      )}
      {...rest}
    />
  );
}

function AlertDialogFooter(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="alert-dialog-footer"
      class={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        props.class,
      )}
      {...rest}
    />
  );
}

type AlertDialogTitleProps = Omit<ComponentProps<typeof AlertDialogTitlePrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function AlertDialogTitle(props: AlertDialogTitleProps) {
  const rest = omit(props, "class");
  return (
    <AlertDialogTitlePrimitive
      data-slot="alert-dialog-title"
      class={cn("font-heading text-base font-medium", props.class)}
      {...rest}
    />
  );
}

type AlertDialogDescriptionProps = Omit<
  ComponentProps<typeof AlertDialogDescriptionPrimitive>,
  "class" | "children"
> & {
  class?: string;
  children?: JSX.Element;
};

function AlertDialogDescription(props: AlertDialogDescriptionProps) {
  const rest = omit(props, "class");
  return (
    <AlertDialogDescriptionPrimitive
      data-slot="alert-dialog-description"
      class={cn("text-sm text-balance text-muted-foreground md:text-pretty", props.class)}
      {...rest}
    />
  );
}

type AlertDialogActionProps = Omit<ComponentProps<typeof AlertDialogClosePrimitive>, "class" | "children"> &
  VariantProps<typeof buttonVariants> & {
    class?: string;
    children?: JSX.Element;
  };

function AlertDialogAction(props: AlertDialogActionProps) {
  const rest = omit(props, "class", "variant", "size");
  return (
    <AlertDialogClosePrimitive
      data-slot="alert-dialog-action"
      class={cn(buttonVariants({ variant: props.variant, size: props.size }), props.class)}
      {...rest}
    />
  );
}

type AlertDialogCancelProps = Omit<ComponentProps<typeof AlertDialogClosePrimitive>, "class" | "children"> &
  VariantProps<typeof buttonVariants> & {
    class?: string;
    children?: JSX.Element;
  };

function AlertDialogCancel(props: AlertDialogCancelProps) {
  const rest = omit(props, "class", "variant", "size");
  return (
    <AlertDialogClosePrimitive
      data-slot="alert-dialog-cancel"
      class={cn(buttonVariants({ variant: props.variant ?? "outline", size: props.size }), props.class)}
      {...rest}
    />
  );
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
};
