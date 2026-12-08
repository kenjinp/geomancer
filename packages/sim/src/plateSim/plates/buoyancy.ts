import { CONTINENT_MIN } from "../constants";
import type { Plate } from "../types";
import type { World } from "../world";

/** How far a plate's mean sea-floor age must move before its place in the order is looked at again. */
const AGE_STEP = 15;
/** The age assumed for a plate whose sea floor has not been counted yet. */
const UNKNOWN_AGE = 100;

/**
 * Buoyancy: which plate rides over which where two sea floors meet.
 *
 * Sea floor cools, thickens and grows denser as it ages, so the older floor
 * is the one that sinks. That is decided here for a whole plate at a time,
 * from the mean age of its sea floor, and not cell by cell: decided cell by
 * cell, two plates whose ages vary along their boundary go under each other
 * by turns and shred into one another.
 *
 * Each plate gets a rank, higher for younger floor, which the move pass
 * reads (`behaviours/arrivals.ts`). A plate's place only changes when its
 * mean age has moved by 15 million years, so a trench does not reverse on a
 * small change.
 */
export function rankPlates(plates: Plate[]) {
  for (const plate of plates) {
    if (!plate.active) continue;
    const age = plate.seaAge ?? UNKNOWN_AGE;
    if (plate.rankAge === undefined || Math.abs(age - plate.rankAge) > AGE_STEP)
      plate.rankAge = age;
  }
  const order = plates
    .map((plate, index) => ({ plate, index }))
    .filter(({ plate }) => plate.active)
    .sort((a, b) => (b.plate.rankAge ?? 0) - (a.plate.rankAge ?? 0) || a.index - b.index);
  order.forEach(({ plate }, place) => {
    plate.rank = place + 1;
  });
}

/** The mean age of each plate's sea floor, read from a planet just laid out on the CPU. */
export function measureSeaAges(world: World, plates: Plate[]) {
  const sum = plates.map(() => 0);
  const cells = plates.map(() => 0);
  const rest = world.rest.data;
  const crust = world.crust.data;
  for (let slot = 0; slot < world.slotCount; slot++) {
    const plate = Math.round(rest[slot * 4 + 3]) - 1;
    if (plate < 0 || plate >= plates.length || crust[slot * 4] > CONTINENT_MIN) continue;
    sum[plate] += Math.min(crust[slot * 4 + 3], 300);
    cells[plate]++;
  }
  plates.forEach((plate, index) => {
    plate.seaAge = cells[index] > 0 ? sum[index] / cells[index] : undefined;
    plate.rankAge = undefined;
  });
}
