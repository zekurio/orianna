import type { BunPlugin } from "bun";
import { transform } from "@solidjs/compiler";

// Bun compiles JSX for React only, so this hands the web app's .tsx files to
// Solid's compiler, which turns their JSX into DOM templates and leaves the
// TypeScript for Bun. bunfig.toml loads it for `bun --watch`, and
// scripts/build.ts for the compiled bot. @ui-sdk/solid ships compiled
// already, under its default export condition.

export function transformSolid(source: string, filename: string): string {
  return transform(source, {
    filename,
    generate: "dom",
    moduleName: "@solidjs/web",
    dev: process.env.NODE_ENV !== "production",
  }).code;
}

const solid: BunPlugin = {
  name: "solid",
  setup(build) {
    build.onLoad({ filter: /[\\/]src[\\/]web[\\/]app[\\/].*\.tsx$/ }, async ({ path }) => ({
      contents: transformSolid(await Bun.file(path).text(), path),
      loader: "ts",
    }));
  },
};

export default solid;
