import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { type Accessor, createContext, createEffect, createMemo, lazy, Loading, Match, onSettled, Show, Switch, useContext } from "solid-js";
import { type Session, SignInError } from "../rpc.ts";
import { Api } from "./api.ts";
import { useAtomValue } from "./atoms.ts";
import { Header, TabBar } from "./Header.tsx";
import { CommandsPage } from "./Commands.tsx";
import { parseAdminPath } from "./admin/paths.ts";
import { GuildContext, guildPath, homeGuild, lastGuild, parseGuildPath, rememberGuild } from "./guild.tsx";
import { KarmaPage } from "./Karma.tsx";
import { NoGuildsPage, NotFoundPage, ProfilePage } from "./pages.tsx";
import { navigate, usePath } from "./router.tsx";
import { SignIn } from "./SignIn.tsx";
import { SoundsPage } from "./sounds/SoundsPage.tsx";
import { cn } from "cn";
import { ArrowClockwiseIcon } from "@/components/icons";
import { Placeholder, SettingsGroupSkeleton } from "@/components/loading";
import { container, PageHeader, standalone } from "@/components/page";
import { Button } from "@/components/ui/button";

// Only admins open the Admin tab, so its code waits until one does.
const AdminPage = lazy(() => import("./admin/AdminPage.tsx").then(({ AdminPage }) => ({ default: AdminPage })));

const SIGN_IN_ERRORS: Record<SignInError, string> = {
  denied: "Signing in was cancelled on Fluxer.",
  expired: "That sign-in took too long, or started in another browser. Try again.",
  failed: "Fluxer couldn't sign you in. Try again in a moment.",
};

const PROBLEM = "The bot ran into a problem. Its log says what happened.";

const SessionContext = createContext<Accessor<Session>>();

/** The signed-in member. Only pages inside the signed-in app use it. It's fetched again when an admin changes the prefix. */
export function useSession(): Accessor<Session> {
  return useContext(SessionContext);
}

export function App() {
  // The callback sends the browser back with ?error= when signing in failed.
  const error = new URLSearchParams(window.location.search).get("error");
  if (error !== null) onSettled(() => navigate(window.location.pathname, { replace: true }));
  const signInError = Schema.is(SignInError)(error) ? SIGN_IN_ERRORS[error] : undefined;

  // Refreshed when an admin changes the prefix.
  const session = useAtomValue(Api.query("session", undefined, { reactivityKeys: ["session"] }));
  const signedIn = createMemo(() => {
    const result = session();
    return AsyncResult.isSuccess(result) ? result.value : undefined;
  });
  /** Why there's no session: signed out, which has no message, or a problem to read. */
  const problem = createMemo((): { message?: string } | undefined =>
    AsyncResult.matchWithError(session(), {
      onInitial: () => undefined,
      onSuccess: () => undefined,
      onError: (error) => {
        switch (error._tag) {
          case "SignedOut":
            return {};
          case "NotMember":
            return { message: PROBLEM };
          case "RpcClientError":
            return { message: "The bot didn't answer. Check that it's running, then reload the page." };
        }
      },
      onDefect: () => ({ message: PROBLEM }),
    }),
  );

  return (
    <Switch>
      <Match when={signedIn()}>
        {(value) => (
          <SessionContext value={value}>
            <Shell />
          </SessionContext>
        )}
      </Match>
      <Match when={problem()}>
        {(problem) => (
          <Show when={problem().message} fallback={<SignIn message={signInError} />}>
            {(message) => <Unavailable message={message()} />}
          </Show>
        )}
      </Match>
    </Switch>
  );
}

function Unavailable(props: { message: string }) {
  return (
    <main class={standalone}>
      <h1 class="text-3xl text-foreground">Orianna isn't answering</h1>
      <p class="max-w-[38ch]">{props.message}</p>
      <Button size="lg" onClick={() => window.location.reload()}>
        <ArrowClockwiseIcon />
        Reload
      </Button>
    </main>
  );
}

