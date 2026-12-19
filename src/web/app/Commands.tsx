import { AsyncResult } from "effect/reactivity";
import { createDeferred, createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { MagnifyingGlassIcon, ShieldStarIcon } from "@/components/icons";
import { ListCardSkeleton, Placeholder, TextSkeleton } from "@/components/loading";
import { PageHeader, SectionTitle, WithSidebar } from "@/components/page";
import { Problem } from "@/components/Problem";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import type { CommandInfo, CommandSection } from "../rpc.ts";
import { Api } from "./api.ts";
import { useAtomValue } from "./atoms.ts";
import { useGuild } from "./guild.tsx";
import { MessageText } from "./MessageText.tsx";

// The commands page: what `!help` lists for the member, with every option
// explained as `!help <command>` does, and a search across all of it.

/** Descriptions mention no one; they only need the inline code rendered. */
const NO_NAMES = { users: {}, channels: {}, emojis: {} };

const FINE_POINTER = window.matchMedia("(pointer: fine)").matches;

export function CommandsPage() {
  const guild = useGuild();
  const commands = useAtomValue(() => Api.query("commands", { guildId: guild().id }));
  const [query, setQuery] = createSignal("");
  const state = createMemo(() =>
    AsyncResult.matchWithError(commands(), {
      onInitial: () => ({ failed: false, sections: undefined }),
      onError: () => ({ failed: true, sections: undefined }),
      onDefect: () => ({ failed: true, sections: undefined }),
      onSuccess: ({ value }) => ({ failed: false, sections: value }),
    }),
  );
  return (
    <Show
      when={!state().failed}
      fallback={
        <>
          <PageHeader title="Commands" />
          <Problem />
        </>
      }
    >
      <CommandBrowser sections={state().sections} query={query()} onQuery={setQuery} />
    </Show>
  );
}

/** The element a section's link jumps to. */
const sectionId = (title: string) => "commands-" + title.toLowerCase();

interface IndexedCommand {
  command: CommandInfo;
  /** Precomputed lowercase searchable text: name, descriptions, permission and options. */
  search: string;
}

interface IndexedSection {
  title: string;
  id: string;
  entries: readonly IndexedCommand[];
  commands: readonly CommandInfo[];
}

interface ShownSection {
  title: string;
  id: string;
  commands: readonly CommandInfo[];
}

/**
 * The page, with the search and a link to each section along the window's
 * left edge on wide screens, and only the search above the list on narrow
 * ones. Without sections, they're still loading.
 */
function CommandBrowser(props: {
  sections: readonly CommandSection[] | undefined;
  query: string;
  onQuery: (query: string) => void;
}) {
  const guild = useGuild();
  // Typing stays quick however long the list is.
  const deferred = createDeferred(() => props.query);

  const indexed = createMemo<readonly IndexedSection[]>(() =>
    (props.sections ?? []).map((section) => ({
      title: section.title,
      id: sectionId(section.title),
      commands: section.commands,
      entries: section.commands.map((command) => ({
        command,
        search: [
          command.name,
          command.description,
          command.details ?? "",
          command.permission ?? "",
          ...command.options.flatMap((o) => [o.name, o.description]),
        ]
          .join("\n")
          .toLowerCase(),
      })),
    })),
  );

  const shown = createMemo<readonly ShownSection[]>(() => {
    const terms = termsOf(deferred(), guild().prefix);
    const sections = indexed();
    if (terms.length === 0) {
      return sections.filter((section) => section.commands.length > 0);
    }
    const result: ShownSection[] = [];
    for (const section of sections) {
      const commands: CommandInfo[] = [];
      for (const entry of section.entries) {
        if (terms.every((term) => entry.search.includes(term))) {
          commands.push(entry.command);
        }
      }
      if (commands.length > 0) {
        result.push({ title: section.title, id: section.id, commands });
      }
    }
    return result;
  });

  const sidebar = (
    <>
      <InputGroup class="sm:max-w-md lg:max-w-none">
        <InputGroupAddon>
          <MagnifyingGlassIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={props.query}
          onInput={(e) => props.onQuery(e.currentTarget.value)}
          placeholder="Find a command"
          aria-label="Find a command"
          // A phone would open its keyboard over the list.
          autofocus={FINE_POINTER}
        />
      </InputGroup>
      <Show when={shown().length > 0}>
        <nav aria-label="Sections" class="hidden flex-col gap-0.5 lg:flex">
          <For each={shown()} keyed={(section) => section.title}>
            {(section) => (
              <a
                href={"#" + section().id}
                class="flex items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground no-underline hover:bg-muted hover:text-foreground"
              >
                {section().title}
                <span class="tabular-nums">{section().commands.length}</span>
              </a>
            )}
          </For>
        </nav>
      </Show>
    </>
  );

  return (
    <WithSidebar header={<PageHeader title="Commands" />} sidebar={sidebar}>
      <Switch
        fallback={
          <div class="flex flex-col gap-8">
            <For each={shown()} keyed={(section) => section.title}>
              {(section) => (
                <section id={section().id} class="flex scroll-mt-8 flex-col gap-3">
                  <SectionTitle>{section().title}</SectionTitle>
                  <Card class="gap-0 py-0">
                    <ul class="divide-y">
                      <For each={section().commands}>
                        {(command) => <CommandRow command={command} />}
                      </For>
                    </ul>
                  </Card>
                </section>
              )}
            </For>
          </div>
        }
      >
        <Match when={props.sections === undefined}>
          <Placeholder label="Loading the commands" class="flex flex-col gap-8">
            <For each={[4, 3]}>
              {(rows) => (
                <div class="flex flex-col gap-3">
                  <TextSkeleton class="h-7 w-36" />
                  <ListCardSkeleton title={false} rows={rows} />
                </div>
              )}
            </For>
          </Placeholder>
        </Match>
        <Match when={props.sections !== undefined && shown().length === 0}>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MagnifyingGlassIcon />
              </EmptyMedia>
              <EmptyTitle>No command matches</EmptyTitle>
              <EmptyDescription>
                Nothing matches <q>{deferred().trim()}</q>.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Match>
      </Switch>
    </WithSidebar>
  );
}

function CommandRow(props: { command: CommandInfo }) {
  const guild = useGuild();
  return (
    <li class="flex flex-col gap-3 px-3 py-3.5 sm:px-5 sm:py-4">
      <div class="flex flex-col gap-1">
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p class="font-mono text-sm wrap-anywhere">
            <span class="font-semibold">
              {guild().prefix}
              {props.command.name}
            </span>
            <Show when={props.command.usage}>
              {(usage) => <span class="text-muted-foreground"> {usage()}</span>}
            </Show>
          </p>
          <Show
            when={props.command.adminOnly}
            fallback={
              <Show when={props.command.permission}>
                {(permission) => (
                  <span
                    class="font-mono text-xs text-muted-foreground"
                    title="The permission it takes, which you have."
                  >
                    {permission()}
                  </span>
                )}
              </Show>
            }
          >
            <span
              class="flex items-center gap-1 text-xs text-muted-foreground"
              title="Only the server owner and members with Administrator may run it."
            >
              <ShieldStarIcon class="size-3.5" />
              Admins
            </span>
          </Show>
        </div>
        <MessageText text={props.command.description} names={NO_NAMES} />
        <Show when={props.command.details}>
          {(details) => (
            <div class="text-muted-foreground">
              <MessageText text={details()} names={NO_NAMES} />
            </div>
          )}
        </Show>
      </div>
      <Show when={props.command.options.length > 0}>
        <dl class="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[max-content_1fr]">
          <For each={props.command.options}>
            {(option) => (
              <div class="contents">
                <dt class="font-mono">{option.usage}</dt>
                <dd class="text-muted-foreground">
                  <MessageText text={option.description} names={NO_NAMES} />
                </dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
    </li>
  );
}

/** The words of the search, in lowercase, without the prefix someone typed out of habit. */
function termsOf(query: string, prefix: string): string[] {
  const trimmed = query.trim().toLowerCase();
  const bare = trimmed.startsWith(prefix.toLowerCase()) ? trimmed.slice(prefix.length) : trimmed;
  return bare.split(/\s+/).filter(Boolean);
}
