import type { JSX } from "@solidjs/web";
import { createMemo, createStore, For, Show, snapshot } from "solid-js";
import { PlusIcon, TrashIcon, UsersThreeIcon } from "@/components/icons";
import { SettingsGroup } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  differs,
  type Problems,
  problemAt,
  problemsUnder,
  type SectionProps,
  SettingsForm,
  useSave,
} from "./shared.tsx";

// Who may do what: rules like `+emoji.add` or `-polls.*` for everyone and per
// role, the `permissions` section of the settings. The bot works out which
// rule decides; src/permissions/rules.ts says how.

type Role = SectionProps["setup"]["roles"][number];

/** The form's own copy, which it changes in place. */
type Draft = {
  everyone: string[];
  roles: Record<string, string[]>;
};

/** What a rule can name, with how the form shows it. */
interface Target {
  value: string;
  label: string;
}

const SIGN_ITEMS: Target[] = [
  { value: "+", label: "Allow" },
  { value: "-", label: "Deny" },
];

/** Every permission, each group like `emoji.*`, and `*`, in that order. */
function targetsOf(permissions: readonly string[]): Target[] {
  const groups = [...new Set(permissions.map((p) => p.slice(0, p.indexOf("."))))];
  return [
    ...permissions.map((p) => ({ value: p, label: p })),
    ...groups.map((g) => ({ value: `${g}.*`, label: `All of ${g} (${g}.*)` })),
    { value: "*", label: "Everything (*)" },
  ];
}

export function PermissionsSection(props: SectionProps) {
  const { save, busy, problems } = useSave("permissions");
  const [draft, setDraft] = createStore<Draft>(
    (d) => {
      d.everyone = [...props.settings.permissions.everyone];
      d.roles = Object.fromEntries(
        Object.entries(props.settings.permissions.roles).map(([id, rules]) => [id, [...rules]]),
      );
    },
    { everyone: [], roles: {} },
  );
  const targets = createMemo(() => targetsOf(props.setup.permissions));
  const roleById = createMemo(() => new Map(props.setup.roles.map((r) => [r.id, r])));
  const roleIds = createMemo(() => Object.keys(draft.roles));
  const unlisted = createMemo(() => props.setup.roles.filter((r) => draft.roles[r.id] === undefined));
  const unlistedItems = createMemo(() => unlisted().map((r) => ({ value: r.id, label: r.name })));

  // Problems shown next to a list or a rule; the card shows the rest.
  const shown = createMemo(() => {
    const paths = new Set<string>(["/permissions/everyone"]);
    draft.everyone.forEach((_, i) => paths.add(`/permissions/everyone/${i}`));
    for (const id of Object.keys(draft.roles)) {
      paths.add(`/permissions/roles/${id}`);
      draft.roles[id]?.forEach((_, i) => paths.add(`/permissions/roles/${id}/${i}`));
    }
    return paths;
  });

  const setEveryone = (everyone: string[]) =>
    setDraft((d) => {
      d.everyone = everyone;
    });
  const setRole = (id: string, rules: string[]) =>
    setDraft((d) => {
      d.roles[id] = rules;
    });
  const removeRole = (id: string) =>
    setDraft((d) => {
      d.roles = Object.fromEntries(Object.entries(d.roles).filter(([other]) => other !== id));
    });

  return (
    <SettingsForm
      dirty={differs(draft, props.settings.permissions)}
      busy={busy()}
      problems={problemsUnder(problems(), "/permissions").filter((problem) => {
        const at = problem.indexOf(": ");
        return at < 0 || !shown().has(problem.slice(0, at));
      })}
      onSave={() => save({ permissions: snapshot(draft) })}
      onReset={() =>
        setDraft((d) => {
          d.everyone = [...props.settings.permissions.everyone];
          d.roles = Object.fromEntries(
            Object.entries(props.settings.permissions.roles).map(([id, rules]) => [id, [...rules]]),
          );
        })
      }
    >
      <RuleList
        title={
          <span class="flex items-center gap-2">
            <UsersThreeIcon />
            Everyone
          </span>
        }
        path="/permissions/everyone"
        rules={draft.everyone}
        targets={targets()}
        problems={problems()}
        onChange={setEveryone}
      />
      <For each={roleIds()}>
        {(id) => (
          <RuleList
            title={<RoleName id={id} role={roleById().get(id)} />}
            path={`/permissions/roles/${id}`}
            rules={draft.roles[id] ?? []}
            targets={targets()}
            problems={problems()}
            onChange={(next) => setRole(id, next)}
            onRemove={() => removeRole(id)}
          />
        )}
      </For>
      <Show when={unlisted().length > 0}>
        {/* Always empty, so picking a role adds its list and the placeholder comes back. */}
        <Select items={unlistedItems()} value="" onValueChange={(id) => setRole(id, [])}>
          <SelectTrigger class="w-full sm:w-64" aria-label="Add rules for a role">
            <PlusIcon />
            <SelectValue placeholder="Add rules for a role" />
          </SelectTrigger>
          <SelectContent>
            <For each={unlisted()}>
              {(role) => (
                <SelectItem value={role.id} label={role.name}>
                  <RoleName id={role.id} role={role} />
                </SelectItem>
              )}
            </For>
          </SelectContent>
        </Select>
      </Show>
    </SettingsForm>
  );
}

