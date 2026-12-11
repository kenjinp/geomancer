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
import { partPlates } from "./parting";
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
/**
 * How often pieces of plate adrift are looked for, in million years. A
 * fragment welds to the plate around it within a few million years, and
 * must not have sailed far through it first.
 */
const TIDY_MYR = 5;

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
  // Reading back takes a frame or so, and a new planet may be laid out
  // meanwhile: what was read is then about a planet that is gone.
  const planet = clock.planet;
  // Asked for together: each answer takes a frame or so to come back.
  const [counted, under] = await Promise.all([
    renderer.getArrayBufferAsync(world.counters.attribute),
    clock.dynamics.mantle ? mantle.flowUnderPlates(renderer) : [],
  ]);
  const totals = new Uint32Array(counted);
  if (clock.planet !== planet) return;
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
  const platesBefore = plates.filter((plate) => plate.active).length;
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
    if (clock.planet !== planet) return;
  }
  if (clock.dynamics.backArcs)
    openBackArcs(renderer, splitArc, mergePass, plates, census, totals, clock);
  rankPlates(plates);
  uploadPlates(world, plates);
  // Pieces adrift join the plate around them (`systems/capturePieces.ts`).
  // After the upload: that pass needs each plate's rotation as it now is.
  // And at once when a plate has just been cut or joined: a cut through a
  // plate that is not a simple shape leaves more than two pieces, and
  // each is settled before it has moved.
  const remade = plates.filter((plate) => plate.active).length !== platesBefore;
  if (remade || clock.time >= clock.nextTidy) {
    clock.nextTidy = clock.time + TIDY_MYR;
    pieces.run(renderer);
    // A piece too large to capture is a plate of its own (`plates/parting.ts`).
    if (clock.dynamics.rifting) {
      const cut = await pieces.cutOff(renderer);
      if (clock.planet !== planet) return;
      if (partPlates(world, renderer, pieces, cut, plates, totals, clock)) {
        rankPlates(plates);
        uploadPlates(world, plates);
      }
    }
  }
}
