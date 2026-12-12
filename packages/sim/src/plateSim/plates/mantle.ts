import { PLATE_SIM_MAX_RATE } from "../constants";
import type { Clock, Dice, Plate } from "../types";
import { newFlow } from "./motion";

/** How long a plate takes to pick up a new flow beneath it, in million years. */
export const SHIFT_YEARS = 20;

/** The flow under each plate, in top plate speeds, by the plate's place in the list (`systems/mantle.ts`). */
export type FlowUnderPlates = ([number, number, number] | undefined)[];

/**
 * Mantle: the flow beneath each plate, which is what a plate drifts with
 * when nothing else is acting on it.
 *
 * The flow is read off the mantle's heat (`systems/mantle.ts`): it runs
 * from the warm mantle under continents to the cold mantle where slabs
 * sink, and each plate rides the flow added up under it. So a plate over
 * the edge of an upwelling is carried off it, and plates are drawn
 * towards trenches. The plate follows as fast as the other forces on it
 * allow (see `forces.ts`).
 *
 * `ride` is how much of the drift comes from that: 1 is all of it. At 0
 * the flow is the older stand-in, which knows nothing of the heat: every
 * 25 to 75 million years the flow under one plate, picked at random,
 * starts to shift to a new heading.
 */
export function stirMantle(
  plates: Plate[],
  under: FlowUnderPlates,
  ride: number,
  clock: Clock,
  dice: Dice,
  years: number,
) {
  if (clock.time >= clock.nextTurn) {
    clock.nextTurn = clock.time + 25 + dice.next() * 50;
    const moving = plates.filter((plate) => plate.active);
    if (moving.length > 0)
      moving[Math.floor(dice.next() * moving.length)].flowTarget = newFlow(dice).flow;
  }
  const share = Math.min(1, years / SHIFT_YEARS);
  plates.forEach((plate, index) => {
    if (!plate.active) return;
    const riding = under[index];
    for (let k = 0; k < 3; k++) {
      const wanted = riding
        ? plate.flowTarget[k] * (1 - ride) + riding[k] * PLATE_SIM_MAX_RATE * ride
        : plate.flowTarget[k];
      plate.flow[k] += (wanted - plate.flow[k]) * share;
    }
  });
}
