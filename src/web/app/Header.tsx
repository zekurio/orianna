import { cn } from "cn";
import { type Accessor, createMemo, createSignal, For, lazy, Loading, Show, useContext } from "solid-js";
import {
  BookOpenTextIcon,
  CaretDownIcon,
  CaretUpDownIcon,
  type Icon,
  ShieldStarIcon,
  SpeakerHighIcon,
  ThumbsUpIcon,
} from "@/components/icons";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import type { GuildInfo } from "../rpc.ts";
import { useSession } from "./App.tsx";
import { GuildContext, guildPath, homeGuild, lastGuild, parseGuildPath } from "./guild.tsx";
import portrait from "./orianna.png";
import { Link } from "./router.tsx";

// Dropdown menu behavior (@ui-sdk/solid/menu) loads when a member hovers,
// focuses, or opens either header menu so the initial bundle stays lean.
const loadMenus = () => import("./HeaderMenus.tsx");
const prefetchMenus = () => void loadMenus();
const GuildSwitcherMenu = lazy(() =>
  loadMenus().then(({ GuildSwitcherMenu }) => ({ default: GuildSwitcherMenu })),
);
const UserMenuDropdown = lazy(() =>
  loadMenus().then(({ UserMenuDropdown }) => ({ default: UserMenuDropdown })),
);

export const GUILD_TRIGGER_CLASS = buttonVariants({
  variant: "ghost",
  className: "h-10 min-w-0 gap-2 px-2 font-medium text-foreground",
});

export const USER_TRIGGER_CLASS = buttonVariants({
  variant: "outline",
  className: "group h-10 shrink-0 gap-2.5 rounded-full p-1 sm:ml-auto sm:pr-3.5 lg:max-xl:pr-1",
});

/** A guild's pages, by their path within it. */
const TABS: { page: string; label: string; icon: Icon }[] = [
  { page: "/karma", label: "Karma", icon: ThumbsUpIcon },
  { page: "/sounds", label: "Sounds", icon: SpeakerHighIcon },
  { page: "/commands", label: "Commands", icon: BookOpenTextIcon },
];

/** Settings for the whole guild, for its owner and members with Administrator. */
const ADMIN_TAB = { page: "/admin", label: "Admin", icon: ShieldStarIcon };

/** Stable list with the admin tab appended, so `<For>` keeps tab links mounted across routes. */
const ALL_TABS = [...TABS, ADMIN_TAB];

/**
 * The guild the tabs lead to: the page's, or outside a guild, like on the
 * profile, the last one looked at.
 */
function useTabGuild(): Accessor<GuildInfo | undefined> {
  const session = useSession();
  const current = useContext(GuildContext);
  return createMemo(() => current() ?? homeGuild(session().guilds, lastGuild()));
}

function isTabPage(page: string | undefined, tabPage: string): boolean {
  return page === tabPage || page?.startsWith(`${tabPage}/`) === true;
}

