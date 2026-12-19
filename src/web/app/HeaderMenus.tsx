import { createSignal, For, onSettled, Show } from "solid-js";
import {
  CaretDownIcon,
  CaretUpDownIcon,
  CheckIcon,
  SignOutIcon,
  UserCircleIcon,
} from "@/components/icons";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { GuildInfo } from "../rpc.ts";
import { useSession } from "./App.tsx";
import { guildPath, parseGuildPath, rememberGuild } from "./guild.tsx";
import { GUILD_TRIGGER_CLASS, GuildIcon, USER_TRIGGER_CLASS } from "./Header.tsx";
import { navigate } from "./router.tsx";

/**
 * The guild the page is about, or outside a guild the one the tabs lead to,
 * and a menu of the others the member shares with the bot. Picking one keeps
 * the page, like karma, in that guild; outside a guild, like on the
 * profile, it stays on the page and points the tabs at that guild.
 */
export function GuildSwitcherMenu(props: { current: GuildInfo; path: string }) {
  const session = useSession();
  const [open, setOpen] = createSignal(false);
  onSettled(() => {
    setOpen(true);
  });
  const pick = (guildId: string) => {
    const page = parseGuildPath(props.path)?.page;
    if (page) navigate(guildPath(guildId, page));
    else rememberGuild(guildId);
  };
  return (
    <DropdownMenu open={open()} onOpenChange={setOpen}>
      <DropdownMenuTrigger class={GUILD_TRIGGER_CLASS}>
        <GuildIcon guild={props.current} />
        <span class="truncate">{props.current.name}</span>
        <CaretUpDownIcon class="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} collisionPadding={12} class="w-72">
        <DropdownMenuLabel>Servers</DropdownMenuLabel>
        <For each={session().guilds}>
          {(guild) => (
            <DropdownMenuItem onSelect={() => pick(guild.id)}>
              <GuildIcon guild={guild} />
              <span class="truncate">{guild.name}</span>
              <Show when={guild.id === props.current.id}>
                <CheckIcon class="ml-auto" />
              </Show>
            </DropdownMenuItem>
          )}
        </For>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UserMenuDropdown() {
  const session = useSession();
  const [open, setOpen] = createSignal(false);
  onSettled(() => {
    setOpen(true);
  });
  return (
    <DropdownMenu open={open()} onOpenChange={setOpen}>
      <DropdownMenuTrigger class={USER_TRIGGER_CLASS}>
        <Avatar>
          <AvatarImage src={session().user.avatarUrl} alt="" />
          <AvatarFallback>{session().user.name.slice(0, 1)}</AvatarFallback>
        </Avatar>
        <span class="max-sm:hidden lg:max-xl:hidden">{session().user.name}</span>
        <CaretDownIcon class="text-muted-foreground transition-transform group-data-open:rotate-180 max-sm:hidden lg:max-xl:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} collisionPadding={12} class="w-64">
        <DropdownMenuLabel class="flex items-center gap-2.5 px-2 py-2">
          <Avatar>
            <AvatarImage src={session().user.avatarUrl} alt="" />
            <AvatarFallback>{session().user.name.slice(0, 1)}</AvatarFallback>
          </Avatar>
          <span class="grid min-w-0">
            <span class="truncate text-sm text-foreground">{session().user.name}</span>
            <Show when={session().user.tag !== session().user.name}>
              <span class="truncate font-normal">{session().user.tag}</span>
            </Show>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate("/profile")}>
          <UserCircleIcon />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={signOut}>
          <SignOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

async function signOut() {
  await fetch("/auth/logout", { method: "POST" });
  window.location.assign("/");
}
