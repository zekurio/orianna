import type { JSX } from "@solidjs/web";
import { createDeferred, createMemo, createSignal, For, omit, Repeat, Show } from "solid-js";
import { cn } from "cn";

import { CaretDownIcon, MagnifyingGlassIcon, SmileyIcon } from "@/components/icons";
import { Placeholder, TextSkeleton } from "@/components/loading";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import type { EmojiCategory } from "../../rpc.ts";
import { useSession } from "../App.tsx";
import { emojiImage, useUnicodeEmojis } from "../emojis.ts";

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
  /** Twemoji fallback without `-fe0f`, or `""` when identical or absent. */
  fallbackSrc: string;
}

interface Section {
  label: string;
  choices: readonly Choice[];
}

interface SearchableChoice {
  choice: Choice;
  /** Precomputed lowercase `name\0terms...` for allocation-free search. */
  search: string;
}

interface IndexedUnicode {
  base: string;
  sections: readonly Section[];
  flat: readonly SearchableChoice[];
  byBare: ReadonlyMap<string, Choice>;
}

interface VirtualHeader {
  key: string;
  label: string;
  top: number;
}

interface VirtualCell {
  choice: Choice;
  top: number;
  col: number;
}

interface VirtualLayout {
  headers: readonly VirtualHeader[];
  cells: readonly VirtualCell[];
  rowTops: readonly number[];
  rowCellStarts: readonly number[];
  totalHeight: number;
}

const COLUMNS = 8;
/** Matches `h-7` (`pt-2 pb-1 text-xs/4`). */
const HEADER_HEIGHT = 28;
/** 40px emoji button + 2px vertical gap. */
const ROW_HEIGHT = 42;
/** Matches `h-72` scroll viewport height. */
const VIEWPORT_HEIGHT = 288;
const OVERSCAN_ROWS = 3;

function makeChoice(value: string, name: string, image: string): Choice {
  const stripped = image ? image.replace(/-fe0f(?=[-.])/g, "") : "";
  return { value, name, image, fallbackSrc: stripped !== image ? stripped : "" };
}

/** Shared per-catalog index so multiple pickers on a page (like RoleMenus) build it once. */
const unicodeIndexCache = new WeakMap<readonly EmojiCategory[], IndexedUnicode>();

function indexUnicode(categories: readonly EmojiCategory[], base: string): IndexedUnicode {
  const cached = unicodeIndexCache.get(categories);
  if (cached && cached.base === base) return cached;

  const sections: Section[] = [];
  const flat: SearchableChoice[] = [];
  const byBare = new Map<string, Choice>();

  for (const category of categories) {
    const choices: Choice[] = new Array(category.emojis.length);
    for (let i = 0; i < category.emojis.length; i++) {
      const emoji = category.emojis[i]!;
      const choice = makeChoice(emoji.unicode, emoji.name, emojiImage(base, emoji.unicode));
      choices[i] = choice;
      const bare = emoji.unicode.replaceAll("\uFE0F", "");
      if (!byBare.has(bare)) byBare.set(bare, choice);
      let search = emoji.name.toLowerCase();
      if (emoji.terms.length > 0) {
        search += "\0" + emoji.terms.join("\0").toLowerCase();
      }
      flat.push({ choice, search });
    }
    sections.push({ label: category.label, choices });
  }

  const indexed: IndexedUnicode = { base, sections, flat, byBare };
  unicodeIndexCache.set(categories, indexed);
  return indexed;
}

/** Precomputes absolute y/column positions for category headers and 8-column rows. */
function buildLayout(sections: readonly Section[]): VirtualLayout {
  const headers: VirtualHeader[] = [];
  const cells: VirtualCell[] = [];
  const rowTops: number[] = [];
  const rowCellStarts: number[] = [];
  let y = 0;

  for (const section of sections) {
    headers.push({ key: section.label, label: section.label, top: y });
    y += HEADER_HEIGHT;

    const list = section.choices;
    for (let i = 0; i < list.length; i += COLUMNS) {
      rowTops.push(y);
      rowCellStarts.push(cells.length);
      const end = Math.min(i + COLUMNS, list.length);
      for (let j = i; j < end; j++) {
        cells.push({ choice: list[j]!, top: y, col: j - i });
      }
      y += ROW_HEIGHT;
    }
  }
  rowCellStarts.push(cells.length);
  return { headers, cells, rowTops, rowCellStarts, totalHeight: y };
}

/**
 * Twemoji keeps U+FE0F in the file name of nearly every sequence joined with
 * U+200D, but not all, so a missing one is tried without it; then the
 * character stands in. Mutates the image imperatively so grid cells carry no
 * per-emoji signals or memos.
 */
