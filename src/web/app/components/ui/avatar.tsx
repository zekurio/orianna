import type { ComponentProps } from "@solidjs/web";
import {
  Avatar as AvatarPrimitive,
  AvatarFallback as AvatarPrimitiveFallback,
  AvatarImage as AvatarPrimitiveImage,
} from "@ui-sdk/solid/avatar";
import { omit } from "solid-js";
import { cn } from "cn";

/** A box for an image and the fallback that shows until it loads. */
type AvatarProps = ComponentProps<typeof AvatarPrimitive> & {
  class?: string;
};

function Avatar(props: AvatarProps) {
  const rest = omit(props, "class");
  return (
    <AvatarPrimitive
      data-slot="avatar"
      class={cn(
        "relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-lighten",
        props.class,
      )}
      {...rest}
    />
  );
}

function AvatarImage(props: ComponentProps<typeof AvatarPrimitiveImage> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <AvatarPrimitiveImage
      data-slot="avatar-image"
      class={cn("aspect-square size-full rounded-full object-cover", props.class)}
      {...rest}
    />
  );
}

function AvatarFallback(props: ComponentProps<typeof AvatarPrimitiveFallback> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <AvatarPrimitiveFallback
      data-slot="avatar-fallback"
      class={cn("flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground", props.class)}
      {...rest}
    />
  );
}

export { Avatar, AvatarImage, AvatarFallback };
