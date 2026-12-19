import { createMemo, createStore, createUniqueId, For, Show, snapshot } from "solid-js";
import { EmojiPicker } from "@/components/EmojiPicker";
import { PlusIcon, TrashIcon } from "@/components/icons";
import { SettingRow, SettingsGroup } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { RoleMenuConfig, RoleMenusConfig } from "../../../config.ts";
import {
  differs,
  type Problems,
  problemAt,
  problemsUnder,
  type SectionProps,
  SettingsForm,
  useSave,
} from "./shared.tsx";

// Role menus: messages where members react to give themselves roles, the
// `roleMenus` section of the settings. The bot posts and updates them when
// the section changes. Optional keys stay out of the draft while they're
// empty, since the bot refuses empty descriptions.

type Menu = { name: string; title: string; description?: string; mode: "multi" | "single"; channelId?: string; options: Option[] };
type Option = { emoji: string; roleId: string; description?: string };
type Config = { channelId: string; menus: Menu[] };

/** A menu's channel when it uses the default one; Select can't take an empty value. */
const DEFAULT_CHANNEL = "default";

const MODE_ITEMS = [
  { value: "multi", label: "Any number of roles" },
  { value: "single", label: "One at a time" },
];

type SelectItemOption = { value: string; label: string };

/** A message can carry 30 different reactions. */
const MAX_OPTIONS = 30;

const ROOT = "/roleMenus";

const emptyOption = (): Option => ({ emoji: "", roleId: "" });
const emptyMenu = (): Menu => ({ name: "", title: "", mode: "multi", options: [emptyOption()] });

/** `value`, or no key at all while it's empty. */
function optional<K extends string>(key: K, value: string): { [P in K]?: string } {
  return (value === "" ? {} : { [key]: value }) as { [P in K]?: string };
}

/** The form's own copy of the saved menus, which it changes in place. */
const toOption = (option: RoleMenuConfig["options"][number]): Option => ({
  emoji: option.emoji,
  roleId: option.roleId,
  ...optional("description", option.description ?? ""),
});
const toMenu = (menu: RoleMenuConfig): Menu => ({
  name: menu.name,
  title: menu.title,
  mode: menu.mode,
  options: menu.options.map(toOption),
  ...optional("description", menu.description ?? ""),
  ...optional("channelId", menu.channelId ?? ""),
});
const toConfig = (config: RoleMenusConfig): Config => ({
  channelId: config.channelId,
  menus: config.menus.map(toMenu),
});