function Shell() {
  const path = usePath();
  const session = useSession();
  let scroller: HTMLDivElement | undefined;
  const inGuild = createMemo(() => parseGuildPath(path()));
  const guild = createMemo(() => {
    const id = inGuild()?.guildId;
    return id === undefined ? undefined : session().guilds.find((g) => g.id === id);
  });

  createEffect(
    () => guild()?.id,
    (id) => {
      if (id) rememberGuild(id);
    },
  );
  // Without a guild in the path, go to the last one looked at.
  createEffect(
    () => ({ path: path(), home: homeGuild(session().guilds, lastGuild()) }),
    ({ path, home }) => {
      const page = parseGuildPath(path);
      if (path === "/" && home) navigate(guildPath(home.id), { replace: true });
      else if (page?.page === "/") navigate(guildPath(page.guildId), { replace: true });
    },
  );
  // The page scrolls in its own box, which the browser leaves where it was
  // when another page comes in.
  createEffect(path, () => {
    scroller?.scrollTo(0, 0);
  });

  return (
    <GuildContext value={guild}>
      {/* The page scrolls in its own box under the header, so scrolling past
          either end bounces the page and leaves the header where it is. The
          box is positioned so hidden labels and inputs, which are
          absolutely positioned, scroll inside it instead of making the
          window scroll too. Space for the scrollbar is always kept, so the
          page doesn't shift sideways when it grows long enough to scroll.
          The shell is fixed to the viewport rather than sized to it: phone
          browsers can make the window a little taller than the viewport,
          like Chrome with its address bar along the bottom, and a swipe
          would then scroll the window, pushing the header off the top and
          leaving a gap under the tab bar. Scrolling also stops at the
          box's ends instead of carrying on to the window. */}
      <div class="fixed inset-0 flex flex-col">
        <Header path={path()} />
        <div ref={scroller} class="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain [scrollbar-gutter:stable]">
          <main class={cn(container, "flex min-h-full flex-col gap-6 py-6 sm:py-12")}>
            <Page path={path()} />
          </main>
        </div>
        <TabBar path={path()} />
      </div>
    </GuildContext>
  );
}

function Page(props: { path: string }) {
  const session = useSession();
  const inGuild = createMemo(() => parseGuildPath(props.path));
  const guildId = createMemo(() => {
    const id = inGuild()?.guildId;
    return session().guilds.some((g) => g.id === id) ? id : undefined;
  });
  const page = () => inGuild()?.page ?? "";
  const adminTab = createMemo(() => parseAdminPath(page()));

  return (
    <Switch fallback={<NotFoundPage path={props.path} />}>
      <Match when={props.path === "/profile"}>
        <ProfilePage />
      </Match>
      <Match when={props.path === "/" && session().guilds.length === 0}>
        <NoGuildsPage />
      </Match>
      <Match when={guildId()}>
        {/* Keyed by guild, so a page starts over in another guild. */}
        <Show when={guildId()} keyed>
          {(_guildId) => (
            <Switch fallback={<NotFoundPage path={props.path} />}>
              <Match when={adminTab()}>
                {(tab) => (
                  <Loading fallback={<AdminSkeleton />}>
                    <AdminPage tab={tab()} />
                  </Loading>
                )}
              </Match>
              <Match when={page() === "/karma"}>
                <KarmaPage />
              </Match>
              <Match when={page() === "/sounds"}>
                <SoundsPage />
              </Match>
              <Match when={page() === "/commands"}>
                <CommandsPage />
              </Match>
            </Switch>
          )}
        </Show>
      </Match>
    </Switch>
  );
}

/** The Admin tab while its code loads. */
function AdminSkeleton() {
  return (
    <>
      <PageHeader title="Admin" />
      <Placeholder label="Loading the settings" class="flex flex-col gap-8">
        <SettingsGroupSkeleton rows={2} />
        <SettingsGroupSkeleton rows={4} />
      </Placeholder>
    </>
  );
}
