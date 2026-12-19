import { createMemo, createStore, createUniqueId, For, Show, snapshot } from "solid-js";
import { cn } from "cn";
import { SettingRow, SettingsGroup } from "@/components/settings";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  differs,
  numberValue,
  type Problems,
  problemAt,
  problemsUnder,
  type SectionProps,
  type Settings,
  SettingsForm,
  useSave,
} from "./shared.tsx";

// Emoji and sticker proposals, which share the polls channel, and the polls
// members start with `!poll`. A section that's missing turns its feature off.

type Proposal = NonNullable<Settings["emoji"]>;
type Polls = NonNullable<Settings["polls"]>;

/** The defaults the settings schema fills in, for a feature that's turned on. */
const PROPOSAL_DEFAULTS: Proposal = { votingHours: 48, maxOpenPerUser: 3, maxImageBytes: 524288, threshold: 1 };
const POLLS_DEFAULTS: Polls = { defaultHours: 24, maxHours: 0, maxOpenPerUser: 5 };

/** Leaves the polls channel unset. */
const NO_CHANNEL = "none";

/** The fields shown for a proposal kind and for polls, so their problems aren't listed twice. */
const PROPOSAL_FIELDS = ["votingHours", "maxOpenPerUser", "maxImageBytes", "threshold"];
const POLLS_FIELDS = ["defaultHours", "maxHours", "maxOpenPerUser"];

const unshown = (problems: Problems, path: string, fields: readonly string[]) =>
  problemsUnder(problems, path).filter((p) => !fields.some((key) => p.startsWith(`${path}/${key}: `)));