export function Header(props: { path: string }) {
  const guild = useTabGuild();
  const currentPage = createMemo(() => parseGuildPath(props.path)?.page);
  return (
    <header class="z-10 shrink-0 border-b bg-background pt-[env(safe-area-inset-top)]">
      {/* The full width, unlike the pages, so the tabs have room to grow. On
          narrow screens, like phones, the tabs move to the bottom of the
          screen, under the thumb. */}
      <div class="flex h-14 w-full items-center gap-x-2 px-3 sm:h-16 sm:gap-x-6 sm:px-6 xl:gap-x-10">
        <div class="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3 lg:flex-initial">
          <Link
            to="/"
            class="flex shrink-0 items-center gap-2 font-heading text-[1.375rem] leading-none font-semibold text-foreground no-underline"
          >
            <img src={portrait} alt="" width={36} height={36} />
            <span class="max-sm:sr-only">Orianna</span>
          </Link>
          <span aria-hidden="true" class="text-2xl font-light text-border">
            /
          </span>
          <GuildSwitcher current={guild()} path={props.path} />
        </div>
        <nav class="flex shrink-0 gap-1 self-stretch max-lg:hidden" aria-label="Pages">
          <Show when={guild()}>
            {(current) => (
              <For each={current().admin ? ALL_TABS : TABS}>
                {(tab) => {
                  const TabIcon = tab.icon;
                  const here = createMemo(() => isTabPage(currentPage(), tab.page));
                  return (
                    <Link
                      to={guildPath(current().id, tab.page)}
                      aria-current={here() ? "page" : undefined}
                      class={cn(
                        "relative flex items-center gap-2 px-3.5 font-heading text-[1.0625rem]/6 font-medium no-underline",
                        here()
                          ? "text-primary after:absolute after:inset-x-3.5 after:bottom-0 after:h-1 after:rounded-t after:bg-primary"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <TabIcon weight={here() ? "fill" : undefined} />
                      {tab.label}
                    </Link>
                  );
                }}
              </For>
            )}
          </Show>
        </nav>
        <UserMenu />
      </div>
    </header>
  );
}

/** The tabs on narrow screens: a bar along the bottom, within reach of a thumb. */
export function TabBar(props: { path: string }) {
  const guild = useTabGuild();
  const currentPage = createMemo(() => parseGuildPath(props.path)?.page);
  return (
    <Show when={guild()}>
      {(current) => (
        <nav
          class="z-10 flex shrink-0 border-t bg-background px-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
          aria-label="Pages"
        >
          <For each={current().admin ? ALL_TABS : TABS}>
            {(tab) => {
              const TabIcon = tab.icon;
              const here = createMemo(() => isTabPage(currentPage(), tab.page));
              return (
                <Link
                  to={guildPath(current().id, tab.page)}
                  aria-current={here() ? "page" : undefined}
                  class={cn(
                    "relative flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 font-heading text-[0.8125rem]/4 font-medium no-underline [-webkit-tap-highlight-color:transparent]",
                    here()
                      ? "text-primary before:absolute before:top-0 before:left-1/2 before:h-1 before:w-12 before:-translate-x-1/2 before:rounded-b before:bg-primary"
                      : "text-muted-foreground active:text-foreground",
                  )}
                >
                  <TabIcon size="1.5rem" weight={here() ? "fill" : undefined} />
                  <span class="max-w-full truncate">{tab.label}</span>
                </Link>
              );
            }}
          </For>
        </nav>
      )}
    </Show>
  );
}

function GuildSwitcher(props: { current: GuildInfo | undefined; path: string }) {
  return (
    <Show when={props.current} fallback={<span class="text-muted-foreground">No servers</span>}>
      {(current) => <GuildSwitcherControl current={current()} path={props.path} />}
    </Show>
  );
}

function GuildSwitcherControl(props: { current: GuildInfo; path: string }) {
  const [mounted, setMounted] = createSignal(false);
  const activate = () => setMounted(true);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMounted(true);
    }
  };
  return (
    <Show
      when={mounted()}
      fallback={<GuildTriggerButton current={props.current} onActivate={activate} onKeyDown={onKeyDown} />}
    >
      <Loading fallback={<GuildTriggerButton current={props.current} onActivate={activate} onKeyDown={onKeyDown} />}>
        <GuildSwitcherMenu current={props.current} path={props.path} />
      </Loading>
    </Show>
  );
}

function GuildTriggerButton(props: {
  current: GuildInfo;
  onActivate: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded="false"
      class={GUILD_TRIGGER_CLASS}
      onPointerEnter={prefetchMenus}
      onFocus={prefetchMenus}
      onClick={props.onActivate}
      onKeyDown={props.onKeyDown}
    >
      <GuildIcon guild={props.current} />
      <span class="truncate">{props.current.name}</span>
      <CaretUpDownIcon class="text-muted-foreground" />
    </button>
  );
}

/** A server's icon, or its initials without one. */
export function GuildIcon(props: { guild: Pick<GuildInfo, "name" | "iconUrl">; class?: string }) {
  return (
    <Avatar class={cn("size-7 rounded-lg after:rounded-lg", props.class)}>
      <Show when={props.guild.iconUrl}>
        {(iconUrl) => <AvatarImage src={iconUrl()} alt="" class="rounded-lg" />}
      </Show>
      <AvatarFallback class="rounded-lg text-xs">{initials(props.guild.name)}</AvatarFallback>
    </Avatar>
  );
}

/** What Fluxer shows for a server without an icon: the first letter of each word. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((word) => [...word][0] ?? "")
    .join("")
    .slice(0, 3);
}

function UserMenu() {
  const [mounted, setMounted] = createSignal(false);
  const activate = () => setMounted(true);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMounted(true);
    }
  };
  return (
    <Show when={mounted()} fallback={<UserTriggerButton onActivate={activate} onKeyDown={onKeyDown} />}>
      <Loading fallback={<UserTriggerButton onActivate={activate} onKeyDown={onKeyDown} />}>
        <UserMenuDropdown />
      </Loading>
    </Show>
  );
}

function UserTriggerButton(props: { onActivate: () => void; onKeyDown: (event: KeyboardEvent) => void }) {
  const session = useSession();
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded="false"
      class={USER_TRIGGER_CLASS}
      onPointerEnter={prefetchMenus}
      onFocus={prefetchMenus}
      onClick={props.onActivate}
      onKeyDown={props.onKeyDown}
    >
      <Avatar>
        <AvatarImage src={session().user.avatarUrl} alt="" />
        <AvatarFallback>{session().user.name.slice(0, 1)}</AvatarFallback>
      </Avatar>
      <span class="max-sm:hidden lg:max-xl:hidden">{session().user.name}</span>
      <CaretDownIcon class="text-muted-foreground transition-transform group-data-open:rotate-180 max-sm:hidden lg:max-xl:hidden" />
    </button>
  );
}
