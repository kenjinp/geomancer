# Geomancer

A google earth for fantasy worlds

Most of the development is happening on the [beta](https://github.com/kenjinp/geomancer/tree/beta) branch.
Google earth for fantasy worlds.

## Development

Requires Node 22+ and pnpm 10.

```bash
pnpm install
pnpm web:dev   # run in the browser
pnpm dev       # run the Electron app
pnpm check     # oxlint + oxfmt --check + tsc + vitest
```

`pnpm lint:fix` and `pnpm fmt` apply lint fixes and formatting ([oxlint](https://oxc.rs/docs/guide/usage/linter) / [oxfmt](https://oxc.rs/docs/guide/usage/formatter), configured in `.oxlintrc.json` and `.oxfmtrc.json`).

### Layout

| Path           | Package              | What it is                                                                                                                |
| -------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `packages/hex` | `@geomancer/hex`     | Table-free hexagonal grid on the sphere (CPU + TSL), ported from hello-terrain.                                           |
| `packages/sim` | `@geomancer/sim`     | The world simulation: plate tectonics as WebGPU compute passes, ported from hello-terrain's hex example. No React or DOM. |
| `desktop`      | `@geomancer/desktop` | The Electron / web app. Drives the sim and draws its views on a hello-terrain planet.                                     |
| `infra/pulumi` | `@geomancer/pulumi`  | Hosting for the web build.                                                                                                |

### hello-terrain

Terrain rendering comes from the `@hello-terrain/*` packages (`react`, `three`, `work`), which are linked from a sibling checkout:

```
wild-magic/
  geomancer/
  hello-terrain/   # run `pnpm build` here first so each package has a dist/
```

`desktop/vite.hello-terrain.mts` aliases the linked packages to their built entries, and `desktop/tsconfig.json` pins `three` / `react` types to this workspace so both repos agree on one copy.