export function ProposalsSection(props: SectionProps) {
  const { save, busy, problems } = useSave("proposals and polls");
  const saved = () => ({
    pollsChannelId: props.settings.pollsChannelId,
    emoji: props.settings.emoji,
    sticker: props.settings.sticker,
    polls: props.settings.polls,
  });
  const [draft, setDraft] = createStore<{
    pollsChannelId: string | undefined;
    emoji: Proposal | undefined;
    sticker: Proposal | undefined;
    polls: Polls | undefined;
  }>(
    (d) => {
      // Copies, since the draft is edited in place and these are the loaded settings.
      d.pollsChannelId = props.settings.pollsChannelId;
      d.emoji = structuredClone(props.settings.emoji);
      d.sticker = structuredClone(props.settings.sticker);
      d.polls = structuredClone(props.settings.polls);
    },
    { pollsChannelId: undefined, emoji: undefined, sticker: undefined, polls: undefined },
  );
  const id = createUniqueId();

  const needsChannel = createMemo(
    () => (draft.emoji !== undefined || draft.sticker !== undefined) && !draft.pollsChannelId,
  );
  const channelProblem = createMemo(() =>
    needsChannel() ? "Proposals need a channel to vote in." : problemAt(problems(), "/pollsChannelId"),
  );
  const invalid = createMemo(
    () =>
      needsChannel() ||
      [draft.emoji, draft.sticker].some((proposal) => proposal !== undefined && proposalProblems(proposal).length > 0) ||
      (draft.polls !== undefined && pollsProblems(draft.polls).length > 0),
  );
  const known = createMemo(() => new Set(props.setup.channels.map((c) => c.id)));
  const channelItems = createMemo(() => {
    const list = [{ value: NO_CHANNEL, label: "None" }];
    const channelId = draft.pollsChannelId;
    if (channelId && !known().has(channelId)) {
      list.push({ value: channelId, label: "A channel the bot can't see" });
    }
    for (const channel of props.setup.channels) {
      list.push({ value: channel.id, label: `#${channel.name}` });
    }
    return list;
  });

  return (
    <SettingsForm
      dirty={differs(draft, saved())}
      busy={busy()}
      problems={[
        ...unshown(problems(), "/emoji", PROPOSAL_FIELDS),
        ...unshown(problems(), "/sticker", PROPOSAL_FIELDS),
        ...unshown(problems(), "/polls", POLLS_FIELDS),
      ]}
      onSave={() => {
        if (invalid()) return;
        save({
          pollsChannelId: draft.pollsChannelId ?? null,
          emoji: draft.emoji === undefined ? null : snapshot(draft.emoji),
          sticker: draft.sticker === undefined ? null : snapshot(draft.sticker),
          polls: draft.polls === undefined ? null : snapshot(draft.polls),
        });
      }}
      onReset={() =>
        setDraft((d) => {
          d.pollsChannelId = props.settings.pollsChannelId;
          d.emoji = props.settings.emoji;
          d.sticker = props.settings.sticker;
          d.polls = props.settings.polls;
        })
      }
    >
      <SettingsGroup title="Voting">
        <SettingRow
          id={`${id}-channel`}
          title="Polls channel"
          wide
          problem={channelProblem()}
          control={
            <Select
              items={channelItems()}
              value={draft.pollsChannelId ?? NO_CHANNEL}
              onValueChange={(value) =>
                setDraft((d) => {
                  d.pollsChannelId = value === NO_CHANNEL ? undefined : value;
                })
              }
            >
              <SelectTrigger
                id={`${id}-channel`}
                class="w-full sm:w-56"
                aria-invalid={channelProblem() ? "true" : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_CHANNEL}>None</SelectItem>
                <Show when={draft.pollsChannelId}>
                  {(channelId) => (
                    <Show when={!known().has(channelId())}>
                      <SelectItem value={channelId()}>A channel the bot can't see</SelectItem>
                    </Show>
                  )}
                </Show>
                <For each={props.setup.channels}>
                  {(channel) => <SelectItem value={channel.id}>#{channel.name}</SelectItem>}
                </For>
              </SelectContent>
            </Select>
          }
        />
      </SettingsGroup>

      <ProposalGroup
        title="Emoji proposals"
        label="Members can propose emoji"
        path="/emoji"
        value={draft.emoji}
        problems={problems()}
        onChange={(emoji) =>
          setDraft((d) => {
            d.emoji = emoji;
          })
        }
      />
      <ProposalGroup
        title="Sticker proposals"
        label="Members can propose stickers"
        path="/sticker"
        value={draft.sticker}
        problems={problems()}
        onChange={(sticker) =>
          setDraft((d) => {
            d.sticker = sticker;
          })
        }
      />
      <PollsGroup
        value={draft.polls}
        problems={problems()}
        onChange={(polls) =>
          setDraft((d) => {
            d.polls = polls;
          })
        }
      />
    </SettingsForm>
  );
}

/** What's wrong with a proposal kind's numbers, before the bot sees them. */
function proposalProblems(p: Proposal): string[] {
  return [
    !(p.votingHours > 0) && "votingHours",
    !(Number.isInteger(p.maxOpenPerUser) && p.maxOpenPerUser >= 0) && "maxOpenPerUser",
    !(Number.isInteger(p.maxImageBytes) && p.maxImageBytes >= 1024) && "maxImageBytes",
    !(p.threshold > 0 && p.threshold <= 1) && "threshold",
  ].filter((key): key is string => key !== false);
}

function pollsProblems(p: Polls): string[] {
  return [
    !(p.defaultHours > 0 && (p.maxHours <= 0 || p.defaultHours <= p.maxHours)) && "defaultHours",
    !(p.maxHours >= 0) && "maxHours",
    !(Number.isInteger(p.maxOpenPerUser) && p.maxOpenPerUser >= 0) && "maxOpenPerUser",
  ].filter((key): key is string => key !== false);
}

function ProposalGroup(props: {
  title: string;
  label: string;
  path: string;
  value: Proposal | undefined;
  problems: Problems;
  onChange: (value: Proposal | undefined) => void;
}) {
  const id = createUniqueId();
  const local = createMemo(() => (props.value ? proposalProblems(props.value) : []));
  const problem = (key: string, message: string) =>
    local().includes(key) ? message : problemAt(props.problems, `${props.path}/${key}`);
  const set = (change: Partial<Proposal>) => {
    if (props.value) props.onChange({ ...props.value, ...change });
  };

  return (
    <SettingsGroup title={props.title}>
      <SettingRow
        id={`${id}-on`}
        title={props.label}
        control={
          <Switch
            id={`${id}-on`}
            checked={props.value !== undefined}
            onCheckedChange={(on) => props.onChange(on ? PROPOSAL_DEFAULTS : undefined)}
          />
        }
      />
      <Show when={props.value}>
        {(value) => (
          <>
            <NumberRow
              id={`${id}-hours`}
              title="Voting time"
              unit="hours"
              value={value().votingHours}
              min={1}
              onChange={(votingHours) => set({ votingHours })}
              problem={problem("votingHours", "More than 0 hours.")}
            />
            <NumberRow
              id={`${id}-open`}
              title="Open proposals per member"
              description="0 for no limit."
              value={value().maxOpenPerUser}
              min={0}
              onChange={(maxOpenPerUser) => set({ maxOpenPerUser })}
              problem={problem("maxOpenPerUser", "A whole number, 0 or more.")}
            />
            <NumberRow
              id={`${id}-size`}
              title="Largest upload"
              description="The instance's limit, 512 KiB by default."
              unit="KiB"
              value={value().maxImageBytes / 1024}
              min={1}
              onChange={(kib) => set({ maxImageBytes: Math.round(kib * 1024) })}
              problem={problem("maxImageBytes", "1 KiB or more.")}
            />
            <NumberRow
              id={`${id}-threshold`}
              title="Votes needed"
              description="Of members who can see the polls channel. It also needs more ✅ than ❌."
              unit="%"
              value={Math.round(value().threshold * 1000) / 10}
              min={1}
              max={100}
              onChange={(percent) => set({ threshold: percent / 100 })}
              problem={problem("threshold", "More than 0 and at most 100 percent.")}
            />
          </>
        )}
      </Show>
    </SettingsGroup>
  );
}

function PollsGroup(props: {
  value: Polls | undefined;
  problems: Problems;
  onChange: (value: Polls | undefined) => void;
}) {
  const id = createUniqueId();
  const local = createMemo(() => (props.value ? pollsProblems(props.value) : []));
  const problem = (key: string, message: string) =>
    local().includes(key) ? message : problemAt(props.problems, `/polls/${key}`);
  const set = (change: Partial<Polls>) => {
    if (props.value) props.onChange({ ...props.value, ...change });
  };

  return (
    <SettingsGroup title="Polls">
      <SettingRow
        id={`${id}-on`}
        title="Members can start polls"
        control={
          <Switch
            id={`${id}-on`}
            checked={props.value !== undefined}
            onCheckedChange={(on) => props.onChange(on ? POLLS_DEFAULTS : undefined)}
          />
        }
      />
      <Show when={props.value}>
        {(value) => (
          <>
            <NumberRow
              id={`${id}-hours`}
              title="Default length"
              description="For polls started without one."
              unit="hours"
              value={value().defaultHours}
              min={1}
              onChange={(defaultHours) => set({ defaultHours })}
              problem={problem(
                "defaultHours",
                value().maxHours > 0
                  ? `More than 0 and at most ${value().maxHours} hours.`
                  : "More than 0 hours.",
              )}
            />
            <NumberRow
              id={`${id}-max-hours`}
              title="Longest poll"
              description="0 for no limit."
              unit="hours"
              value={value().maxHours}
              min={0}
              onChange={(maxHours) => set({ maxHours })}
              problem={problem("maxHours", "0 hours or more.")}
            />
            <NumberRow
              id={`${id}-open`}
              title="Open polls per member"
              description="0 for no limit."
              value={value().maxOpenPerUser}
              min={0}
              onChange={(maxOpenPerUser) => set({ maxOpenPerUser })}
              problem={problem("maxOpenPerUser", "A whole number, 0 or more.")}
            />
          </>
        )}
      </Show>
    </SettingsGroup>
  );
}

function NumberRow(props: {
  id: string;
  title: string;
  description?: string;
  unit?: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  problem: string | undefined;
}) {
  const field = () => ({
    id: props.id,
    type: "number" as const,
    inputmode: "decimal" as const,
    min: props.min,
    max: props.max,
    value: numberValue(props.value),
    onInput: (event: InputEvent) => props.onChange((event.currentTarget as HTMLInputElement).valueAsNumber),
    "aria-invalid": props.problem ? ("true" as const) : undefined,
    "aria-describedby": `${props.id}-description`,
  });
  // Without the spinner buttons, which crowd the number in a field this narrow.
  const inputClass = "text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none";
  return (
    <SettingRow
      id={props.id}
      title={props.title}
      description={props.description}
      problem={props.problem}
      control={
        props.unit ? (
          <InputGroup class="w-32">
            <InputGroupInput {...field()} class={inputClass} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{props.unit}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        ) : (
          <Input {...field()} class={cn("w-32", inputClass)} />
        )
      }
    />
  );
}
