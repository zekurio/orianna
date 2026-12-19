import { createMemo, createStore, createUniqueId, For, Show } from "solid-js";
import { XIcon } from "@/components/icons";
import { SettingRow, SettingsGroup } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { differs, problemAt, problemsUnder, type SectionProps, SettingsForm, useSave } from "./shared.tsx";

// How members give the bot commands: the prefix, and the channels it takes
// them in.

const CHANNELS = "/commandChannels";

export function GeneralSection(props: SectionProps) {
  const { save, busy, problems } = useSave("the general settings");
  const saved = () => ({ prefix: props.settings.prefix, commandChannels: props.settings.commandChannels });
  const [draft, setDraft] = createStore<{ prefix: string; commandChannels: string[] }>(
    (d) => {
      d.prefix = props.settings.prefix;
      d.commandChannels = [...props.settings.commandChannels];
    },
    { prefix: "", commandChannels: [] },
  );
  const id = createUniqueId();
  const names = createMemo(() => new Map(props.setup.channels.map((c) => [c.id, c.name])));
  const addable = createMemo(() => props.setup.channels.filter((c) => !draft.commandChannels.includes(c.id)));
  const addableItems = createMemo(() => addable().map((c) => ({ value: c.id, label: `#${c.name}` })));
  const prefixProblem = createMemo(() =>
    draft.prefix.trim() === "" ? "The prefix can't be empty." : problemAt(problems(), "/prefix"),
  );
  const channelProblems = createMemo(() =>
    draft.commandChannels.flatMap((channelId, i) => {
      const problem = problemAt(problems(), `${CHANNELS}/${i}`);
      return problem ? [`#${names().get(channelId) ?? channelId}: ${problem}`] : [];
    }),
  );
  const labelOf = (channelId: string) => {
    const name = names().get(channelId);
    return name === undefined ? `Unknown channel ${channelId}` : `#${name}`;
  };

  return (
    <SettingsForm
      dirty={differs(draft, saved())}
      busy={busy()}
      problems={[
        ...problemsUnder(problems(), "/prefix").filter((p) => !p.startsWith("/prefix: ")),
        ...problemsUnder(problems(), CHANNELS).filter((p) => !/^\/commandChannels\/\d+: /.test(p)),
      ]}
      onSave={() => {
        if (draft.prefix.trim() !== "") {
          save({ prefix: draft.prefix.trim(), commandChannels: [...draft.commandChannels] });
        }
      }}
      onReset={() => {
        setDraft((d) => {
          d.prefix = props.settings.prefix;
          d.commandChannels = [...props.settings.commandChannels];
        });
      }}
    >
      <SettingsGroup title="Commands">
        <SettingRow
          id={`${id}-prefix`}
          title="Prefix"
          problem={prefixProblem()}
          control={
            <Input
              id={`${id}-prefix`}
              value={draft.prefix}
              onInput={(event) => setDraft((d) => {
                d.prefix = event.currentTarget.value;
              })}
              autocomplete="off"
              spellcheck="false"
              aria-invalid={prefixProblem() ? "true" : undefined}
              aria-describedby={`${id}-prefix-description`}
              class="w-32 font-mono"
            />
          }
        />
        <SettingRow
          id={`${id}-channels`}
          title="Command channels"
          wide
          description={draft.commandChannels.length === 0 ? "All channels" : undefined}
          problem={channelProblems().join("\n") || undefined}
          control={
            // Always empty, so picking a channel adds it and the placeholder comes back.
            <Select
              items={addableItems()}
              value=""
              onValueChange={(channelId) => setDraft((d) => {
                d.commandChannels.push(channelId);
              })}
              disabled={addable().length === 0}
            >
              <SelectTrigger id={`${id}-channels`} class="w-full sm:w-56">
                <SelectValue placeholder="Add a channel" />
              </SelectTrigger>
              <SelectContent>
                <For each={addable()}>{(channel) => <SelectItem value={channel.id}>#{channel.name}</SelectItem>}</For>
              </SelectContent>
            </Select>
          }
        >
          <Show when={draft.commandChannels.length > 0}>
            <ul class="flex flex-wrap gap-2">
              <For each={draft.commandChannels}>
                {(channelId, i) => (
                  <li class="flex h-8 items-center gap-1 rounded-lg border bg-background pr-1 pl-2.5 text-sm">
                    {labelOf(channelId)}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${labelOf(channelId)}`}
                      onClick={() => setDraft((d) => {
                        d.commandChannels.splice(i(), 1);
                      })}
                    >
                      <XIcon />
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </SettingRow>
      </SettingsGroup>
    </SettingsForm>
  );
}
