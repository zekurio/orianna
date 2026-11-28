import type { JSX } from "@solidjs/web";
import { type Accessor, createMemo, createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import type { AdminSetup } from "../../rpc.ts";
import {
  CheckSquareIcon,
  ClockCounterClockwiseIcon,
  GearSixIcon,
  type Icon,
  KeyIcon,
  ListChecksIcon,
} from "@/components/icons";
import { Placeholder, SettingsGroupSkeleton } from "@/components/loading";
import { PageHeader, WithSidebar } from "@/components/page";
import { Problem } from "@/components/Problem";
import { Loaded } from "@/components/result";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAtomValue } from "../atoms.ts";
import { guildPath, useGuild } from "../guild.tsx";
import { navigate } from "../router.tsx";
import { GeneralSection } from "./General.tsx";
import { HistorySection } from "./History.tsx";
import { type Tab, pathOf } from "./paths.ts";
import { PermissionsSection } from "./Permissions.tsx";
import { ProposalsSection } from "./Proposals.tsx";
import { RoleMenusSection } from "./RoleMenus.tsx";
import { type SectionProps, type Settings, setupQuery } from "./shared.tsx";

// The Admin tab: the settings of the whole server, for the guild owner and
// members with Administrator, the same ones `!settings` exports and imports.
// Karma's are on its own page.

const TABS: { tab: Tab; label: string; icon: Icon }[] = [
  { tab: "general", label: "General", icon: GearSixIcon },
  { tab: "permissions", label: "Permissions", icon: KeyIcon },
  { tab: "proposals", label: "Proposals & polls", icon: CheckSquareIcon },
  { tab: "role-menus", label: "Role menus", icon: ListChecksIcon },
  { tab: "history", label: "History", icon: ClockCounterClockwiseIcon },
];

export function AdminPage(props: { tab: Tab }) {
  const guild = useGuild();
  const wide = useWide();
  const open = (next: string) => navigate(guildPath(guild().id, pathOf(next as Tab)));
  return (
    <Show
      when={guild().admin}
      fallback={<PageHeader title="Admin" lead="Only the server owner and administrators can see this." />}
    >
      {/* The tabs run down the window's left edge on wide screens, like the
          commands page's section links. Narrower ones have no room for them
          all, and pick one from a menu beside the title instead. */}
      <Tabs value={props.tab} onValueChange={open} orientation="vertical" class="flex-1 flex-col gap-0">
        <WithSidebar
          header={
            <PageHeader
              title="Admin"
              actions={
                wide() ? undefined : (
                  <Select value={props.tab} onValueChange={open}>
                    <SelectTrigger aria-label="Settings">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end" class="min-w-48">
                      <For each={TABS}>
                        {(entry) => {
                          const TabIcon = entry.icon;
                          return (
                            <SelectItem value={entry.tab}>
                              <TabIcon />
                              {entry.label}
                            </SelectItem>
                          );
                        }}
                      </For>
                    </SelectContent>
                  </Select>
                )
              }
            />
          }
          sidebar={
            wide() ? (
              <TabsList class="w-full items-stretch gap-0.5 bg-transparent p-0">
                <For each={TABS}>
                  {(entry) => {
                    const TabIcon = entry.icon;
                    return (
                      <TabsTrigger
                        value={entry.tab}
                        class="h-9 flex-none justify-start px-2.5 text-base data-[selected]:bg-muted"
                      >
                        <TabIcon />
                        {entry.label}
                      </TabsTrigger>
                    );
                  }}
                </For>
              </TabsList>
            ) : undefined
          }
        >
          <TabsContent value={props.tab} class="flex flex-col">
            <LoadedSetup>{(loaded) => <Section tab={props.tab} setup={loaded.setup()} settings={loaded.settings()} />}</LoadedSetup>
          </TabsContent>
        </WithSidebar>
      </Tabs>
    </Show>
  );
}

const WIDE = window.matchMedia("(width >= 64rem)");

/** Whether the window is wide enough for the tabs to run down its left edge, as WithSidebar's column does. */
function useWide(): Accessor<boolean> {
  const [wide, setWide] = createSignal(WIDE.matches);
  onSettled(() => {
    const onChange = () => setWide(WIDE.matches);
    WIDE.addEventListener("change", onChange);
    return () => WIDE.removeEventListener("change", onChange);
  });
  return wide;
}

/**
 * The settings and what they can name, once they're in. The settings change
 * only when what's saved does, not each time they're loaded again, so a form
 * keeps what the member typed until then.
 */
function LoadedSetup(props: { children: (loaded: { setup: Accessor<AdminSetup>; settings: Accessor<Settings> }) => JSX.Element }) {
  const guild = useGuild();
  const setup = useAtomValue(() => setupQuery(guild().id));
  return (
    <Loaded
      result={setup()}
      initial={
        <Placeholder label="Loading the settings" class="flex flex-col gap-8">
          <SettingsGroupSkeleton rows={2} />
          <SettingsGroupSkeleton rows={4} />
        </Placeholder>
      }
      failed={(error) => <Problem message={error?._tag === "Refused" ? error.message : undefined} />}
    >
      {(value) => {
        const settings = createMemo(() => value().settings as Settings, {
          equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
        });
        return props.children({ setup: value, settings });
      }}
    </Loaded>
  );
}

/**
 * The tab's section. Each starts over from the saved settings when they
 * change, so a save, or a change from chat, shows up in the form.
 */
function Section(props: { tab: Tab } & SectionProps) {
  return (
    <Switch>
      <Match when={props.tab === "general"}>
        <GeneralSection setup={props.setup} settings={props.settings} />
      </Match>
      <Match when={props.tab === "permissions"}>
        <PermissionsSection setup={props.setup} settings={props.settings} />
      </Match>
      <Match when={props.tab === "proposals"}>
        <ProposalsSection setup={props.setup} settings={props.settings} />
      </Match>
      <Match when={props.tab === "role-menus"}>
        <RoleMenusSection setup={props.setup} settings={props.settings} />
      </Match>
      <Match when={props.tab === "history"}>
        <HistorySection setup={props.setup} settings={props.settings} />
      </Match>
    </Switch>
  );
}
