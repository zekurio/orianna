import { Data, Effect } from "effect";
import type { Attachment, OptionSpec, OptionValue } from "./command.ts";

/** A user-facing problem with the arguments; the router replies with usage. */
export class ArgumentError extends Data.TaggedError("ArgumentError")<{ readonly message: string }> {}

const wrong = (message: string) => Effect.fail(new ArgumentError({ message }));

const FIRST_WORD = /^\s*(\S+)/;
const INTEGER_RE = /^-?\d+$/;
const LINK_RE = /^<?(https?:\/\/[^\s<>]+)>?$/i;

/** Splits off the first word. Returns null when the input is blank. */
export function nextWord(input: string): { word: string; rest: string } | null {
  const match = FIRST_WORD.exec(input);
  if (!match) return null;
  return { word: match[1]!, rest: input.slice(match[0].length) };
}

/**
 * Opens or closes a quoted value. Phones turn `"` into curly or
 * language-specific quotes, so any double quote counts. Single quotes don't,
 * for values like `"Let's go"`.
 */
function isQuoteCode(code: number): boolean {
  return (
    code === 0x22 ||
    code === 0x201c ||
    code === 0x201d ||
    code === 0x201e ||
    code === 0x201f ||
    code === 0xab ||
    code === 0xbb
  );
}

function isSpaceCode(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x0b && code <= 0x0c) || code === 0xa0;
}

/** A word of the input, or a quoted value; `start` and `end` index the input. */
interface Token {
  text: string;
  quoted: boolean;
  /** A quote that runs to the end of the input. */
  unclosed: boolean;
  start: number;
  end: number;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  const len = input.length;
  let i = 0;
  while (i < len) {
    const code = input.charCodeAt(i);
    if (isSpaceCode(code) || (code > 0x7f && /\s/.test(input[i]!))) {
      i++;
      continue;
    }
    if (isQuoteCode(code)) {
      let j = i + 1;
      while (j < len && !isQuoteCode(input.charCodeAt(j))) j++;
      const unclosed = j === len;
      tokens.push({
        text: input.slice(i + 1, j),
        quoted: true,
        unclosed,
        start: i,
        end: unclosed ? len : j + 1,
      });
      i = j + 1;
      continue;
    }
    let j = i + 1;
    while (j < len) {
      const c = input.charCodeAt(j);
      if (isSpaceCode(c) || (c > 0x7f && /\s/.test(input[j]!))) break;
      j++;
    }
    tokens.push({ text: input.slice(i, j), quoted: false, unclosed: false, start: i, end: j });
    i = j;
  }
  return tokens;
}

/**
 * Parses prefix-command input against option specs, all by position, the way
 * chat bots took arguments before slash commands. A value with spaces goes in
 * quotes; an empty pair of quotes leaves an optional value out, to get to the
 * ones after it. A `rest` option takes the remaining text as typed, quotes
 * included. Attachment options take the message's attachments in order, then
 * links from the input wherever they are, so a file can be linked instead of
 * attached; a quoted link stays text.
 */
export function parseOptions(
  specs: readonly OptionSpec[],
  input: string,
  attachments: readonly Attachment[],
): Effect.Effect<Record<string, OptionValue>, ArgumentError> {
  const options: Record<string, OptionValue> = {};
  const tokens = tokenize(input);

  let attachmentSpecs = 0;
  for (let i = 0; i < specs.length; i++) {
    if (specs[i]!.type === "attachment") attachmentSpecs++;
  }
  let wanted = attachmentSpecs - attachments.length;
  let links: Attachment[] | undefined;
  let taken: Set<Token> | undefined;
  let words: readonly Token[] = tokens;
  if (wanted > 0 && tokens.length > 0) {
    links = [];
    taken = new Set<Token>();
    for (let i = 0; i < tokens.length && wanted > 0; i++) {
      const token = tokens[i]!;
      const link = token.quoted ? undefined : linkOf(token.text);
      if (!link) continue;
      links.push(link);
      taken.add(token);
      wanted--;
    }
    if (taken.size > 0) words = tokens.filter((t) => !taken!.has(t));
    else taken = undefined;
  }
  let next = 0;
  let nextAttachment = 0;
  let nextLink = 0;

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    if (spec.type === "attachment") {
      const file = attachments[nextAttachment++] ?? links?.[nextLink++];
      if (file?.linked && spec.attachedOnly) return wrong(`attach ${spec.name} to the message; links aren't taken`);
      if (file) options[spec.name] = file;
      else if (spec.required !== false) return wrong(`missing ${spec.name}`);
      continue;
    }

    if (spec.rest) {
      const first = words[next];
      next = words.length;
      const text = first ? (taken ? textFrom(input, first.start, taken) : input.slice(first.start)).trim() : "";
      if (text) options[spec.name] = text;
      else if (spec.required !== false) return wrong(`missing ${spec.name}`);
      continue;
    }

    const token = words[next++];
    if (!token || (token.quoted && token.text === "")) {
      if (spec.required !== false) return wrong(`missing ${spec.name}`);
      continue;
    }
    if (token.unclosed) return wrong("one of the quotes isn't closed");
    if (spec.type === "integer") {
      if (!INTEGER_RE.test(token.text)) return wrong(`${spec.name} must be a whole number`);
      options[spec.name] = Number(token.text);
    } else {
      options[spec.name] = token.text;
    }
  }

  const extra = words[next];
  if (extra) return wrong(`unexpected argument: ${extra.text}`);
  return Effect.succeed(options);
}

/** The input from `start` on as typed, without the links attachments took. */
function textFrom(input: string, start: number, taken: ReadonlySet<Token>): string {
  let text = "";
  let at = start;
  for (const token of taken) {
    if (token.start < start) continue;
    text += input.slice(at, token.start);
    at = token.end;
  }
  return text + input.slice(at);
}

/**
 * A word that is an http(s) link, optionally in `<...>` to suppress the embed.
 * Only http(s) is recognised, so nothing like `file://` ever reaches `fetch`.
 */
function linkOf(word: string): Attachment | undefined {
  const url = LINK_RE.exec(word)?.[1];
  if (!url || !URL.canParse(url)) return undefined;
  const { pathname, hostname } = new URL(url);
  const filename = pathname.split("/").at(-1) || hostname;
  return { url, filename, contentType: null, size: null, linked: true };
}