function RoleName(props: { id: string; role: Role | undefined }) {
  return (
    <Show when={props.role} fallback={<span class="text-muted-foreground">Unknown role {props.id}</span>}>
      {(role) => (
        <span class="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            class="size-2.5 shrink-0 rounded-full bg-muted-foreground"
            // A role's own colour, which the theme can't know; 0 is none.
            style={role().color ? { "background-color": `#${role().color.toString(16).padStart(6, "0")}` } : undefined}
          />
          <span class="truncate">{role().name}</span>
        </span>
      )}
    </Show>
  );
}

/** The rules of everyone or of one role. */
function RuleList(props: {
  title: JSX.Element;
  /** Where the bot's problems with this list point, like `/permissions/everyone`. */
  path: string;
  rules: readonly string[];
  targets: readonly Target[];
  problems: Problems;
  onChange: (rules: string[]) => void;
  /** Removes the list, for a role's. */
  onRemove?: () => void;
}) {
  const targetValues = createMemo(() => new Set(props.targets.map((t) => t.value)));
  const used = createMemo(() => new Set(props.rules.map((r) => r.slice(1))));
  const free = createMemo(() => props.targets.filter((t) => !used().has(t.value)));
  const listProblem = () => problemAt(props.problems, props.path);
  const set = (i: number, rule: string) => props.onChange(props.rules.map((r, j) => (j === i ? rule : r)));

  return (
    <SettingsGroup
      title={props.title}
      action={
        props.onRemove ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => props.onRemove?.()}>
            <TrashIcon />
            Remove role
          </Button>
        ) : undefined
      }
    >
      <For each={props.rules} keyed={false}>
        {(rule, i) => {
          const sign = createMemo(() => (rule()[0] === "-" ? "-" : "+"));
          const target = createMemo(() => (rule()[0] === "+" || rule()[0] === "-" ? rule().slice(1) : rule()));
          const known = createMemo(() => targetValues().has(target()));
          const problem = createMemo(() => problemAt(props.problems, `${props.path}/${i}`));
          const options = createMemo(() => props.targets.filter((t) => t.value === target() || !used().has(t.value)));
          const optionItems = createMemo(() =>
            !known() && target() !== "" ? [{ value: target(), label: target() }, ...options()] : options(),
          );
          return (
            <div class="flex flex-col gap-1.5 px-4 py-2.5 sm:px-5">
              <div class="flex items-center gap-2">
                <Select items={optionItems()} value={target()} onValueChange={(next) => set(i, `${sign()}${next}`)}>
                  <SelectTrigger
                    class="min-w-0 flex-1"
                    aria-label="Permission"
                    aria-invalid={problem() ? "true" : undefined}
                  >
                    <SelectValue placeholder="Pick a permission" />
                  </SelectTrigger>
                  <SelectContent>
                    <Show when={!known() && target() !== ""}>
                      <SelectItem value={target()}>{target()}</SelectItem>
                    </Show>
                    <For each={options()}>{(option) => <SelectItem value={option.value}>{option.label}</SelectItem>}</For>
                  </SelectContent>
                </Select>
                <Select items={SIGN_ITEMS} value={sign()} onValueChange={(next) => set(i, `${next}${target()}`)}>
                  <SelectTrigger
                    class="w-24 shrink-0"
                    aria-label="Allow or deny"
                    aria-invalid={problem() ? "true" : undefined}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="+">Allow</SelectItem>
                    <SelectItem value="-">Deny</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="shrink-0"
                  aria-label="Remove rule"
                  onClick={() => props.onChange(props.rules.filter((_, j) => j !== i))}
                >
                  <TrashIcon />
                </Button>
              </div>
              <Show when={problem()}>
                <p role="alert" class="text-sm text-destructive">
                  {problem()}
                </p>
              </Show>
            </div>
          );
        }}
      </For>
      <div class="flex flex-col gap-1.5 px-2 py-1.5 sm:px-3">
        <Show when={listProblem()}>
          <p role="alert" class="px-2 text-sm text-destructive">
            {listProblem()}
          </p>
        </Show>
        <Button
          type="button"
          variant="ghost"
          class="self-start text-muted-foreground"
          disabled={free().length === 0}
          onClick={() => props.onChange([...props.rules, `+${free()[0]!.value}`])}
        >
          <PlusIcon />
          Add rule
        </Button>
      </div>
    </SettingsGroup>
  );
}
