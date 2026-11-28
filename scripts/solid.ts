import type { BunPlugin } from "bun";
import { transform } from "@solidjs/compiler";

// Bun compiles JSX for React only, so this hands the web app's .tsx files to
// Solid's compiler, which turns their JSX into DOM templates and leaves the
// TypeScript for Bun. bunfig.toml loads it for `bun --watch`, and
// scripts/build.ts for the compiled bot. @ui-sdk/solid ships compiled
// already, under its default export condition.

const solid: BunPlugin = {
  name: "solid",
  setup(build) {
    build.onLoad({ filter: /[\\/]src[\\/]web[\\/]app[\\/].*\.tsx$/ }, async ({ path }) => {
      const { code } = transform(await Bun.file(path).text(), {
        filename: path,
        generate: "dom",
        moduleName: "@solidjs/web",
        dev: process.env.NODE_ENV !== "production",
      });
      return { contents: code, loader: "ts" };
    });
  },
};

export default solid;