export function RoleMenusSection(props: SectionProps) {
  const saved = () => props.settings.roleMenus;
  const [draft, setDraft] = createStore<{ config: Config | undefined }>(
    (d) => {
      d.config = props.settings.roleMenus === undefined ? undefined : toConfig(props.settings.roleMenus);
    },
    { config: undefined },
  );
  const { save, busy, problems } = useSave("role menus");
  const id = createUniqueId();
  const roleItems = createMemo<SelectItemOption[]>(() =>
    props.setup.roles.map((r) => ({ value: r.id, label: `@${r.name}` })),
  );
  const roleIds = createMemo(() => new Set(props.setup.roles.map((r) => r.id)));

  const turn = (on: boolean) =>
    setDraft((d) => {
      const current = saved();
      d.config = on
        ? current === undefined
          ? { channelId: props.setup.channels[0]?.id ?? "", menus: [emptyMenu()] }
          : toConfig(current)
        : undefined;
    });
  const setMenu = (i: number, menu: Menu) =>
    setDraft((d) => {
      if (d.config) d.config.menus[i] = menu;
    });

  // The problems no field shows, like ones about a whole menu or option.
  const shownHere = (problem: string) =>
    /^\/roleMenus\/(channelId|menus\/\d+\/(name|title|description|mode|channelId|options|options\/\d+\/(emoji|roleId|description))): /.test(
      problem,
    );
  const rest = createMemo(() => problemsUnder(problems(), ROOT).filter((p) => !draft.config || !shownHere(p)));

  return (
    <SettingsForm
      dirty={differs(draft.config, saved())}
      busy={busy()}
      problems={rest()}
      onSave={() => save({ roleMenus: draft.config === undefined ? null : snapshot(draft.config) })}
      onReset={() =>
        setDraft((d) => {
          const current = saved();
          d.config = current === undefined ? undefined : toConfig(current);
        })
      }
    >
      <SettingsGroup title="Role menus">
        <SettingRow
          id={`${id}-on`}
          title="Post role menus"
          description="The bot's role has to be above the roles it gives."
          control={<Switch id={`${id}-on`} checked={draft.config !== undefined} onCheckedChange={turn} />}
        />
        <Show when={draft.config}>
          {(config) => (
            <SettingRow
              id={`${id}-channel`}
              title="Default channel"
              wide
              problem={problemAt(problems(), `${ROOT}/channelId`)}
              control={
                <ChannelSelect
                  id={`${id}-channel`}
                  value={config().channelId}
                  channels={props.setup.channels}
                  onChange={(channelId) =>
                    setDraft((d) => {
                      if (d.config) d.config.channelId = channelId;
                    })
                  }
                />
              }
            />
          )}
        </Show>
      </SettingsGroup>

      <Show when={draft.config}>
        {(config) => (
          <>
            <For each={config().menus} keyed={false}>
              {(menu, i) => (
                <MenuEditor
                  // By position: names change while they're typed.
                  menu={menu()}
                  at={`${ROOT}/menus/${i}`}
                  setup={props.setup}
                  roleItems={roleItems()}
                  roleIds={roleIds()}
                  problems={problems()}
                  onChange={(next) => setMenu(i, next)}
                  onRemove={() =>
                    setDraft((d) => {
                      if (d.config) d.config.menus.splice(i, 1);
                    })
                  }
                />
              )}
            </For>

            <Button
              type="button"
              variant="outline"
              class="self-start"
              onClick={() =>
                setDraft((d) => {
                  if (d.config) d.config.menus.push(emptyMenu());
                })
              }
            >
              <PlusIcon />
              Add menu
            </Button>
          </>
        )}
      </Show>
    </SettingsForm>
  );
}

