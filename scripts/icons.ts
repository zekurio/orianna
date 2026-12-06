// `bun run icons`: writes src/web/app/components/icons.tsx, the Phosphor
// icons the app draws, as Solid components carrying only the paths of the
// weights it uses. Phosphor has no package for Solid 2, so the paths come
// from @phosphor-icons/core's SVGs. Add an icon to ICONS and run this again.

/** Kebab-case Phosphor names. */
const ICONS = [
  "arrow-clockwise",
  "arrow-counter-clockwise",
  "book-open-text",
  "caret-down",
  "caret-right",
  "caret-up",
  "caret-up-down",
  "check",
  "check-circle",
  "check-square",
  "clock-counter-clockwise",
  "dots-three",
  "download-simple",
  "floppy-disk",
  "gear-six",
  "headphones",
  "info",
  "key",
  "list-checks",
  "magnifying-glass",
  "magnifying-glass-minus",
  "magnifying-glass-plus",
  "music-notes",
  "pencil-simple",
  "play",
  "plus",
  "prohibit",
  "repeat",
  "shield-star",
  "sign-in",
  "sign-out",
  "smiley",
  "speaker-high",
  "speaker-slash",
  "spinner",
  "stop",
  "thumbs-up",
  "trash",
  "upload-simple",
  "user-circle",
  "users-three",
  "warning",
  "warning-circle",
  "waveform",
  "x",
  "x-circle",
];

/** Icons that also come filled, like the current tab's (Header.tsx). */
const FILLED = new Set(["book-open-text", "shield-star", "speaker-high", "thumbs-up"]);

const root = `${import.meta.dir}/..`;
const assets = `${root}/node_modules/@phosphor-icons/core/assets`;

async function paths(name: string, weight: "bold" | "fill"): Promise<string> {
  const svg = await Bun.file(`${assets}/${weight}/${name}-${weight}.svg`).text();
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1];
  if (!inner) throw new Error(`${name} (${weight}): no SVG body`);
  return inner.trim();
}

const pascal = (name: string) => name.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase());

let out = `// Written by scripts/icons.ts from @phosphor-icons/core; run \`bun run icons\` after changing it.
import type { JSX } from "@solidjs/web";

export interface IconProps {
  /** Bold, or filled where the icon has it. */
  weight?: "bold" | "fill";
  /** Defaults to 1.25em, the size of the text beside it. */
  size?: string | number;
  class?: JSX.SVGAttributes<SVGSVGElement>["class"];
}

export type Icon = (props: IconProps) => JSX.Element;

/** Icons only ever decorate a label, so they're hidden from screen readers. */
function icon(bold: string, fill?: string): Icon {
  return (props) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      fill="currentColor"
      width={props.size ?? "1.25em"}
      height={props.size ?? "1.25em"}
      aria-hidden="true"
      class={props.class}
      innerHTML={props.weight === "fill" && fill ? fill : bold}
    />
  );
}
`;

for (const name of ICONS) {
  const bold = JSON.stringify(await paths(name, "bold"));
  const fill = FILLED.has(name) ? `, ${JSON.stringify(await paths(name, "fill"))}` : "";
  out += `\nexport const ${pascal(name)}Icon = icon(${bold}${fill});`;
}

await Bun.write(`${root}/src/web/app/components/icons.tsx`, `${out}\n`);
