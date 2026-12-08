import type { WebGPURenderer } from "three/webgpu";
import { COUNTERS_PER_PLATE, PLATE_SIM_MAX_PLATES, PLATE_SIM_MAX_RATE } from "../constants";
import type { MergePlate } from "../systems/mergePlate";
import type { SplitArc } from "../systems/splitArc";
import type { Clock, Plate } from "../types";
import type { Census } from "./census";

type Vec3 = [number, number, number];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v: Vec3): Vec3 => {
  const size = Math.hypot(...v) || 1;
  return [v[0] / size, v[1] / size, v[2] / size];
};

/** An arc breaks off only along this much trench with old floor going down it, in thousands of km. */
const SHORTEST_TRENCH = 1.5;
/** How fast the hinge of old floor rolls back and the arc follows it, as a share of top plate speed: 2 cm a year. */
const ROLLBACK = 0.2;
/** The arc is whatever of the plate lies ahead of a line this far back from its trenches, as an angle: 1,600 km. */
const WELL_BACK = 0.25;
/** How long a basin goes on opening, in million years. */
const OPENS_FOR_MYR = 25;
/**
 * The quiet between one basin closing off and the next arc breaking away
 * anywhere, in million years. One strip is out at a time: each is a plate
 * while it lasts, and a planet has only so many (`PLATE_SIM_MAX_PLATES`).
 */
const REST_MYR = 10;

/**
 * Back-arc basins: the sea that opens behind an island arc.
 *
 * Old sea floor does not only slide down a trench. It is heavy and sinks
 * straight down as well, so the hinge it bends at backs away from the plate
 * above, and the edge of that plate is drawn after it. Where the plate
 * above is sea floor, its edge gives: the arc and the forearc in front of
 * it break off as a narrow plate of their own that follows the trench, and
 * new floor is made in the gap behind (`behaviours/spreading.ts`, as at any
 * boundary that parts). The Marianas, Tonga and the Scotia arc ride such
 * strips.
 *
 * The GPU adds up, for each plate, the pull towards its trenches from old
 * floor sinking under its sea floor (`behaviours/subduction.ts`). A plate
 * with enough of it has its arc split off (`systems/splitArc.ts`) and sent
 * towards the trench. Opening comes in spells: after 25 million years the
 * strip is joined to its plate again, basin and all, and the next spell
 * starts from the trench as it then is.
 */
export function openBackArcs(
  renderer: WebGPURenderer,
  splitArc: SplitArc,
  mergePass: MergePlate,
  plates: Plate[],
  census: Census,
  totals: Uint32Array,
  clock: Clock,
) {
  // A spell that has run its time: the strip is part of its plate again.
  for (const [index, plate] of plates.entries()) {
    if (!plate.active || plate.arcOf === undefined) continue;
    if (clock.time < (plate.arcUntil ?? 0)) continue;
    const parent = plates[plate.arcOf];
    plate.arcOf = undefined;
    if (!parent?.active) continue;
    mergePass.run(renderer, index, plates.indexOf(parent));
    plate.active = false;
    clock.nextBackArc = clock.time + REST_MYR;
    return;
  }
  if (clock.time < clock.nextBackArc) return;
  let free = plates.findIndex((plate) => !plate.active);
  if (free < 0 && plates.length < PLATE_SIM_MAX_PLATES) free = plates.length;
  if (free < 0) return;

  // The plate with the most old trench pulling at its edge.
  let most = SHORTEST_TRENCH;
  let chosen: (typeof census.counts)[number] | undefined;
  for (const count of census.counts) {
    const pull = Math.hypot(...count.suction);
    if (pull > most) {
      most = pull;
      chosen = count;
    }
  }
  if (!chosen) return;
  const parent = chosen.plate;
  const towards = chosen.suction.map((v) => v / most) as Vec3;
  const pace = ROLLBACK * PLATE_SIM_MAX_RATE;
  const spin = parent.spin.map((v, k) => v + towards[k] * pace) as [number, number, number];
  plates[free] = {
    active: true,
    rotation: [...parent.rotation],
    anchor: [...parent.anchor],
    spin,
    load: [0, 0, 0],
    flow: [...spin],
    flowTarget: [...spin],
    strain: 0,
    weight: 0,
    // It rides over what its plate rode over.
    seaAge: parent.seaAge,
    rankAge: parent.rankAge,
    arcOf: chosen.index,
    arcUntil: clock.time + OPENS_FOR_MYR,
  };
  // The slot may have belonged to a retired plate: start its census afresh.
  for (let k = 0; k < COUNTERS_PER_PLATE; k++)
    clock.lastCounters[free * COUNTERS_PER_PLATE + k] = totals[free * COUNTERS_PER_PLATE + k];
  // A place well behind the trenches, going by where they lie on the whole.
  const trench = unit(chosen.suctionAt);
  const ahead = unit(cross(towards, trench));
  const back = unit(trench.map((v, k) => v - ahead[k] * WELL_BACK) as Vec3);
  splitArc.run(renderer, chosen.index, free, towards, back);
  clock.nextBackArc = clock.time + OPENS_FOR_MYR + REST_MYR;
}
