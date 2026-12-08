import { settleArcs } from "./arcs";
import { openBackArcs } from "./backArc";
import { rankPlates } from "./buoyancy";
import type { WebGPURenderer } from "three/webgpu";
import type { Clock, Dice, Plate } from "../types";
import type { CapturePieces } from "../systems/capturePieces";
import type { Mantle } from "../systems/mantle";
import type { MergePlate } from "../systems/mergePlate";
import type { SplitArc } from "../systems/splitArc";
import type { SurveyPlate } from "../systems/surveyPlate";
import type { World } from "../world";
import { takeCensus } from "./census";
import { type ForceTuning, balanceForces } from "./forces";
import { settleLedger } from "./ledger";
import { stirMantle } from "./mantle";
import { uploadPlates } from "./motion";
import { buildStrain, riftStrainedPlate } from "./rifting";
import { weldPlates } from "./welding";

/**
 * Let the plates react to what has happened to their crust.
 *
 * Reads the per-plate totals back from the GPU (a few numbers a plate; no
 * cell is ever looked at here), which takes a frame or so,
 * then: the mantle shifts, each plate's speed is set by the forces on it,
 * plates whose collision has set become one, strain builds, and a plate
 * strained past its limit rifts. Meant to be
 * called a few times a second, one call at a time.
 */
/** How often pieces of plate adrift are looked for, in million years. */
const WELD_MYR = 20;

export async function reorganisePlates(
  world: World,
  renderer: WebGPURenderer,
  splitPass: unknown,
  mergePass: MergePlate,
  splitArc: SplitArc,
  surveyor: SurveyPlate,
  pieces: CapturePieces,
  mantle: Mantle,
  plates: Plate[],
  clock: Clock,
  dice: Dice,
  tuning: ForceTuning,
) {
  const stepped = clock.steps - clock.stepsAtLastRead;
  if (stepped <= 0) return;
  const totals = new Uint32Array(await renderer.getArrayBufferAsync(world.counters.attribute));
  const under = clock.dynamics.mantle ? await mantle.flowUnderPlates(renderer) : [];
  clock.stepsAtLastRead = clock.steps;
  const years = Math.max(clock.time - clock.lastBalance, 0);
  clock.lastBalance = clock.time;

  const census = takeCensus(totals, plates, clock, stepped);
  clock.landShare = census.landCells / world.cellCount;
  // A scenario can switch any of the plates' own behaviours off (see `Dynamics`).
  if (clock.dynamics.mantle) stirMantle(plates, under, tuning.mantleDrive, clock, dice, years);
  settleLedger(census, clock, stepped);
  settleArcs(world, census, clock, stepped, years);
  if (clock.dynamics.forces) balanceForces(world, census, tuning);
  if (clock.dynamics.rifting) {
    weldPlates(world, renderer, mergePass, plates, census, totals, clock, stepped, years);
    buildStrain(world, census, years);
    await riftStrainedPlate(
      world,
      renderer,
      splitPass,
      surveyor,
      plates,
      census,
      totals,
      clock,
      dice,
    );
  }
  if (clock.dynamics.backArcs)
    openBackArcs(renderer, splitArc, mergePass, plates, census, totals, clock);
  rankPlates(plates);
  uploadPlates(world, plates);
  // Pieces adrift join the plate around them (`systems/capturePieces.ts`).
  // After the upload: that pass needs each plate's rotation as it now is.
  if (clock.time >= clock.nextTidy) {
    clock.nextTidy = clock.time + WELD_MYR;
    pieces.run(renderer);
  }
}
