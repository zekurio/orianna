import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, omit, Repeat, Show } from "solid-js";
import { cn } from "cn";

import { CaretDownIcon, MagnifyingGlassIcon, SmileyIcon } from "@/components/icons";
import { Placeholder, TextSkeleton } from "@/components/loading";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "../App.tsx";
import type { UnicodeEmoji } from "../../rpc.ts";
import { emojiImage, findUnicodeEmoji, useUnicodeEmojis } from "../emojis.ts";

// Picks an emoji the way Fluxer shows them: the picture and its `:name:`.
// The server's own emoji come first, then Fluxer's categories. The value is
// what a message holds: the Unicode emoji, or `<:name:id>` for a custom one.

/** A custom emoji of the server. */
export interface ServerEmoji {
  /** As a message holds it, `<:name:id>` or `<a:name:id>`. */
  text: string;
  name: string;
  url: string;
}

/** One emoji in the picker, whichever kind. */
interface Choice {
  value: string;
  name: string;
  image: string;
}

export function EmojiPicker(
  props: {
    value: string;
    server: readonly ServerEmoji[];
    /** The picture of a custom emoji the server doesn't have anymore. */
    fallbackImage?: string | null;
    onChange: (value: string) => void;
    /** The picker closed, picked or not. */
    onClose?: () => void;
  } & Pick<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "id" | "aria-invalid" | "aria-describedby">,
) {
  const trigger = omit(props, "value", "server", "fallbackImage", "onChange", "onClose");
  const session = useSession();
  const categories = useUnicodeEmojis();
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [hovered, setHovered] = createSignal<Choice>();

  const unicode = (emoji: UnicodeEmoji): Choice => ({
    value: emoji.unicode,
    name: emoji.name,
    image: emojiImage(session().emojiImages, emoji.unicode),
  });
  const custom = createMemo(
    () => props.server.map((emoji): Choice => ({ value: emoji.text, name: emoji.name, image: emoji.url })),
  );

  // The current emoji, as the trigger shows it.
  const current = createMemo((): Choice | undefined => {
    if (!props.value) return undefined;
    const own = custom().find((emoji) => emoji.value === props.value);
    if (own) return own;
    const gone = /^<a?:(\w+):\d+>$/.exec(props.value);
    if (gone) return { value: props.value, name: gone[1]!, image: props.fallbackImage ?? "" };
    const found = categories() && findUnicodeEmoji(categories()!, props.value);
    return { value: props.value, name: found?.name ?? "", image: emojiImage(session().emojiImages, props.value) };
  });

  const sections = createMemo(() => {
    const term = query().trim().toLowerCase().replace(/^:|:$/g, "");
    const all = [
      ...(custom().length > 0 ? [{ label: "This server", choices: custom() }] : []),
      ...(categories() ?? []).map(({ label, emojis }) => ({ label, choices: emojis.map(unicode) })),
    ];
    if (!term) return all;
    const matches = (choice: Choice, terms: readonly string[]) =>
      choice.name.toLowerCase().includes(term) || terms.some((t) => t.includes(term));
    const found = [
      ...custom().filter((choice) => matches(choice, [])),
      ...(categories() ?? []).flatMap(({ emojis }) =>
        emojis.filter((emoji) => matches(unicode(emoji), emoji.terms)).map(unicode),
      ),
    ];
    return [{ label: "Results", choices: found }];
  });

  const close = () => {
    setOpen(false);
    setQuery("");
    setHovered(undefined);
    props.onClose?.();
  };
  const pick = (choice: Choice) => {
    props.onChange(choice.value);
    close();
  };
  const first = () => sections()[0]?.choices[0];
  const preview = () => hovered() ?? current();

  return (
    <Popover open={open()} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      {/* Shrinks, unlike other buttons, to leave room for one next to it, like a remove button. */}
      <PopoverTrigger
        {...trigger}
        class={cn(
          buttonVariants({ variant: "outline" }),
          "h-9 w-full min-w-0 shrink justify-start gap-2 px-3 font-normal",
        )}
      >
        <Show
          when={current()}
          fallback={
            <>
              <SmileyIcon class="text-muted-foreground" />
              <span class="text-muted-foreground">Pick an emoji</span>
            </>
          }
        >
          {(choice) => (
            <>
              <EmojiImage choice={choice()} />
              <span class="truncate">{choice().name ? `:${choice().name}:` : choice().value}</span>
            </>
          )}
        </Show>
        <CaretDownIcon class="ml-auto text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Pick an emoji"
        class="w-[min(22rem,calc(100vw-2rem))] gap-0 p-0"
      >
        <div class="relative border-b p-2">
          <MagnifyingGlassIcon class="pointer-events-none absolute top-1/2 left-4.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            autofocus
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && query() && first()) {
                event.preventDefault();
                pick(first()!);
              }
            }}
            placeholder="Find an emoji"
            aria-label="Find an emoji"
            class="pl-8"
          />
        </div>
        <div class="h-72 overflow-y-auto px-2 pb-2" onMouseLeave={() => setHovered(undefined)}>
          <Show when={!categories()}>
            <Placeholder label="Loading emoji" class="flex flex-col gap-2 pt-2">
              <TextSkeleton class="h-3 w-20" />
              <div class="grid grid-cols-8 gap-1.5">
                <Repeat count={32}>{() => <Skeleton class="aspect-square rounded-md" />}</Repeat>
              </div>
            </Placeholder>
          </Show>
          <For each={sections()}>
            {(section) => (
              <section aria-label={section.label}>
                <h3 class="sticky top-0 z-10 bg-popover pt-2 pb-1 font-sans text-xs font-medium text-muted-foreground">
                  {section.label}
                </h3>
                <div class="grid grid-cols-8 gap-0.5">
                  <For each={section.choices}>
                    {(choice) => (
                      <button
                        type="button"
                        title={`:${choice.name}:`}
                        aria-label={`:${choice.name}:`}
                        aria-pressed={choice.value === props.value ? "true" : "false"}
                        onClick={() => pick(choice)}
                        onMouseEnter={() => setHovered(choice)}
                        onFocus={() => setHovered(choice)}
                        class={cn(
                          "grid aspect-square place-items-center rounded-md hover:bg-accent focus-visible:bg-accent",
                          choice.value === props.value && "bg-primary/15",
                        )}
                      >
                        <EmojiImage choice={choice} size="size-6" lazy />
                      </button>
                    )}
                  </For>
                </div>
              </section>
            )}
          </For>
          <Show when={query() && (sections()[0]?.choices.length ?? 0) === 0}>
            <p class="p-2 text-sm text-muted-foreground">No emoji called that.</p>
          </Show>
        </div>
        <div class="flex h-12 items-center gap-2.5 border-t px-3 text-sm">
          <Show when={preview()} fallback={<span class="text-muted-foreground">Pick one, or search by name.</span>}>
            {(choice) => (
              <>
                <EmojiImage choice={choice()} size="size-7" />
                <span class="truncate">{choice().name ? `:${choice().name}:` : choice().value}</span>
              </>
            )}
          </Show>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * An emoji's picture. Twemoji keeps U+FE0F in the file name of nearly every
 * sequence joined with U+200D, but not all, so a missing one is tried without
 * it; then the character stands in.
 */
function EmojiImage(props: { choice: Choice; size?: string; lazy?: boolean }) {
  // The picture that failed, and how many have for this emoji. It's keyed by
  // the picture so another emoji starts over at its first source.
  const [failed, setFailed] = createSignal<{ image: string; attempt: number }>({ image: "", attempt: 0 });
  const attempt = () => (failed().image === props.choice.image ? failed().attempt : 0);
  const sources = createMemo(() => {
    const image = props.choice.image;
    return [image, image.replace(/-fe0f(?=[-.])/g, "")].filter((source, i, all) => source && all.indexOf(source) === i);
  });
  const source = () => sources()[attempt()];

  return (
    <Show
      when={source()}
      fallback={
        <span class={cn(props.size ?? "size-5", "grid shrink-0 place-items-center leading-none")}>
          {props.choice.value}
        </span>
      }
    >
      {(src) => (
        <img
          src={src()}
          alt={`:${props.choice.name}:`}
          loading={props.lazy ? "lazy" : undefined}
          draggable={false}
          onError={() => setFailed({ image: props.choice.image, attempt: attempt() + 1 })}
          class={cn(props.size ?? "size-5", "shrink-0 object-contain")}
        />
      )}
    </Show>
  );
}