function MenuEditor(props: {
  menu: Menu;
  /** Its path in the settings, like `/roleMenus/menus/0`. */
  at: string;
  setup: SectionProps["setup"];
  roleItems: SelectItemOption[];
  roleIds: ReadonlySet<string>;
  problems: Problems;
  onChange: (menu: Menu) => void;
  onRemove: () => void;
}) {
  const id = createUniqueId();
  const problem = (key: string) => problemAt(props.problems, `${props.at}/${key}`);
  const invalid = (key: string) => problem(key) !== undefined;
  const setOption = (j: number, option: Option) => props.onChange({ ...props.menu, options: props.menu.options.with(j, option) });
  const withoutDescription = () => {
    const { description: _description, ...rest } = props.menu;
    return rest;
  };
  const withoutChannel = () => {
    const { channelId: _channelId, ...rest } = props.menu;
    return rest;
  };

  return (
    <SettingsGroup
      title={props.menu.title || props.menu.name || "New menu"}
      action={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive"
          onClick={() => props.onRemove()}
        >
          <TrashIcon />
          Remove menu
        </Button>
      }
    >
      <SettingRow
        id={`${id}-name`}
        title="Name"
        wide
        description="Lowercase letters, digits and hyphens. Renaming reposts the menu."
        problem={problem("name")}
        control={
          <Input
            id={`${id}-name`}
            value={props.menu.name}
            onInput={(event) => {
              const next = event.currentTarget.value.toLowerCase();
              // The field shows what the draft took, even when that's what it had.
              event.currentTarget.value = next;
              props.onChange({ ...props.menu, name: next });
            }}
            placeholder="notifications"
            maxlength={32}
            autocomplete="off"
            spellcheck="false"
            aria-invalid={invalid("name") ? "true" : undefined}
            aria-describedby={`${id}-name-description`}
            class="w-full sm:w-56"
          />
        }
      />
      <SettingRow
        id={`${id}-title`}
        title="Title"
        wide
        problem={problem("title")}
        control={
          <Input
            id={`${id}-title`}
            value={props.menu.title}
            onInput={(event) => props.onChange({ ...props.menu, title: event.currentTarget.value })}
            placeholder="Notifications"
            maxlength={256}
            aria-invalid={invalid("title") ? "true" : undefined}
            class="w-full sm:w-56"
          />
        }
      />
      <SettingRow id={`${id}-description`} title="Description" description="Optional." problem={problem("description")}>
        <Textarea
          id={`${id}-description`}
          value={props.menu.description ?? ""}
          onInput={(event) =>
            props.onChange({ ...withoutDescription(), ...optional("description", event.currentTarget.value) })
          }
          placeholder="Pick what you'd like to be pinged for."
          maxlength={1000}
          aria-invalid={invalid("description") ? "true" : undefined}
          aria-describedby={`${id}-description-description`}
        />
      </SettingRow>
      <SettingRow
        id={`${id}-mode`}
        title="Members can take"
        wide
        problem={problem("mode")}
        control={
          <Select
            items={MODE_ITEMS}
            value={props.menu.mode}
            onValueChange={(mode) => props.onChange({ ...props.menu, mode: mode as Menu["mode"] })}
          >
            <SelectTrigger id={`${id}-mode`} class="w-full sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="multi">Any number of roles</SelectItem>
              <SelectItem value="single">One at a time</SelectItem>
            </SelectContent>
          </Select>
        }
      />
      <SettingRow
        id={`${id}-channel`}
        title="Channel"
        wide
        problem={problem("channelId")}
        control={
          <ChannelSelect
            id={`${id}-channel`}
            value={props.menu.channelId ?? DEFAULT_CHANNEL}
            channels={props.setup.channels}
            withDefault
            onChange={(channelId) =>
              props.onChange(channelId === DEFAULT_CHANNEL ? withoutChannel() : { ...props.menu, channelId })
            }
          />
        }
      />
      <SettingRow title="Roles" problem={problem("options")}>
        <ul class="flex flex-col gap-3">
          <For each={props.menu.options} keyed={false}>
            {(option, j) => (
              <OptionRow
                option={option()}
                at={`${props.at}/options/${j}`}
                setup={props.setup}
                roleItems={props.roleItems}
                roleIds={props.roleIds}
                problems={props.problems}
                onChange={(next) => setOption(j, next)}
                onRemove={() => props.onChange({ ...props.menu, options: props.menu.options.filter((_, k) => k !== j) })}
              />
            )}
          </For>
        </ul>
        <Button
          type="button"
          variant="ghost"
          class="-ml-2.5 self-start text-muted-foreground"
          disabled={props.menu.options.length >= MAX_OPTIONS}
          onClick={() => props.onChange({ ...props.menu, options: [...props.menu.options, emptyOption()] })}
        >
          <PlusIcon />
          Add role
        </Button>
      </SettingRow>
    </SettingsGroup>
  );
}

