import { Cause, Exit, Result, Schema, SchemaIssue } from "effect";
import {
  createMemo,
  createSignal,
  createStore,
  createUniqueId,
  For,
  Match,
  Show,
  snapshot,
  Switch,
  untrack,
} from "solid-js";
import { FloppyDiskIcon, PlusIcon, ProhibitIcon, TrashIcon, XIcon } from "@/components/icons";
import { EmojiPicker, type ServerEmoji } from "@/components/EmojiPicker";
import { FieldSkeleton, Placeholder } from "@/components/loading";
import { Problem } from "@/components/Problem";
import { Loaded } from "@/components/result";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch as Toggle } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { KarmaInput, type KarmaRuleInput, type KarmaSetup } from "../rpc.ts";
import { numberValue, type Problems, problemAt } from "./admin/shared.tsx";
import { Api, failureMessage, KARMA_KEYS, karmaSetupQuery } from "./api.ts";
import { useAtomSet, useAtomValue } from "./atoms.ts";
import { useGuild } from "./guild.tsx";
import { useKarmaView } from "./karmaView.ts";

// The karma settings, for members with `karma.config`, in a dialog on the
// karma page. They're the `karma` section of the bot settings, so each change
// is recorded with who made it. The form checks the numbers; the bot checks
// the rest, and its problems come back by path, like `/karma/upvotes/0: …`,
// to show by the field.

const ROOT = "/karma";

/** `<@id>`, `<@!id>` or a bare ID, as `!karma` takes them. */
const MEMBER = /^(?:<@!?(\d+)>|(\d+))$/;

const WHEN_ITEMS = [
  { value: "above", label: "Rises above" },
  { value: "below", label: "Drops below" },
];

const ACTIONS: Record<KarmaRuleInput["action"], string> = {
  role: "Give a role",
  message: "Send a DM",
  kick: "Kick",
  ban: "Ban",
};

const ACTION_ITEMS = (Object.entries(ACTIONS) as [KarmaRuleInput["action"], string][]).map(([value, label]) => ({
  value,
  label,
}));

const decodeInput = Schema.decodeUnknownResult(KarmaInput);
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

/** What's wrong with the draft before the bot sees it, with paths like the bot's. */
function check(draft: KarmaInput): string[] {
  const problems = (["upvotes", "downvotes"] as const).flatMap((list) =>
    draft[list].flatMap((emoji, i) => (emoji === "" ? [`${ROOT}/${list}/${i}: Pick an emoji.`] : [])),
  );
  const decoded = decodeInput(draft, { errors: "all" });
  if (Result.isFailure(decoded)) {
    for (const { path = [], message } of formatIssue(decoded.failure.issue).issues) {
      problems.push(`${ROOT}/${path.map((p) => String(typeof p === "object" ? p.key : p)).join("/")}: ${message}`);
    }
  }
  return problems;
}

