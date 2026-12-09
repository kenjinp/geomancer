import type { WebGPURenderer } from "three/webgpu";
import {
  CONTINENT_DRAG,
  COUNTER_PAIRS,
  LITHOSPHERE_STRENGTH,
  PLANET_RADIUS_KM,
  PLATE_SIM_MAX_PLATES,
  PLATE_SIM_MAX_RATE,
  PULL_GAIN,
} from "../constants";
import type { MergePlate } from "../systems/mergePlate";
import type { Clock, Plate } from "../types";
import type { World } from "../world";
import type { Census } from "./census";
import { uploadPlates } from "./motion";

/** Two plates moving against each other more slowly than this have stopped, in cm a year: what the plates' speeds can be told apart by. */
const STOPPED = 0.4;
/**
 * Two plates still closing this fast, in cm a year, are in a collision
 * that is still going, whatever the join between them could carry. On
 * Earth the live collisions close at about this or faster (Arabia on
 * Eurasia at 2, India at 4) and the ones that have set at a few
 * millimetres (the Alps).
 */
const STILL_COLLIDING = 2;
/** How long they must have been stopped for it not to be a passing lull, in million years. */
const STOPPED_FOR_MYR = 10;

/**
 * Welding: two plates whose continents have collided and come to rest
 * against each other are one plate.
 *
 * A collision ends. The belt between the continents rises until it holds
 * the plates off (`forces.ts`), and the join between them sets: the
 * suture down the middle of the Urals has not moved in 250 million years. From then on there is one plate, driven by all the slabs
 * and all the mantle under both. Kept as two, each goes on gripping the
 * other across a join that neither can move, and both are slowed by it
 * for good.
 *
 * The GPU counts, for every pair of plates, the cells where the continent
 * of one presses on the continent of the other (`behaviours/subduction.ts`).
 * A pair is merged once the join between them has, for some time, been
 * able to carry what the two are driven apart by while they close no
 * faster than a collision that is dying down, or they have been at
 * rest against each other (see below): a short join, or one between
 * plates pulled hard different ways, gives instead, and they stay two.
 * Then the smaller plate's parcels are handed to the larger
 * (`systems/mergePlate.ts`), and its accounts with them.
 */
export function weldPlates(
  world: World,
  renderer: WebGPURenderer,
  mergePass: MergePlate,
  plates: Plate[],
  census: Census,
  totals: Uint32Array,
  clock: Clock,
  stepped: number,
  years: number,
) {
  const areas = new Map(census.counts.map((count) => [count.index, count]));
  let best: { a: number; b: number; cells: number } | null = null;
  for (let a = 0; a < PLATE_SIM_MAX_PLATES; a++) {
    for (let b = a + 1; b < PLATE_SIM_MAX_PLATES; b++) {
      const pair = a * PLATE_SIM_MAX_PLATES + b;
      const at = COUNTER_PAIRS + pair;
      const cells = ((totals[at] - clock.lastCounters[at]) >>> 0) / stepped;
      clock.lastCounters[at] = totals[at];
      const first = plates[a];
      const second = plates[b];
      // What the join has to carry: the two plates, each driven its own
      // way, held to one motion. That is the hold on the pair of them
      // (as two bodies tied together: the product of their holds over
      // the sum) times how far apart their own motions are, spread
      // along the join. It holds if that is less than a plate can carry.
      let holds = false;
      if (first?.active && second?.active && cells > 0 && first.drive && second.drive) {
        const apart =
          Math.hypot(...first.drive.map((d, k) => d - (second.drive?.[k] ?? 0))) /
          PLATE_SIM_MAX_RATE;
        const one = first.hold ?? 0;
        const other = second.hold ?? 0;
        const tied = (one * other) / Math.max(one + other, 1e-9);
        const length = (cells * world.cellKm) / 1000;
        holds = (apart * tied) / (length * PULL_GAIN) < LITHOSPHERE_STRENGTH;
      }
      // Or the belt between them has already brought them to rest
      // (`forces.ts`): then the join is carrying all there is to carry.
      // Either has to have lasted before it is believed: speeds jitter
      // from one count to the next, and two plates that have only just
      // touched are not yet joined, however alike what drives them.
      const against =
        first?.active && second?.active
          ? Math.hypot(...first.spin.map((s, k) => s - second.spin[k])) * PLANET_RADIUS_KM * 0.1
          : Infinity;
      const stopped = cells > 0 && against < STOPPED;
      // A join that could carry the load has still not set while the
      // plates go on closing across it as a live collision does.
      const slow = against < STILL_COLLIDING;
      clock.joinHeld[pair] = (holds && slow) || stopped ? clock.joinHeld[pair] + years : 0;
      if (clock.joinHeld[pair] >= STOPPED_FOR_MYR && (!best || cells > best.cells))
        best = { a, b, cells };
    }
  }
  // One pair at a time: the census the rest were judged from is stale after a merge.
  if (!best) return;
  const one = areas.get(best.a);
  const other = areas.get(best.b);
  if (!one || !other) return;
  const [kept, gone] = one.area >= other.area ? [one, other] : [other, one];
  const hold = (count: typeof one) => count.area + (CONTINENT_DRAG - 1) * count.continent;
  const share = hold(gone) / Math.max(hold(kept) + hold(gone), 1);
  const blend = (a: number[], b: number[]) => {
    for (let k = 0; k < 3; k++) a[k] += (b[k] - a[k]) * share;
  };
  // The mantle under both now drives the one plate.
  blend(kept.plate.flow, gone.plate.flow);
  blend(kept.plate.flowTarget, gone.plate.flowTarget);
  blend(kept.plate.spin, gone.plate.spin);
  kept.plate.strain = Math.max(kept.plate.strain, gone.plate.strain);
  kept.plate.weight = Math.max(kept.plate.weight ?? 0, gone.plate.weight ?? 0);
  kept.plate.owed = (kept.plate.owed ?? 0) + (gone.plate.owed ?? 0);
  gone.plate.owed = 0;
  gone.plate.active = false;
  for (let p = 0; p < PLATE_SIM_MAX_PLATES; p++) {
    clock.joinHeld[Math.min(p, gone.index) * PLATE_SIM_MAX_PLATES + Math.max(p, gone.index)] = 0;
    clock.joinHeld[Math.min(p, kept.index) * PLATE_SIM_MAX_PLATES + Math.max(p, kept.index)] = 0;
  }
  clock.welds++;
  // The pass reads both rotations, so the plate that is going keeps its
  // row until it has run.
  mergePass.run(renderer, gone.index, kept.index);
  uploadPlates(world, plates);
}