function OptionRow(props: {
  option: Option;
  at: string;
  setup: SectionProps["setup"];
  roleItems: SelectItemOption[];
  roleIds: ReadonlySet<string>;
  problems: Problems;
  onChange: (option: Option) => void;
  onRemove: () => void;
}) {
  const id = createUniqueId();
  const problem = (key: string) => problemAt(props.problems, `${props.at}/${key}`);
  const invalid = (key: string) => problem(key) !== undefined;
  const known = () => props.roleIds.has(props.option.roleId);
  const items = createMemo<SelectItemOption[]>(() =>
    !known() && props.option.roleId !== ""
      ? [{ value: props.option.roleId, label: "Unknown role" }, ...props.roleItems]
      : props.roleItems,
  );

  return (
    <li class="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start">
      <Field data-invalid={invalid("emoji") ? true : undefined}>
        <FieldLabel for={`${id}-emoji`} class="sm:sr-only">
          Emoji
        </FieldLabel>
        <EmojiPicker
          id={`${id}-emoji`}
          aria-invalid={invalid("emoji") ? "true" : undefined}
          value={props.option.emoji}
          server={props.setup.emojis}
          onChange={(emoji) => props.onChange({ ...props.option, emoji })}
        />
        <FieldError>{problem("emoji")}</FieldError>
      </Field>

      <Field data-invalid={invalid("roleId") ? true : undefined}>
        <FieldLabel for={`${id}-role`} class="sm:sr-only">
          Role
        </FieldLabel>
        <Select
          items={items()}
          value={props.option.roleId}
          onValueChange={(roleId) => props.onChange({ ...props.option, roleId })}
        >
          <SelectTrigger id={`${id}-role`} class="w-full" aria-invalid={invalid("roleId") ? "true" : undefined}>
            <SelectValue placeholder="Pick a role" />
          </SelectTrigger>
          <SelectContent>
            <Show when={!known() && props.option.roleId !== ""}>
              <SelectItem value={props.option.roleId}>Unknown role</SelectItem>
            </Show>
            <For each={props.setup.roles}>
              {(role) => <SelectItem value={role.id}>@{role.name}</SelectItem>}
            </For>
          </SelectContent>
        </Select>
        <FieldError>{problem("roleId")}</FieldError>
      </Field>

      <Field data-invalid={invalid("description") ? true : undefined}>
        <FieldLabel for={`${id}-description`} class="sm:sr-only">
          Description
        </FieldLabel>
        <Input
          id={`${id}-description`}
          value={props.option.description ?? ""}
          onInput={(event) => {
            const { description: _description, ...withoutDescription } = props.option;
            props.onChange({ ...withoutDescription, ...optional("description", event.currentTarget.value) });
          }}
          placeholder="Optional, shown after the role"
          maxlength={100}
          aria-invalid={invalid("description") ? "true" : undefined}
        />
        <FieldError>{problem("description")}</FieldError>
      </Field>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="text-destructive hover:text-destructive max-sm:justify-self-end"
        aria-label="Remove role"
        onClick={() => props.onRemove()}
      >
        <TrashIcon />
      </Button>
    </li>
  );
}

function ChannelSelect(props: {
  id: string;
  value: string;
  channels: SectionProps["setup"]["channels"];
  /** Offer the section's default channel, as {@link DEFAULT_CHANNEL}. */
  withDefault?: boolean;
  onChange: (channelId: string) => void;
}) {
  const known = () => props.value === DEFAULT_CHANNEL || props.channels.some((c) => c.id === props.value);
  const items = createMemo<SelectItemOption[]>(() => {
    const list: SelectItemOption[] = [];
    if (props.withDefault) list.push({ value: DEFAULT_CHANNEL, label: "Default channel" });
    if (!known() && props.value !== "") list.push({ value: props.value, label: "A channel you can't see" });
    for (const channel of props.channels) list.push({ value: channel.id, label: `#${channel.name}` });
    return list;
  });
  return (
    <Select items={items()} value={props.value} onValueChange={(channelId) => props.onChange(channelId)}>
      <SelectTrigger id={props.id} class="w-full sm:w-56">
        <SelectValue placeholder="Pick a channel" />
      </SelectTrigger>
      <SelectContent>
        <Show when={props.withDefault}>
          <SelectItem value={DEFAULT_CHANNEL}>Default channel</SelectItem>
        </Show>
        <Show when={!known() && props.value !== ""}>
          <SelectItem value={props.value}>A channel you can't see</SelectItem>
        </Show>
        <For each={props.channels}>{(channel) => <SelectItem value={channel.id}>#{channel.name}</SelectItem>}</For>
      </SelectContent>
    </Select>
  );
}
