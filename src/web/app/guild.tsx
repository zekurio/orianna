import { type Accessor, createContext, createSignal, useContext } from "solid-js";
import type { GuildInfo } from "../rpc.ts";

// The bot serves every guild it's in, and the app shows one at a time. A
// guild's pages live under its ID, like `/123/karma`, so links keep the
// guild; the profile is the member's own and lives outside, at `/profile`.

/** A path in a guild, like `/123/karma`. */
export function guildPath(guildId: string, page = "/karma"): string {
  return `/${guildId}${page}`;
}

/** The guild a path is in, and the page within it, like `/admin/history`. */
export function parseGuildPath(path: string): { guildId: string; page: string } | undefined {
  const match = /^\/(\d+)(\/.*)?$/.exec(path);
  return match ? { guildId: match[1]!, page: match[2] ?? "/" } : undefined;
}

/** The guild the page is about, or undefined outside one. It changes with the path. */
export const GuildContext = createContext<Accessor<GuildInfo | undefined>>(() => undefined);

/**
 * The guild the page is about. Only pages inside a guild use it; they start
 * over in another guild, but the guild's settings, like its prefix, can
 * change while one is open.
 */
export function useGuild(): Accessor<GuildInfo> {
  const guild = useContext(GuildContext);
  return () => {
    const current = guild();
    if (!current) throw new Error("useGuild is only for pages inside a guild");
    return current;
  };
}

const LAST_GUILD = "orianna:last-guild";
const [lastGuild, setLastGuild] = createSignal<string | null>(localStorage.getItem(LAST_GUILD));

/** The guild looked at last, to come back to; kept in the browser. */
export { lastGuild };

export function rememberGuild(guildId: string): void {
  setLastGuild(guildId);
  localStorage.setItem(LAST_GUILD, guildId);
}

/** Where to go without a guild in the path: the last one looked at, or the first. */
export function homeGuild(guilds: readonly GuildInfo[], last: string | null): GuildInfo | undefined {
  return guilds.find((g) => g.id === last) ?? guilds[0];
}
