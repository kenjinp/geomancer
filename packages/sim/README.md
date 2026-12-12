# @geomancer/sim

The Geomancer world simulation. It has no React and no DOM (its `tsconfig.json` leaves the DOM types out), so the app only drives it and draws what it produces.

## Plate simulation (`@geomancer/sim/plateSim`)

Plate tectonics that keeps running, on the `@geomancer/hex` grid. It is the plate simulation from hello-terrain's hex example (`apps/docs/src/examples/hex/plateSim` on the `hex-sphere-crater-moon` branch), adapted to an ordered graph of WebGPU compute passes. The state lives in GPU storage buffers on a caller-provided `WebGPURenderer`. The GPU accumulates per-plate forces, area and mantle drive. The CPU updates up to 48 plate rows and makes topology decisions. See the [measured GPU dynamics experiment](../../docs/plateDynamics.md).

```ts
import { createPlateSim } from "@geomancer/sim/plateSim";

const sim = createPlateSim(9); // grid level
sim.reset({ plates: 10, land: 0.3, seed: 9 }, renderer); // initialize fault directions while paused
await sim.advance(renderer, 1); // request one million years, keeping any fractional step
material.colorNode = sim.colorNode; // or sim.colorAt(direction) in your own material
```

A planet can also be laid out from a map of the real Earth, with or without its plates, and measured against another (`reset({ start })`, `describeSnapshot`, `describeMap`, `landOverlap`). [`docs/plateSimValidation.md`](../../docs/plateSimValidation.md) says how the simulation scores against today's Earth when started from Pangaea, and which of its numbers are set from the Earth.

`src/plateSim/index.ts` exports the public API. `engine.ts` wires physics to the scheduler and `visualization.ts` attaches views and inspection to the desktop facade.

Changes from the hello-terrain original in how it is drawn and read (changes to the rules themselves are in the validation notes):

- `colorAt(direction)` gives the current view's colour for a host material, beside the ready-made `colorNode`.
- `setHighlight(category)` picks out one entry of a view's key (a plate, a feature, a rock) and greys the rest. `views/features.ts` and `views/lithology.ts` return that entry beside the colour.
- `plates()` lists the plates there are, and a tile read by `inspect` names its `rock`.
- The headless checks cover seeded replay, ten geological scenarios and comparisons against CPU references for dynamics and climate input.

## Running without the desktop

Build the sibling `hello-terrain/packages/work` checkout linked by the workspace, then install with pnpm. The core accepts an initialized Three WebGPU renderer. It needs no scene, camera, animation loop or React tree. Rendering nodes are built on demand. The GPU test uses headless Chromium as the WebGPU host.

```sh
pnpm --filter @geomancer/sim test
CHROME_BIN=/usr/bin/chromium pnpm --filter @geomancer/sim test:gpu
```

The second command defaults to `google-chrome` and requires a working WebGPU adapter. It resets the same engine and compares all exposed columns, spins and status for seed 42 after one batch versus individual steps with boundary tracing. Exact equality here applies to a single device, driver and build. This does not promise cross-device floating-point identity.

```ts
import { createPlateCore } from "@geomancer/sim/plateSim/core";

const sim = createPlateCore(6);
try {
  sim.reset({ plates: 10, land: 0.3, seed: 42 });
  await sim.runSteps(renderer, 120);
  const snapshot = await sim.snapshot(renderer);
  console.log(snapshot.time, sim.status());
} finally {
  sim.dispose();
}
```

Both `advance` and `runSteps` are asynchronous. Await each call before starting another. Use `runSteps` for exact replay. `advance` retains unused geological time without a frame cap. The desktop limits catch-up before submitting time. The Work graph runs motion, fault refresh every fourth step starting at step zero, flexure, drainage, movement, optional folds, ageing and mantle updates in order. Every 12 completed steps it awaits plate reorganisation before selecting the next timestep. This replaces caller-driven `reorganise` and can change old seeded results. Reset retires pending work and clears accumulated time.

## Simulation ownership

| Module                                  | Owns                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `engine.ts`                             | Plate state, seeded random source, stable timestep and reset lifecycle                                        |
| `pipeline.ts`                           | Ordered, uncached Work tasks and whole-step accounting                                                        |
| `world.ts`                              | Grid, packed cell buffers, counters, physics uniforms and narrower pass types                                 |
| `resources.ts`                          | Storage allocations, texture payload accounting and reverse-order disposal                                    |
| `readbacks.ts`                          | In-flight snapshot and climate sharing keyed by renderer, planet generation and step                          |
| `staging.ts`                            | Per-device readback buffers, ordered copies, mapping and retirement                                           |
| `systems/plateCounters.ts`              | Integer plate reductions and contact table                                                                    |
| `systems/climateSurface.ts`             | Compact solver inputs computed from settled GPU state                                                         |
| `views/state.ts` and `visualization.ts` | Climate textures, presentation uniforms, coloring, boundary tracing and inspection                            |
| `climate/surface.ts`                    | Sampling a height source into the solver's land fraction and land-only elevation grid                         |
| `desktop/src/renderer/simulation/`      | Frame pacing, camera-dependent layers, pointer polling, climate worker cancellation, validation and telemetry |

