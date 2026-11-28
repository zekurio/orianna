import type { ComponentProps } from "@solidjs/web";
import { Avatar as AvatarPrimitive, AvatarFallback as AvatarPrimitiveFallback, AvatarImage as AvatarPrimitiveImage } from "@ui-sdk/solid/avatar";
import { omit } from "solid-js";
import { cn } from "cn";

/** A box for an image and the fallback that shows until it loads. */
type AvatarProps = ComponentProps<typeof AvatarPrimitive> & {
  class?: string;
  size?: "default" | "sm" | "lg";
};

function Avatar(props: AvatarProps) {
  const rest = omit(props, "class", "size");
  return (
    <AvatarPrimitive
      data-slot="avatar"
      data-size={props.size ?? "default"}
      class={cn(
        "group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-6 dark:after:mix-blend-lighten",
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
      class={cn(
        "flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs",
        props.class,
      )}
      {...rest}
    />
  );
}

function AvatarBadge(props: ComponentProps<"span"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <span
      data-slot="avatar-badge"
      class={cn(
        "absolute right-0 bottom-0 z-10 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground bg-blend-color ring-2 ring-background select-none",
        "group-data-[size=sm]/avatar:size-2 group-data-[size=sm]/avatar:[&>svg]:hidden",
        "group-data-[size=default]/avatar:size-2.5 group-data-[size=default]/avatar:[&>svg]:size-2",
        "group-data-[size=lg]/avatar:size-3 group-data-[size=lg]/avatar:[&>svg]:size-2",
        props.class,
      )}
      {...rest}
    />
  );
}

function AvatarGroup(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="avatar-group"
      class={cn(
        "group/avatar-group flex -space-x-2 *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-background",
        props.class,
      )}
      {...rest}
    />
  );
}

function AvatarGroupCount(props: ComponentProps<"div"> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <div
      data-slot="avatar-group-count"
      class={cn(
        "relative flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm text-muted-foreground ring-2 ring-background group-has-data-[size=lg]/avatar-group:size-10 group-has-data-[size=sm]/avatar-group:size-6 [&>svg]:size-4 group-has-data-[size=lg]/avatar-group:[&>svg]:size-5 group-has-data-[size=sm]/avatar-group:[&>svg]:size-3",
        props.class,
      )}
      {...rest}
    />
  );
}

export {
  Avatar,
  AvatarImage,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarBadge,
};
