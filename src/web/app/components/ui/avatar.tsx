import type { ComponentProps } from "@solidjs/web";
import { type Accessor, createContext, createEffect, createSignal, omit, Show, useContext } from "solid-js";
import { cn } from "cn";

type AvatarStatus = "idle" | "loading" | "loaded" | "error";

const AvatarContext = createContext<{
  status: Accessor<AvatarStatus>;
  setStatus: (status: AvatarStatus) => void;
}>();

const HIDDEN_IMAGE_STYLE = "position:absolute;width:1px;height:1px;opacity:0;pointer-events:none";

/** A box for an image and the fallback that shows until it loads. */
function Avatar(props: ComponentProps<"span"> & { class?: string }) {
  const rest = omit(props, "class");
  const [status, setStatus] = createSignal<AvatarStatus>("idle", { ownedWrite: true });
  return (
    <AvatarContext value={{ status, setStatus }}>
      <span
        data-slot="avatar"
        data-loading-status={status()}
        class={cn(
          "relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-lighten",
          props.class,
        )}
        {...rest}
      />
    </AvatarContext>
  );
}

function AvatarImage(props: ComponentProps<"img"> & { class?: string }) {
  const avatar = useContext(AvatarContext);
  const rest = omit(props, "class", "style");
  let img: HTMLImageElement | undefined;

  createEffect(
    () => props.src,
    (src) => {
      if (!src) {
        avatar.setStatus("idle");
        return;
      }
      if (!img || !img.complete) {
        avatar.setStatus("loading");
      } else {
        avatar.setStatus(img.naturalWidth > 0 ? "loaded" : "error");
      }
      return () => avatar.setStatus("idle");
    },
  );

  return (
    <img
      {...rest}
      ref={(el) => {
        img = el;
      }}
      data-slot="avatar-image"
      data-loading-status={avatar.status()}
      aria-hidden={avatar.status() === "loaded" ? undefined : "true"}
      style={avatar.status() === "loaded" ? props.style : HIDDEN_IMAGE_STYLE}
      class={cn("aspect-square size-full rounded-full object-cover", props.class)}
      onLoad={() => avatar.setStatus("loaded")}
      onError={() => avatar.setStatus("error")}
    />
  );
}

function AvatarFallback(props: ComponentProps<"span"> & { class?: string }) {
  const avatar = useContext(AvatarContext);
  const rest = omit(props, "class");
  return (
    <Show when={avatar.status() !== "loaded"}>
      <span
        data-slot="avatar-fallback"
        data-loading-status={avatar.status()}
        class={cn(
          "flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground",
          props.class,
        )}
        {...rest}
      />
    </Show>
  );
}

export { Avatar, AvatarImage, AvatarFallback };
