import type { ComponentProps, JSX } from "@solidjs/web";
import {
  Dialog as DialogPrimitive,
  DialogBackdrop as DialogBackdropPrimitive,
  DialogClose as DialogClosePrimitive,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  DialogTitle as DialogTitlePrimitive,
  DialogTrigger as DialogTriggerPrimitive,
} from "@ui-sdk/solid/dialog";
import { omit, Show } from "solid-js";
import { cn } from "cn";

import { XIcon } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";

// A task over the page. The dialog renders where it's written and the browser
// lifts it above the page, so there's no portal to place.

function Dialog(props: ComponentProps<typeof DialogPrimitive>) {
  return <DialogPrimitive {...props} />;
}

type DialogTriggerProps = Omit<ComponentProps<typeof DialogTriggerPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function DialogTrigger(props: DialogTriggerProps) {
  const rest = omit(props, "class");
  return <DialogTriggerPrimitive data-slot="dialog-trigger" class={props.class} {...rest} />;
}

/** Kept for the old API: the dialog brings its own layer, so its children render as they are. */
function DialogPortal(props: { children?: JSX.Element }) {
  return <>{props.children}</>;
}

type DialogCloseProps = Omit<ComponentProps<typeof DialogClosePrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function DialogClose(props: DialogCloseProps) {
  const rest = omit(props, "class");
  return <DialogClosePrimitive data-slot="dialog-close" class={props.class} {...rest} />;
}

type DialogOverlayProps = Omit<ComponentProps<typeof DialogBackdropPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function DialogOverlay(props: DialogOverlayProps) {
  const rest = omit(props, "class");
  return (
    <DialogBackdropPrimitive
      data-slot="dialog-overlay"
      class={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        props.class,
      )}
      {...rest}
    />
  );
}

type DialogContentProps = Omit<ComponentProps<typeof DialogContentPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
  showCloseButton?: boolean;
};

function DialogContent(props: DialogContentProps) {
  const rest = omit(props, "class", "children", "showCloseButton");
  return (
    <>
      <DialogOverlay />
      <DialogContentPrimitive
        data-slot="dialog-content"
        class={cn(
          "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto overscroll-contain rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          // On phones, a sheet that rises from the bottom, within reach of a thumb.
          "max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[90dvh] max-sm:max-w-none max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:duration-200 max-sm:data-open:zoom-in-100 max-sm:data-open:slide-in-from-bottom max-sm:data-closed:zoom-out-100 max-sm:data-closed:slide-out-to-bottom",
          props.class,
        )}
        {...rest}
      >
        {props.children}
        <Show when={props.showCloseButton ?? true}>
          <DialogClosePrimitive
            data-slot="dialog-close"
            class={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "absolute top-2 right-2")}
          >
            <XIcon />
            <span class="sr-only">Close</span>
          </DialogClosePrimitive>
        </Show>
      </DialogContentPrimitive>
    </>
  );
}

function DialogHeader(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return <div data-slot="dialog-header" class={cn("flex flex-col gap-2", props.class)} {...rest} />;
}

type DialogFooterProps = ComponentProps<"div"> & {
  class?: string;
  showCloseButton?: boolean;
};

function DialogFooter(props: DialogFooterProps) {
  const rest = omit(props, "class", "children", "showCloseButton");
  return (
    <div
      data-slot="dialog-footer"
      class={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        props.class,
      )}
      {...rest}
    >
      {props.children}
      <Show when={props.showCloseButton}>
        <DialogClosePrimitive class={buttonVariants({ variant: "outline" })}>Close</DialogClosePrimitive>
      </Show>
    </div>
  );
}

type DialogTitleProps = Omit<ComponentProps<typeof DialogTitlePrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function DialogTitle(props: DialogTitleProps) {
  const rest = omit(props, "class");
  return (
    <DialogTitlePrimitive
      data-slot="dialog-title"
      class={cn("font-heading text-base leading-none font-medium", props.class)}
      {...rest}
    />
  );
}

type DialogDescriptionProps = Omit<ComponentProps<typeof DialogDescriptionPrimitive>, "class" | "children"> & {
  class?: string;
  children?: JSX.Element;
};

function DialogDescription(props: DialogDescriptionProps) {
  const rest = omit(props, "class");
  return (
    <DialogDescriptionPrimitive
      data-slot="dialog-description"
      class={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        props.class,
      )}
      {...rest}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
