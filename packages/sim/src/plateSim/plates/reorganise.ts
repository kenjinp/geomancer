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
 * How often pieces of plate adrift are looked for, in million years. A
 * fragment welds to the plate around it within a few million years, and
 * must not have sailed far through it first.
 */
const TIDY_MYR = 5;

/**
 * The checkpoint reads only reduced totals, updates the mantle and plate
 * forces, then resolves topology before motion can resume. Mapping latency
 * includes queued GPU execution from preceding steps.
 */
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
  // One ordered copy submission and one map for the entire checkpoint.
  const counters = world.counters.attribute;
  const data = await world.resources.staging.read(
    renderer,
    counters,
    ...(clock.dynamics.mantle ? [mantle.driveAttribute] : []),
  );
  if (clock.planet !== planet) return;
  const totals = new Uint32Array(data, 0, world.counters.data.length);
  const under = clock.dynamics.mantle
    ? mantle.decodeDrive(new Int32Array(data, world.counters.data.byteLength))
    : [];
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
    const cut = await pieces.run(renderer, clock.dynamics.rifting);
    if (clock.planet !== planet) return;
    // A piece too large to capture is a plate of its own (`plates/parting.ts`).
    if (clock.dynamics.rifting) {
      if (partPlates(world, renderer, pieces, cut, plates, totals, clock)) {
        rankPlates(plates);
        uploadPlates(world, plates);
      }
    }
  }
}
