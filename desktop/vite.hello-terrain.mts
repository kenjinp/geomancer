import { fileURLToPath } from "node:url";
import type { Alias } from "vite";

/**
 * The hello-terrain packages are linked from a sibling checkout
 * (`../../hello-terrain`). Each one is aliased straight to its built entry so
 * that Vite never follows the symlink into that repo's own `node_modules`,
 * which would load a second copy of three / react / fiber.
 */
const entry = (pkg: string) =>
  fileURLToPath(new URL(`./node_modules/@hello-terrain/${pkg}/dist/index.mjs`, import.meta.url));

export const helloTerrainPackages = [
  "@hello-terrain/react",
  "@hello-terrain/three",
  "@hello-terrain/work",
];

/**
 * The workspace's own packages are aliased to their source files. Left to
 * their `node_modules` symlinks (which `preserveSymlinks` keeps), the dev
 * server would serve them as dependencies: cached by the browser for good and
 * never hot-reloaded, so an edit to the simulation would not show.
 */
const source = (path: string) => fileURLToPath(new URL(`../packages/${path}`, import.meta.url));

export const helloTerrainAliases: Alias[] = [
  { find: /^@hello-terrain\/react$/, replacement: entry("react") },
  { find: /^@hello-terrain\/three$/, replacement: entry("three") },
  { find: /^@hello-terrain\/work$/, replacement: entry("work") },
  { find: /^@geomancer\/hex$/, replacement: source("hex/src/index.ts") },
  { find: /^@geomancer\/hex\/tsl$/, replacement: source("hex/src/tsl.ts") },
  { find: /^@geomancer\/sim$/, replacement: source("sim/src/index.ts") },
  { find: /^@geomancer\/sim\/plateSim$/, replacement: source("sim/src/plateSim/index.ts") },
  { find: /^@geomancer\/sim\/climate$/, replacement: source("sim/src/climate/index.ts") },
];

/**
 * Workspace packages consumed as TypeScript source. They must not be
 * pre-bundled, or edits to them would not hot-reload.
 */
export const workspacePackages = ["@geomancer/hex", "@geomancer/sim"];

export const helloTerrainDedupe = ["@react-three/fiber", "react", "react-dom", "three"];

/** tsconfig holding only the app's import aliases; see the note in that file. */
export const aliasTsconfig = fileURLToPath(new URL("./tsconfig.aliases.json", import.meta.url));