Use `createPlateCore` for batch runs. It skips climate textures, color nodes, the picking probe and boundary-line buffers. The simulation still requires an initialized WebGPU renderer. Use `createPlateSim` for interactive runs. Both use the same physics pipeline.

### Step order and resource dependencies

| Stage                                                       | Reads                                  | Writes                                     |
| ----------------------------------------------------------- | -------------------------------------- | ------------------------------------------ |
| Motion                                                      | Active plate spins, clock              | Rotations, hotspot strengths, timestep     |
| Faults every fourth step                                    | Settled crust and plate motion         | Fault x                                    |
| Flexure and drainage                                        | Settled crust and prior spread buffers | Fault z then y, next spread buffers        |
| Movement                                                    | Settled state, fault data              | Intermediate state, counters, stacked rock |
| Optional fold lines                                         | Intermediate crust                     | Fold buffer on devices with nine bindings  |
| Ageing                                                      | Intermediate state, faults, folds      | Settled state, uplift, counters            |
| Mantle when 0.5 Myr has accumulated, also on the first step | Settled state, previous flow           | Mantle heat, flow and drive                |
| Reduce every twelfth step at levels 8 and up                | Integer banks, shared pair table       | Compact cumulative counters                |
| Commit                                                      | Timestep                               | Clock and step number                      |
| Reorganisation every twelfth step                           | Counters and mantle readbacks          | Plate dynamics, accounting and ownership   |

During piece capture and docking, each round records destinations before applying changes. Each cell can move at most one ring in a round. Boundary tracing reads settled state and never refreshes faults. Pass the renderer as the second argument to `reset` or `resetScenario` to initialize fault directions for a paused map. Consumers should await a batch before snapshotting it. A snapshot captures its clock and spins before awaiting GPU buffers. Reset invalidates the old graph. After a failed dispatch, reset before submitting more steps.

### Regression checks and timing

```sh
pnpm --filter @geomancer/sim benchmark
pnpm --filter @geomancer/sim profile
pnpm --filter @geomancer/sim benchmark --desktop
pnpm --filter @geomancer/sim test:scenarios
pnpm --filter @geomancer/sim test:dynamics
pnpm --filter @geomancer/sim test:surface --desktop --profile
pnpm --filter @geomancer/sim matrix
pnpm --filter @geomancer/sim matrix --profile
```

Append `--wsl` to a GPU command to build with Linux Node and launch Windows Chrome through `node.exe` and `wslpath`. Set `CHROME_WIN_BIN` to override the default installation under Program Files. Each run uses a temporary Chrome profile. The ordinary native path honors `CHROME_BIN`.

The matrix measures seed 42 at levels 5, 7, 8 and 9. It requests the desktop limit by default. Use `--eight` to exercise the portable path. Add `--profile` to capture per-system GPU timestamps and queue waits. Run `node scripts/headless.mjs --matrix` from this package for clean JSON on stdout. See [measurements and comparison instructions](../../docs/platePerformance.md).

Use `--desktop` for the level-9 benchmark or profile with the same storage buffer limit as the app. For replay, the flag exercises that limit on the small test grid.

The default benchmark emits JSON on stdout. It requests 200 Myr from the bundled Pangaea grid at level 5, seed 42, then compares the last complete step against the modern grid. The reported duration includes shader compilation and queue completion. Compare the actual simulated time, geography, land overlap, chance overlap, plate speeds and ledger values on the same build and device. This is a small regression fixture. Reproducibility alone does not establish physical accuracy.

`diagnostics()` reports stage wall time including any waits, readback counts, and attribute and texture payload bytes by owner. The byte counts exclude CPU mirrors, uniforms and driver overhead. The Earth profile run drains timestamps between stages and reports aggregate GPU milliseconds only for the single-dispatch flexure, drainage, movement and ageing passes. Unsupported devices return null. Profiling changes throughput, so use the ordinary benchmark for speed comparisons.

The GPU replay compares seeded frame batching with and without boundary tracing, then checks the independent core. The stationary and counter-rotating plate fixtures check ownership and finite columns. They do not yet calibrate uplift, erosion, or subduction rates. Keep new geological rules separate from runtime changes and validate with controlled scenarios before comparing Earth scores.

## Climate (`@geomancer/sim/climate`)

The climate a planet's geography would have, month by month: plain numbers on a grid of latitude and longitude, with no GPU. So far sunlight, temperature, pressure, winds, moisture, the ocean's currents with the sea temperature they leave, and Köppen's climate zones. The plate simulation draws it (`setClimate`, and the views `temperature`, `seaTemperature`, `snowIce`, `insolation`, `pressure`, `windLow`, `windMid`, `windHigh`, `precipitation`, `evaporation`, `humidity`, `cloud`, `oceanCurrent`, and `koppen` and `surface` from `setClimateYear`), taking each place's own height off the sea-level temperature and adding the rain mountains wring from the wind. [`docs/climate.md`](../../docs/climate.md) says how it works, what is set from the Earth, and how it scores on today's Earth. [`docs/earthTuned.md`](../../docs/earthTuned.md) lists every number in the climate and the plate simulation that is set from Earth.
