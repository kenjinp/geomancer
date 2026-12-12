# Plate simulation: validation against the Earth

How well `@geomancer/sim/plateSim` does at turning one real Earth into
another, what it is checked against, and which of its numbers are set from
the Earth and not worked out.

## Starting from a real planet

`sim.reset({ ..., start })` lays the planet out from a map
(`StartingMap` in `types.ts`) in place of the seed's noise:

- `grid`: heights in metres. Ground above -2,000 m is continental crust of
  the thickness that floats at that height; the rest is sea floor.
- `plates` (optional): which plate holds each point. Without it the plates
  are drawn from the seed and each continent is put whole on one of them.
- `seaFloorFromDepth`: whether the map's sea floor is as deep as it really
  lay, so its age can be read from its depth.
- `heatedMyr`: how long the continents had stood together, trapping heat.

The app offers three starts (`desktop/src/lib/validation/maps.ts`):

| Start       | Heights                       | Plates                 |
| ----------- | ----------------------------- | ---------------------- |
| Seed        | noise                         | from the seed          |
| Pangaea     | PALEOMAP PaleoDEM, 200 Ma, 1° | six, from the seed     |
| Earth today | ETOPO2v2 averaged to 0.2°     | PB2002, the 20 largest |

Sources and licences are in `desktop/public/paleo/README.md`; the files are
made by `packages/sim/scripts/import-*.mjs`.

## The score

The Pangaea start runs 200 Myr, pauses, and is measured beside the
PALEOMAP map of today (`validation.ts`): `describeSnapshot` and
`describeMap` measure the same things the same way on a degree grid, and
`landOverlap` says how much of the land lies where Earth's does.

The [current runtime comparison](platePerformance.md) uses the same Pangaea start, default physical parameters and seed 42 on both revisions. At level 9 the last complete step reached 199.953 Myr. The overlap was 12.36% against 16.05% by chance on both runs. At level 5 it was 13.90% against 18.06%. These two comparisons measure regression within a resolution. The earlier preliminary 8% score has no matched configuration here.

Historical desktop results (single runs, seeds 9, 1234 and 77). These
predate the fixed twelve-step plate checkpoints. The current [headless
benchmark](../packages/sim/README.md#regression-checks-and-timing) runs a
coarser level-5 grid with seed 42 and is a separate regression fixture.

| After 200 Myr                 | Simulated     | Earth today        |
| ----------------------------- | ------------- | ------------------ |
| Landmasses of 1e6 km² or more | 6 to 8        | 6                  |
| Largest landmass, % of planet | 12 to 24      | 16                 |
| Plates                        | 13 to 16      | about 14           |
| Land height, median           | 400 to 500 m  | 410 m              |
| Highest 1% of land above      | 5.5 to 6.3 km | 4.5 km             |
| Land above 3 km               | 4 to 6%       | 2.7%               |
| Sea-floor age, median         | 53 to 73 Myr  | about 55 to 64 Myr |
| Oldest 1% of sea floor above  | about 330 Myr | about 170 Myr      |
| Land where Earth's is         | 13 to 26%     | 18% by chance      |

So: the statistics are roughly Earth's; the map is not. The 200 Ma map
does not say where the plate boundaries or the mantle's flow were, those
come from the seed, and the continents end up somewhere plausible and not
where Earth's went. An untouched Pangaea scores 26% on the last row.

Known mismatches: the highest ranges are about a kilometre too high and
cover twice the area; the oldest sea floor outlives Earth's; land share
stays at the 200 Ma map's 35% (Earth today: 28%).

The sea-floor ages for Earth are not from a map: the mean of 64 Myr is
Seton et al. (2020), the other figures are estimated from the area of
floor falling off evenly with age.

## Rules, and where their numbers come from

Changed or added while validating. "Set from Earth" means calibrated to an
observation, not derived.

- **Trapped heat** (`plates/rifting.ts`): heat under a continent builds in
  proportion to its size and leaks away over `HEAT_LEAKS_IN_MYR` = 150;
  rifted pieces keep their parent's heat. Set from Earth: Pangaea's pieces
  went on breaking for about 150 Myr.
- **After a tear** (`plates/rifting.ts`): the halves keep the heat (they
  stay weak) but the swell that tore the plate no longer stretches them,
  and each goes on as the whole was going and parts from the other at
  `PARTS_AT` (about 1.5 cm a year, put in by hand). Before, the halves
  stayed past breaking and tore again every 20 Myr, and each new tear
  threw away its parent's motion, which closed the tear before it.
- **Foundering** (the same file): old sea floor breaks away to start a
  trench only on a plate whose floor is not already sinking at one, and
  only along a cut that puts no continent on the sinking side. It still
  does not reliably start a trench: see "Not checked".
- **Welding** (`plates/welding.ts`): two plates in continental contact
  become one after 10 Myr in which the join could carry what drives them
  apart and they close slower than `STILL_COLLIDING` = 2 cm a year. Set
  from Earth: live collisions close at 2 cm a year or more. The load test
  itself is this project's own.
- **What can sink** (`floatsOnMantle` in `crust.ts`): a column goes down a
  trench unless its crust is too thick for a cold old plate to carry
  down, by the same balance that gives its elevation. Derived, no new
  constants: sea floor always sinks; continental crust or a plateau
  floats from about 14 km (Cloos 1993: 15 and 17 km). The plate's own
  warmth is deliberately left out: counting it made sea floor younger
  than 18 Myr unsinkable, which piled it into plateaus at trenches and
  jammed new rifts.
- **The wedge** (`behaviours/subduction.ts`): 15% of the sediment and of
  the volcanic rock on sinking floor is scraped onto a continent's edge.
  The share for volcanic rock is borrowed from sediment.
- **Plates in one piece** (`systems/capturePieces.ts`,
  `plates/parting.ts`, `initialState.ts`): plates start whole; every
  5 Myr, and at once after a rift or weld, a detached piece smaller than
  2% of the planet joins the plate around it and a larger one becomes a
  plate of its own. The 2% and the 400 km finger width are this
  project's own.
- **Forces** (`constants.ts`): `PULL_GAIN`, `GRIP_GAIN` and `RESIST_GAIN`
  are set so plates with long trenches move at the Pacific's speed.

## Not checked

Foundering: in the one run looked at after the changes above, the break
neither closed nor opened for 150 Myr. It no longer flies apart, but no
slab formed either.

Only a handful of seeds, one run each. No uncertainty on any figure above.
The Earth-today start has been run for about 100 Myr only: it keeps 14 to
17 of its 20 plates, and the ones it loses are the East Asian blocks.
Treating everything above -2,000 m as continent counts shallow ridges and
plateaus as continental crust.