/** The karma settings, over the page. */
export function KarmaSettingsDialog() {
  const { settingsOpen, setSettingsOpen } = useKarmaView();
  return (
    <Dialog open={settingsOpen()} onOpenChange={setSettingsOpen}>
      <DialogContent class="sm:max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Karma settings</DialogTitle>
        </DialogHeader>
        <KarmaSettings onCancel={() => setSettingsOpen(false)} onDone={() => setSettingsOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** The form, once what it offers is in. */
export function KarmaSettings(props: { onCancel: () => void; onDone: () => void }) {
  const guild = useGuild();
  const setup = useAtomValue(() => karmaSetupQuery(guild().id));
  return (
    <Loaded
      result={setup()}
      initial={<KarmaSettingsSkeleton />}
      failed={(error) => <Problem message={error?._tag === "Refused" ? error.message : undefined} />}
    >
      {(value) => <KarmaForm setup={value()} onCancel={props.onCancel} onDone={props.onDone} />}
    </Loaded>
  );
}

/** The settings form's fields, while they load, so the dialog doesn't jump when they come in. */
function KarmaSettingsSkeleton() {
  return (
    <Placeholder label="Loading the settings" class="grid gap-x-6 gap-y-5 sm:grid-cols-2">
      <FieldSkeleton />
      <FieldSkeleton />
      <FieldSkeleton />
      <FieldSkeleton />
    </Placeholder>
  );
}

function KarmaForm(props: { setup: KarmaSetup; onCancel: () => void; onDone: () => void }) {
  const guild = useGuild();
  const save = useAtomSet(Api.mutation("setKarma"), { mode: "promiseExit" });
  const disable = useAtomSet(Api.mutation("disableKarma"), { mode: "promiseExit" });
  // What was saved when the form opened; a copy, since the draft is edited in place.
  const [draft, setDraft] = createStore<KarmaInput>(structuredClone(untrack(() => props.setup.config)));
  // The form's own problems show once the member tried to save; the bot's stay until the next save.
  const [submitted, setSubmitted] = createSignal(false);
  const [rejected, setRejected] = createSignal<Problems>([]);
  const [busy, setBusy] = createSignal(false);
  const id = createUniqueId();
  const roleItems = createMemo(() => props.setup.roles.map((role) => ({ value: role.id, label: `@${role.name}` })));

  const set = <K extends keyof KarmaInput>(key: K, value: KarmaInput[K]) => {
    setDraft((draft) => {
      Object.assign(draft, { [key]: value });
    });
  };
  const problems = createMemo<Problems>(() => [...(submitted() ? check(draft) : []), ...rejected()]);
  const problem = (path: string) => problemAt(problems(), `${ROOT}/${path}`);
  // The problems no field shows.
  const shownHere = (p: string) =>
    /^\/karma\/(upvotes\/\d+|downvotes\/\d+|votesPerHour|blocklist\/\d+|rules\/\d+\/(when|value|action|roleId|message)): /.test(
      p,
    );
  const rest = createMemo(() => problems().filter((p) => !shownHere(p)));

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    const input = snapshot(draft);
    if (check(input).length > 0) return setSubmitted(true);
    setBusy(true);
    const exit = await save({ payload: { guildId: guild().id, karma: input }, reactivityKeys: KARMA_KEYS });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.squash(exit.cause) as { _tag?: string; problems?: readonly string[] };
      if (failure._tag === "SettingsRejected" && failure.problems) {
        setRejected(failure.problems);
        return toast.error("Couldn't save karma", { description: "Check the marked fields." });
      }
      return toast.error(failureMessage(exit.cause));
    }
    toast.success(props.setup.on ? "Saved karma" : "Karma is on");
    props.onDone();
  };

  const turnOff = async () => {
    setBusy(true);
    const exit = await disable({ payload: { guildId: guild().id }, reactivityKeys: KARMA_KEYS });
    setBusy(false);
    if (Exit.isFailure(exit)) return toast.error(failureMessage(exit.cause));
    toast.success("Karma is off", { description: "Members keep their karma." });
    props.onDone();
  };

  return (
    <form onSubmit={submit} novalidate class="flex flex-col gap-6">
      <FieldGroup>
        <div class="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <EmojiList
            list="upvotes"
            legend="Upvotes"
            value={draft.upvotes}
            server={props.setup.emojis}
            problems={problems()}
            onChange={(upvotes) => set("upvotes", upvotes)}
          />
          <EmojiList
            list="downvotes"
            legend="Downvotes"
            value={draft.downvotes}
            server={props.setup.emojis}
            problems={problems()}
            onChange={(downvotes) => set("downvotes", downvotes)}
          />

          <Field data-invalid={problem("votesPerHour") ? true : undefined}>
            <FieldLabel for={`${id}-votes`}>Votes per hour</FieldLabel>
            <Input
              id={`${id}-votes`}
              type="number"
              inputmode="numeric"
              min={1}
              step={1}
              value={numberValue(draft.votesPerHour)}
              onInput={(event) => set("votesPerHour", event.currentTarget.valueAsNumber)}
              aria-invalid={problem("votesPerHour") ? "true" : undefined}
            />
            <FieldDescription>Per member.</FieldDescription>
            <FieldError>{problem("votesPerHour")}</FieldError>
          </Field>

          <Field class="self-start">
            <FieldLabel for={`${id}-penalty`}>Downvoting costs the voter a point</FieldLabel>
            {/* As tall as the input next to it, so the switch lines up with it. */}
            <div class="flex h-8 items-center">
              <Toggle id={`${id}-penalty`} checked={draft.penalty} onCheckedChange={(on) => set("penalty", on)} />
            </div>
          </Field>
        </div>

        <Blocklist
          value={draft.blocklist}
          names={props.setup.blocked}
          problems={problems()}
          onChange={(blocklist) => set("blocklist", blocklist)}
        />

        <FieldSet>
          <FieldLegend variant="label">Rules</FieldLegend>
          <Show when={draft.rules.length > 0}>
            <ul class="flex flex-col gap-4">
              <For each={draft.rules} keyed={false}>
                {(rule, i) => (
                  <RuleRow
                    rule={rule()}
                    at={`rules/${i}`}
                    roleItems={roleItems()}
                    problems={problems()}
                    onChange={(next) => setDraft((draft) => Object.assign(draft, { rules: draft.rules.with(i, next) }))}
                    onRemove={() =>
                      setDraft((draft) => Object.assign(draft, { rules: draft.rules.filter((_, j) => j !== i) }))
                    }
                  />
                )}
              </For>
            </ul>
          </Show>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="self-start"
            onClick={() => set("rules", [...draft.rules, { when: "above", value: 10, action: "role" }])}
          >
            <PlusIcon />
            Add rule
          </Button>
        </FieldSet>

        <Show when={rest().length > 0}>
          <Problem message={rest().join("\n")} />
        </Show>
      </FieldGroup>
      <DialogFooter>
        <Show when={props.setup.on}>
          <Button type="button" variant="destructive" class="sm:mr-auto" disabled={busy()} onClick={turnOff}>
            <ProhibitIcon />
            Turn off
          </Button>
        </Show>
        <Button type="button" variant="outline" onClick={props.onCancel} disabled={busy()}>
          <XIcon />
          Cancel
        </Button>
        <Button type="submit" disabled={busy()}>
          <Show when={busy()} fallback={<FloppyDiskIcon />}>
            <Spinner />
          </Show>
          {busy() ? "Saving…" : props.setup.on ? "Save" : "Turn on"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function EmojiList(props: {
  list: "upvotes" | "downvotes";
  legend: string;
  value: readonly string[];
  server: readonly ServerEmoji[];
  problems: Problems;
  onChange: (value: readonly string[]) => void;
}) {
  const id = createUniqueId();
  const problem = (index: number) => problemAt(props.problems, `${ROOT}/${props.list}/${index}`);
  return (
    <FieldSet>
      <FieldLegend variant="label">{props.legend}</FieldLegend>
      <Show when={props.value.length > 0}>
        <ul class="flex flex-col gap-2">
          <For each={props.value} keyed={false}>
            {(emoji, i) => (
              <li>
                <Field data-invalid={problem(i) ? true : undefined}>
                  <FieldLabel for={`${id}-${i}`} class="sr-only">
                    {props.legend}, emoji {i + 1}
                  </FieldLabel>
                  <div class="flex gap-2">
                    <EmojiPicker
                      id={`${id}-${i}`}
                      aria-invalid={problem(i) ? "true" : undefined}
                      value={emoji()}
                      server={props.server}
                      onChange={(next) => props.onChange(props.value.with(i, next))}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="text-destructive hover:text-destructive"
                      aria-label="Remove emoji"
                      onClick={() => props.onChange(props.value.filter((_, j) => j !== i))}
                    >
                      <TrashIcon />
                    </Button>
                  </div>
                  <FieldError>{problem(i)}</FieldError>
                </Field>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="self-start"
        onClick={() => props.onChange([...props.value, ""])}
      >
        <PlusIcon />
        Add emoji
      </Button>
    </FieldSet>
  );
}

/** Members who can't give or get karma. */
function Blocklist(props: {
  value: readonly string[];
  /** Of those still in the server. */
  names: Readonly<Record<string, string>>;
  problems: Problems;
  onChange: (value: readonly string[]) => void;
}) {
  const id = createUniqueId();
  const [entry, setEntry] = createSignal("");
  const [invalid, setInvalid] = createSignal(false);

  const add = () => {
    const match = MEMBER.exec(entry().trim());
    if (!match) return setInvalid(true);
    const userId = (match[1] ?? match[2])!;
    if (!props.value.includes(userId)) props.onChange([...props.value, userId]);
    setEntry("");
    setInvalid(false);
  };
  const onKey = (event: KeyboardEvent) => {
    // Adds the member instead of saving the form.
    if (event.key === "Enter") {
      event.preventDefault();
      add();
    }
  };
  const problem = (index: number) => problemAt(props.problems, `${ROOT}/blocklist/${index}`);

  return (
    <FieldSet>
      <FieldLegend variant="label">Blocklist</FieldLegend>
      <Show when={props.value.length > 0}>
        <ul class="flex flex-col divide-y rounded-lg border">
          <For each={props.value} keyed={false}>
            {(userId, i) => (
              <li class="flex flex-col gap-1 px-3 py-2">
                <div class="flex items-center gap-3">
                  <span class="min-w-0 flex-1 truncate">
                    {props.names[userId()] ?? "A member who left"}{" "}
                    <span class="text-xs text-muted-foreground tabular-nums">{userId()}</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="text-destructive hover:text-destructive"
                    aria-label="Unblock"
                    onClick={() => props.onChange(props.value.filter((_, j) => j !== i))}
                  >
                    <TrashIcon />
                  </Button>
                </div>
                <Show when={problem(i)}>{(problem) => <p class="text-sm text-destructive">{problem()}</p>}</Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Field data-invalid={invalid() ? true : undefined} class="sm:max-w-md">
        <FieldLabel for={`${id}-member`} class="sr-only">
          Member to block
        </FieldLabel>
        <div class="flex gap-2">
          <Input
            id={`${id}-member`}
            value={entry()}
            onInput={(event) => {
              setEntry(event.currentTarget.value);
              setInvalid(false);
            }}
            onKeyDown={onKey}
            placeholder="User ID or mention"
            autocomplete="off"
            spellcheck={false}
            aria-invalid={invalid() ? "true" : undefined}
          />
          <Button type="button" variant="outline" onClick={add} disabled={entry().trim() === ""}>
            <PlusIcon />
            Block
          </Button>
        </div>
        <FieldError>{invalid() ? "That isn't a mention or a user ID." : undefined}</FieldError>
      </Field>
    </FieldSet>
  );
}

function RuleRow(props: {
  rule: KarmaRuleInput;
  /** Its path under `/karma`, like `rules/0`. */
  at: string;
  roleItems: { value: string; label: string }[];
  problems: Problems;
  onChange: (rule: KarmaRuleInput) => void;
  onRemove: () => void;
}) {
  const id = createUniqueId();
  const problem = (key: string) => problemAt(props.problems, `${ROOT}/${props.at}/${key}`);
  const invalid = (key: string) => (problem(key) ? true : undefined);
  const bare = createMemo(() => {
    const { roleId: _roleId, message: _message, ...rest } = props.rule;
    return rest;
  });
  const known = createMemo(() => props.roleItems.some((r) => r.value === props.rule.roleId));
  const unknownRole = createMemo(() => {
    const roleId = props.rule.roleId;
    return roleId !== undefined && !known() ? roleId : undefined;
  });
  const roles = createMemo(() => {
    const unknown = unknownRole();
    return unknown !== undefined ? [{ value: unknown, label: "Unknown role" }, ...props.roleItems] : props.roleItems;
  });

  return (
    <li class="grid gap-3 sm:grid-cols-[9rem_6rem_9rem_minmax(0,1fr)_auto] sm:items-start">
      <Field data-invalid={invalid("when")}>
        <FieldLabel for={`${id}-when`} class="sm:sr-only">
          When karma
        </FieldLabel>
        <Select
          items={WHEN_ITEMS}
          value={props.rule.when}
          onValueChange={(when) => props.onChange({ ...props.rule, when: when as KarmaRuleInput["when"] })}
        >
          <SelectTrigger id={`${id}-when`} class="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <For each={WHEN_ITEMS}>{(item) => <SelectItem value={item.value}>{item.label}</SelectItem>}</For>
          </SelectContent>
        </Select>
        <FieldError>{problem("when")}</FieldError>
      </Field>

      <Field data-invalid={invalid("value")}>
        <FieldLabel for={`${id}-value`} class="sm:sr-only">
          Value
        </FieldLabel>
        <Input
          id={`${id}-value`}
          type="number"
          inputmode="numeric"
          step={1}
          value={numberValue(props.rule.value)}
          onInput={(event) => props.onChange({ ...props.rule, value: event.currentTarget.valueAsNumber })}
          aria-invalid={invalid("value") ? "true" : undefined}
        />
        <FieldError>{problem("value")}</FieldError>
      </Field>

      <Field data-invalid={invalid("action")}>
        <FieldLabel for={`${id}-action`} class="sm:sr-only">
          Then
        </FieldLabel>
        <Select
          items={ACTION_ITEMS}
          value={props.rule.action}
          // Each action takes its own argument, so the old one goes.
          onValueChange={(action) => props.onChange({ ...bare(), action: action as KarmaRuleInput["action"] })}
        >
          <SelectTrigger id={`${id}-action`} class="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <For each={ACTION_ITEMS}>{(item) => <SelectItem value={item.value}>{item.label}</SelectItem>}</For>
          </SelectContent>
        </Select>
        <FieldError>{problem("action")}</FieldError>
      </Field>

      <Switch fallback={<p class="text-sm text-muted-foreground sm:pt-2">They get a DM first.</p>}>
        <Match when={props.rule.action === "role"}>
          <Field data-invalid={invalid("roleId")}>
            <FieldLabel for={`${id}-role`} class="sm:sr-only">
              Role
            </FieldLabel>
            <Select
              items={roles()}
              value={props.rule.roleId ?? ""}
              onValueChange={(roleId) => props.onChange({ ...bare(), roleId })}
            >
              <SelectTrigger id={`${id}-role`} class="w-full" aria-invalid={invalid("roleId") ? "true" : undefined}>
                <SelectValue placeholder="Pick a role" />
              </SelectTrigger>
              <SelectContent>
                <For each={roles()}>{(role) => <SelectItem value={role.value}>{role.label}</SelectItem>}</For>
              </SelectContent>
            </Select>
            <FieldError>{problem("roleId")}</FieldError>
          </Field>
        </Match>
        <Match when={props.rule.action === "message"}>
          <Field data-invalid={invalid("message")}>
            <FieldLabel for={`${id}-message`} class="sm:sr-only">
              Message
            </FieldLabel>
            <Input
              id={`${id}-message`}
              value={props.rule.message ?? ""}
              onInput={(event) =>
                props.onChange(
                  event.currentTarget.value === "" ? bare() : { ...bare(), message: event.currentTarget.value },
                )
              }
              placeholder="What the DM says"
              maxlength={1000}
              aria-invalid={invalid("message") ? "true" : undefined}
            />
            <FieldError>{problem("message")}</FieldError>
          </Field>
        </Match>
      </Switch>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="text-destructive hover:text-destructive max-sm:justify-self-end"
        aria-label="Remove rule"
        onClick={props.onRemove}
      >
        <TrashIcon />
      </Button>
    </li>
  );
}