function handleEmojiError(event: Event & { currentTarget: HTMLImageElement }, choice: Choice, size: string) {
  const img = event.currentTarget;
  if (choice.fallbackSrc && img.dataset.fallback !== "1") {
    img.dataset.fallback = "1";
    img.src = choice.fallbackSrc;
    return;
  }
  const span = document.createElement("span");
  span.className = `${size} grid shrink-0 place-items-center leading-none`;
  span.textContent = choice.value;
  img.replaceWith(span);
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

  const unicodeIndex = createMemo(() => {
    const list = categories();
    return list ? indexUnicode(list, session().emojiImages) : undefined;
  });

  const customIndexed = createMemo(() => {
    const choices: Choice[] = new Array(props.server.length);
    const searchable: SearchableChoice[] = new Array(props.server.length);
    const byValue = new Map<string, Choice>();
    for (let i = 0; i < props.server.length; i++) {
      const emoji = props.server[i]!;
      const choice = makeChoice(emoji.text, emoji.name, emoji.url);
      choices[i] = choice;
      searchable[i] = { choice, search: emoji.name.toLowerCase() };
      byValue.set(emoji.text, choice);
    }
    return { choices, searchable, byValue };
  });

  // The current emoji, as the trigger shows it.
  const current = createMemo((): Choice | undefined => {
    if (!props.value) return undefined;
    const own = customIndexed().byValue.get(props.value);
    if (own) return own;
    const gone = /^<a?:(\w+):\d+>$/.exec(props.value);
    if (gone) return makeChoice(props.value, gone[1]!, props.fallbackImage ?? "");
    const found = unicodeIndex()?.byBare.get(props.value.replaceAll("\uFE0F", ""));
    if (found) return found.value === props.value ? found : { ...found, value: props.value };
    return makeChoice(props.value, "", emojiImage(session().emojiImages, props.value));
  });

  const close = () => {
    setOpen(false);
    props.onClose?.();
  };
  const pick = (choice: Choice) => {
    props.onChange(choice.value);
    close();
  };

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
        <EmojiPickerPanel
          value={props.value}
          current={current()}
          custom={customIndexed()}
          unicode={unicodeIndex()}
          onPick={pick}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Mounted only while the popover is open, so closed pickers carry no search or grid state. */
function EmojiPickerPanel(props: {
  value: string;
  current: Choice | undefined;
  custom: { choices: readonly Choice[]; searchable: readonly SearchableChoice[] };
  unicode: IndexedUnicode | undefined;
  onPick: (choice: Choice) => void;
}) {
  const [query, setQuery] = createSignal("");
  const deferredQuery = createDeferred(() => query());
  const [hovered, setHovered] = createSignal<Choice>();
  const [scrollTop, setScrollTop] = createSignal(0);
  let scroller: HTMLDivElement | undefined;

  const term = createMemo(() => deferredQuery().trim().toLowerCase().replace(/^:|:$/g, ""));

  const defaultLayout = createMemo(() => {
    const customList = props.custom.choices;
    const unicodeSections = props.unicode?.sections ?? [];
    const sections =
      customList.length > 0 ? [{ label: "This server", choices: customList }, ...unicodeSections] : unicodeSections;
    return buildLayout(sections);
  });

  const searchResult = createMemo(() => {
    const needle = term();
    if (!needle) return undefined;
    const found: Choice[] = [];
    for (const entry of props.custom.searchable) {
      if (entry.search.includes(needle)) found.push(entry.choice);
    }
    const unicodeFlat = props.unicode?.flat;
    if (unicodeFlat) {
      for (const entry of unicodeFlat) {
        if (entry.search.includes(needle)) found.push(entry.choice);
      }
    }
    return { found, layout: buildLayout([{ label: "Results", choices: found }]) };
  });

  const layout = () => searchResult()?.layout ?? defaultLayout();

  const visible = createMemo(() => {
    const currentLayout = layout();
    const { headers, cells, rowTops, rowCellStarts, totalHeight } = currentLayout;
    const scroll = Math.min(scrollTop(), Math.max(0, totalHeight - VIEWPORT_HEIGHT));
    const topEdge = Math.max(0, scroll - OVERSCAN_ROWS * ROW_HEIGHT);
    const bottomEdge = scroll + VIEWPORT_HEIGHT + OVERSCAN_ROWS * ROW_HEIGHT;

    let lo = 0;
    let hi = rowTops.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (rowTops[mid]! + ROW_HEIGHT <= topEdge) lo = mid + 1;
      else hi = mid;
    }
    const startRow = lo;
    let endRow = startRow;
    while (endRow < rowTops.length && rowTops[endRow]! < bottomEdge) endRow++;

    const visibleHeaders: VirtualHeader[] = [];
    for (const h of headers) {
      if (h.top + HEADER_HEIGHT > topEdge && h.top < bottomEdge) visibleHeaders.push(h);
    }

    let stickyLabel: string | null = null;
    if (scroll > 0) {
      for (let i = headers.length - 1; i >= 0; i--) {
        const h = headers[i]!;
        if (h.top < scroll) {
          stickyLabel = h.label;
          break;
        }
      }
    }

    return {
      headers: visibleHeaders,
      cells: cells.slice(rowCellStarts[startRow]!, rowCellStarts[endRow]!),
      stickyLabel,
      totalHeight,
    };
  });

  const first = () => {
    const result = searchResult();
    return result ? result.found[0] : defaultLayout().cells[0]?.choice;
  };
  const preview = () => hovered() ?? props.current;

  return (
    <>
      <div class="relative border-b p-2">
        <MagnifyingGlassIcon class="pointer-events-none absolute top-1/2 left-4.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autofocus
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            setScrollTop(0);
            if (scroller) scroller.scrollTop = 0;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && query() && first()) {
              event.preventDefault();
              props.onPick(first()!);
            }
          }}
          placeholder="Find an emoji"
          aria-label="Find an emoji"
          class="pl-8"
        />
      </div>
      <div
        ref={scroller}
        class="h-72 overflow-y-auto px-2 pb-2"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onMouseLeave={() => setHovered(undefined)}
      >
        <Show when={!props.unicode}>
          <Placeholder label="Loading emoji" class="flex flex-col gap-2 pt-2">
            <TextSkeleton class="h-3 w-20" />
            <div class="grid grid-cols-8 gap-1.5">
              <Repeat count={32}>{() => <Skeleton class="aspect-square rounded-md" />}</Repeat>
            </div>
          </Placeholder>
        </Show>
        <Show when={visible().stickyLabel}>
          {(label) => (
            <div
              aria-hidden="true"
              class="pointer-events-none sticky top-0 z-10 -mb-7 flex h-7 items-end bg-popover pb-1 font-sans text-xs font-medium text-muted-foreground"
            >
              {label()}
            </div>
          )}
        </Show>
        <Show when={visible().totalHeight > 0}>
          <div class="relative" style={{ height: `${visible().totalHeight}px` }}>
            <For each={visible().headers} keyed={(header) => header.key}>
              {(header) => (
                <h3
                  class="absolute inset-x-0 top-0 flex h-7 items-end font-sans text-xs font-medium text-muted-foreground pb-1"
                  style={{ transform: `translateY(${header().top}px)` }}
                >
                  {header().label}
                </h3>
              )}
            </For>
            <For each={visible().cells} keyed={(cell) => cell.choice.value}>
              {(cell) => (
                <button
                  type="button"
                  title={`:${cell().choice.name}:`}
                  aria-label={`:${cell().choice.name}:`}
                  aria-pressed={cell().choice.value === props.value ? "true" : "false"}
                  onClick={() => props.onPick(cell().choice)}
                  onMouseEnter={() => setHovered(cell().choice)}
                  onFocus={() => setHovered(cell().choice)}
                  class={[
                    "absolute top-0 grid place-items-center rounded-md hover:bg-accent focus-visible:bg-accent",
                    { "bg-primary/15": cell().choice.value === props.value },
                  ]}
                  style={{
                    left: `calc(${cell().col * 12.5}% + 1px)`,
                    width: "calc(12.5% - 2px)",
                    height: `${ROW_HEIGHT - 2}px`,
                    transform: `translateY(${cell().top + 1}px)`,
                  }}
                >
                  <img
                    src={cell().choice.image}
                    alt={`:${cell().choice.name}:`}
                    loading="lazy"
                    draggable={false}
                    onError={(event) => handleEmojiError(event, cell().choice, "size-6")}
                    class="size-6 shrink-0 object-contain"
                  />
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show when={term() && (searchResult()?.found.length ?? 0) === 0}>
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
    </>
  );
}

/**
 * Trigger and preview emoji picture. Keyed by `choice` inside a `contents`
 * wrapper so an imperative `replaceWith` fallback never detaches the node
 * `<Show>` tracks.
 */
function EmojiImage(props: { choice: Choice; size?: string }) {
  return (
    <Show when={props.choice} keyed>
      {(choice) => (
        <span class="contents">
          {choice.image ? (
            <img
              src={choice.image}
              alt={`:${choice.name}:`}
              draggable={false}
              onError={(event) => handleEmojiError(event, choice, props.size ?? "size-5")}
              class={cn(props.size ?? "size-5", "shrink-0 object-contain")}
            />
          ) : (
            <span class={cn(props.size ?? "size-5", "grid shrink-0 place-items-center leading-none")}>
              {choice.value}
            </span>
          )}
        </span>
      )}
    </Show>
  );
}
