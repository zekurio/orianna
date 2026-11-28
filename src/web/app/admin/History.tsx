import type { JSX } from "@solidjs/web";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { createSignal, For, Repeat, Show } from "solid-js";
import { DownloadSimpleIcon, UploadSimpleIcon } from "@/components/icons";
import { Placeholder, TextSkeleton } from "@/components/loading";
import { Problem } from "@/components/Problem";
import { SettingsGroup } from "@/components/settings";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import type { SettingsChangeInfo } from "../../rpc.ts";
import { Api, failureMessage, KARMA_KEYS } from "../api.ts";
import { useAtomSet, useAtomValue } from "../atoms.ts";
import { useGuild } from "../guild.tsx";
import { ADMIN_KEYS, type SectionProps } from "./shared.tsx";

// The settings as a file, like `!settings export` and `import`, and who
// changed them lately, like `!settings log`.

/** The settings file, as large as `!settings import` takes. */
const MAX_FILE_BYTES = 1024 * 1024;

export function HistorySection(props: SectionProps) {
  const file = useSettingsFile(() => props.settings);
  return (
    <div class="flex flex-col gap-4">
      <ChangeLog action={file.buttons} />
      {file.problems}
      {file.dialog}
    </div>
  );
}

/** Exporting and importing the settings file: its buttons, its problems, and the dialog that asks first. */
function useSettingsFile(settings: () => SectionProps["settings"]) {
  const guild = useGuild();
  const importSettings = useAtomSet(Api.mutation("importSettings"), { mode: "promiseExit" });
  let input: HTMLInputElement | undefined;
  const [pending, setPending] = createSignal<{ name: string; document: unknown }>();
  const [busy, setBusy] = createSignal(false);
  const [problems, setProblems] = createSignal<readonly string[]>([]);

  const exportFile = () => {
    const blob = new Blob([`${JSON.stringify(settings(), null, 2)}\n`], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "settings.json";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const pick = async (event: Event & { currentTarget: HTMLInputElement }) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return toast.error("That file is over 1 MiB.");
    try {
      setPending({ name: file.name, document: JSON.parse(await file.text()) });
    } catch (err) {
      toast.error(`${file.name} isn't valid JSON`, { description: (err as Error).message });
    }
  };

  const confirm = async () => {
    const current = pending();
    if (!current) return;
    setBusy(true);
    const exit = await importSettings({
      payload: { guildId: guild().id, document: current.document },
      reactivityKeys: [...ADMIN_KEYS, "session", ...KARMA_KEYS],
    });
    setBusy(false);
    setPending(undefined);
    if (Exit.isFailure(exit)) {
      const failure = Cause.squash(exit.cause) as { _tag?: string; problems?: readonly string[] };
      if (failure._tag === "SettingsRejected" && failure.problems) {
        setProblems(failure.problems);
        toast.error("The settings weren't changed", { description: "See the problems below." });
      } else {
        toast.error(failureMessage(exit.cause));
      }
      return;
    }
    setProblems([]);
    const changed = exit.value;
    toast.success(changed.length > 0 ? "Imported the settings" : "Nothing changed", {
      description: changed.length > 0 ? `Changed ${changed.join(", ")}.` : undefined,
    });
  };

  return {
    buttons: (
      <div class="flex gap-2">
        <Button variant="outline" size="sm" onClick={exportFile}>
          <DownloadSimpleIcon />
          Export
        </Button>
        <Button variant="outline" size="sm" onClick={() => input?.click()} disabled={busy()}>
          <Show when={busy()} fallback={<UploadSimpleIcon />}>
            <Spinner />
          </Show>
          Import…
        </Button>
        <input ref={input} type="file" accept="application/json,.json" class="hidden" onChange={pick} />
      </div>
    ),
    problems: (
      <Show when={problems().length > 0}>
        <Problem message={problems().join("\n")} />
      </Show>
    ),
    dialog: (
      <AlertDialog
        open={pending() !== undefined}
        onOpenChange={(open) => {
          if (!open) setPending(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace all bot settings?</AlertDialogTitle>
            <AlertDialogDescription>
              Features {pending()?.name} leaves out are turned off. Nothing changes if the file has problems.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirm}>
              <UploadSimpleIcon />
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function ChangeLog(props: { action: JSX.Element }) {
  const guild = useGuild();
  const log = useAtomValue(() => Api.query("settingsLog", { guildId: guild().id }, { reactivityKeys: ADMIN_KEYS }));
  return (
    <>
      {AsyncResult.matchWithError(log(), {
        onInitial: () => (
          <SettingsGroup title="History" action={props.action}>
            <Placeholder label="Loading the history" class="divide-y">
              <Repeat count={4}>
                {(i) => (
                  <div class="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                    <TextSkeleton class={i % 2 ? "w-40" : "w-56"} />
                    <TextSkeleton class="w-32" />
                  </div>
                )}
              </Repeat>
            </Placeholder>
          </SettingsGroup>
        ),
        onError: (error) => <Problem message={error._tag === "Refused" ? error.message : undefined} />,
        onDefect: () => <Problem />,
        onSuccess: ({ value }) => (
          <SettingsGroup title="History" action={props.action}>
            <ol class="divide-y">
              <For each={value}>{(change) => <ChangeRow change={change} />}</For>
            </ol>
          </SettingsGroup>
        ),
      })}
    </>
  );
}

function ChangeRow(props: { change: SettingsChangeInfo }) {
  const who = () =>
    props.change.source === "defaults"
      ? "Set to the defaults when the bot joined"
      : `${props.change.by?.name ?? "A member"} changed`;
  return (
    <li class="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 sm:px-5">
      <span>{who()}</span>
      <Show when={props.change.source === "command"}>
        <span class="flex flex-wrap gap-1.5">
          <For each={props.change.sections}>
            {(section) => (
              <Badge variant="outline" class="font-mono">
                {section}
              </Badge>
            )}
          </For>
        </span>
      </Show>
      <time datetime={new Date(props.change.at).toISOString()} class="ml-auto text-sm text-muted-foreground tabular-nums">
        {dateFormat.format(props.change.at)}
      </time>
    </li>
  );
}
