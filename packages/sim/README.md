# @geomancer/sim

The Geomancer world simulation. It has no React and no DOM (its `tsconfig.json` leaves the DOM types out), so the app only drives it and draws what it produces.

## Plate simulation (`@geomancer/sim/plateSim`)

Plate tectonics that keeps running, on the `@geomancer/hex` grid. It is the plate simulation from hello-terrain's hex example (`apps/docs/src/examples/hex/plateSim` on the `hex-sphere-crater-moon` branch), brought over whole and run the same way: the state lives in GPU storage buffers and each step is a pair of WebGPU compute passes, submitted on a `WebGPURenderer` the caller hands in. Plates are few and live on the CPU.

```ts
import { createPlateSim } from "@geomancer/sim/plateSim";

const sim = createPlateSim(9); // grid level
sim.reset({ plates: 10, land: 0.3, seed: 9 });
sim.advance(renderer, 1); // one million years
await sim.reorganise(renderer); // now and then: plates weld, rift and turn
material.colorNode = sim.colorNode; // or sim.colorAt(direction) in your own material
```

A planet can also be laid out from a map of the real Earth, with or without its plates, and measured against another (`reset({ start })`, `describeSnapshot`, `describeMap`, `landOverlap`). [`docs/plateSimValidation.md`](../../docs/plateSimValidation.md) says how the simulation scores against today's Earth when started from Pangaea, and which of its numbers are set from the Earth.

`src/plateSim/index.ts` says how the code is laid out (`world`, `systems`, `behaviours`, `plates`, `views`).

Changes from the hello-terrain original in how it is drawn and read (changes to the rules themselves are in the validation notes):

- `colorAt(direction)` gives the current view's colour for a host material, beside the ready-made `colorNode`.
- `setHighlight(category)` picks out one entry of a view's key (a plate, a feature, a rock) and greys the rest. `views/features.ts` and `views/lithology.ts` return that entry beside the colour.
- `plates()` lists the plates there are, and a tile read by `inspect` names its `rock`.
- The scenario tests and audit (`scenarios/`) were not brought over: they need a page to run on. The package has no tests of its own yet.

## Climate (`@geomancer/sim/climate`)

The climate a planet's geography would have, month by month: plain numbers on a grid of latitude and longitude, with no GPU. So far sunlight, temperature, pressure, winds, moisture, the ocean's currents with the sea temperature they leave, and Köppen's climate zones. The plate simulation draws it (`setClimate`, and the views `temperature`, `seaTemperature`, `snowIce`, `insolation`, `pressure`, `windLow`, `windMid`, `windHigh`, `precipitation`, `evaporation`, `humidity`, `cloud`, `oceanCurrent`, and `koppen` and `surface` from `setClimateYear`), taking each place's own height off the sea-level temperature and adding the rain mountains wring from the wind. [`docs/climate.md`](../../docs/climate.md) says how it works, what is set from the Earth, and how it scores on today's Earth. [`docs/earthTuned.md`](../../docs/earthTuned.md) lists every number in the climate and the plate simulation that is set from Earth.
