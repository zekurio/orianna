import { MagnifyingGlassIcon, UsersThreeIcon } from "@/components/icons";
import { PageHeader } from "@/components/page";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { useSession } from "./App.tsx";
import { ProfileKarma } from "./ProfileKarma.tsx";
import { Link } from "./router.tsx";

// The profile page behind the user menu, the page for paths that aren't one,
// and the one for members who share no guild with the bot.

export function ProfilePage() {
  const session = useSession();
  return (
    <>
      <PageHeader title="Profile" />
      <div class="flex items-center gap-4 px-1">
        <Avatar class="size-14">
          <AvatarImage src={session().user.avatarUrl} alt="" />
          <AvatarFallback>{session().user.name.slice(0, 1)}</AvatarFallback>
        </Avatar>
        <div class="grid min-w-0 gap-0.5">
          <strong class="truncate font-heading text-[1.375rem]/7">{session().user.name}</strong>
          <span class="text-muted-foreground">
            {session().user.tag !== session().user.name ? `${session().user.tag} · ` : ""}
            {session().guilds.length === 1 ? "1 server" : `${session().guilds.length} servers`} with Orianna
          </span>
        </div>
      </div>
      <ProfileKarma />
    </>
  );
}

export function NotFoundPage(props: { path: string }) {
  return (
    <>
      <PageHeader title="Nothing here" />
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MagnifyingGlassIcon />
          </EmptyMedia>
          <EmptyTitle>No such page</EmptyTitle>
          <EmptyDescription>
            There's no page at <code>{props.path}</code>.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to="/" class={buttonVariants({ variant: "outline" })}>
            Go back
          </Link>
        </EmptyContent>
      </Empty>
    </>
  );
}

/** For someone who shares no guild with the bot. */
export function NoGuildsPage() {
  return (
    <>
      <PageHeader title="No servers yet" />
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UsersThreeIcon />
          </EmptyMedia>
          <EmptyTitle>Orianna isn't in any of your servers</EmptyTitle>
          <EmptyDescription>Servers show up here once it joins one you're in.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to="/profile" class={buttonVariants({ variant: "outline" })}>
            Open your profile
          </Link>
        </EmptyContent>
      </Empty>
    </>
  );
}
