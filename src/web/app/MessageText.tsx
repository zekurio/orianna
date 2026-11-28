import type { JSX } from "@solidjs/web";
import { children, createSignal, Show } from "solid-js";

// Message text as Fluxer shows it: mentions, custom emoji, links, bold, inline
// code and spoilers. Everything else stays as typed.

/** Names for the members and channels the text mentions, and pictures of its custom emoji, by ID. */
export interface Names {
  users: Readonly<Record<string, string>>;
  channels: Readonly<Record<string, string>>;
  emojis: Readonly<Record<string, string>>;
}

const TOKEN =
  /<@!?(\d+)>|<#(\d+)>|<(a?):(\w+):(\d+)>|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\|\|([^|]+)\|\||(https?:\/\/[^\s<>]+)/g;

export function MessageText(props: { text: string; names: Names }) {
  return <div class="wrap-anywhere whitespace-pre-wrap">{render(props.text, props.names)}</div>;
}

/** A mention of a member or channel, like Fluxer shows it. */
export const mention = "rounded bg-link/14 px-1 font-medium text-link";

/** A custom emoji in a line of text. */
export const inlineEmoji = "inline-block size-[1.25em] object-contain align-[-0.25em]";

function render(text: string, names: Names): JSX.Element[] {
  const out: JSX.Element[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [, user, channel, , emojiName, emojiId, code, bold, spoiler, link] = match;
    if (user) {
      out.push(
        <span class={mention}>
          @{names.users[user] ?? "unknown member"}
        </span>,
      );
    } else if (channel) {
      out.push(
        <span class={mention}>
          #{names.channels[channel] ?? "private channel"}
        </span>,
      );
    } else if (emojiId) {
      const url = names.emojis[emojiId];
      out.push(
        url ? (
          <img class={inlineEmoji} src={url} alt={`:${emojiName}:`} title={`:${emojiName}:`} />
        ) : (
          `:${emojiName}:`
        ),
      );
    } else if (code) {
      out.push(<code>{code}</code>);
    } else if (bold) {
      out.push(<strong>{render(bold, names)}</strong>);
    } else if (spoiler) {
      out.push(<Spoiler>{render(spoiler, names)}</Spoiler>);
    } else if (link) {
      out.push(
        <a href={link} target="_blank" rel="noreferrer noopener">
          {link}
        </a>,
      );
    }
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Spoiler(props: { children: JSX.Element }) {
  const content = children(() => props.children);
  const [shown, setShown] = createSignal(false);
  return (
    <Show
      when={shown()}
      fallback={
        <button
          type="button"
          class="rounded bg-border px-1 text-transparent"
          onClick={() => setShown(true)}
          aria-label="Show spoiler"
        >
          <span aria-hidden="true">{content()}</span>
        </button>
      }
    >
      <span class="rounded bg-border/50 px-1">{content()}</span>
    </Show>
  );
}
