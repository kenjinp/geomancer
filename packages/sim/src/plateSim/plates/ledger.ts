import { SEDIMENT_PER_CRUST } from "../constants";
import type { Clock } from "../types";
import type { Census } from "./census";

/** Each cell hands on no more than this many times what it saw give way. */
const MOST_SHARE = 2;

/**
 * Ledger: rock is not lost by moving it.
 *
 * Crust is moved by each cell choosing which parcel has arrived in it. Where
 * two continents meet, a cell has two to choose from and keeps one. Continent
 * cannot sink, so the crust of the other is stacked onto the one that stays,
 * in that cell (`systems/moveCrust.ts`).
 *
 * The grid does not make that sum exact by itself: a parcel that gives way
 * may be within reach of two cells, or of none. So the plates measure it.
 * The GPU totals the rock before each move and again after; the difference
 * is what the planet lost. From that and from what the cells saw give way,
 * this works out the share of it each cell should hand on for the total to
 * come out right (a number near one, the same everywhere), and makes up
 * what is still missing over about three times as many steps again. It
 * decides how much, never where.
 *
 * Sediment riding on a continent is counted with it. Sediment on sea floor
 * is not: what goes down a trench comes back as the new crust that
 * volcanic arcs add. So does crust lost while no continents are meeting.
 */
export function settleLedger(census: Census, clock: Clock, stepped: number) {
  const seen = census.joins;
  const lost = census.crustLostInAll;
  if (seen <= 0) {
    // No continents are meeting anywhere, so there is nowhere to stack
    // what the moves lost. Rock that leaves the surface with no belt to
    // take it has gone down a trench, on sea floor with a little
    // continent in it: it joins what the arcs bring back up
    // (`plates/arcs.ts`, kept as sediment), with anything still owed.
    clock.arcOwed += (lost * stepped + clock.owed) * SEDIMENT_PER_CRUST;
    clock.owed = 0;
    return;
  }
  // What the moves would have lost had nothing been handed on.
  const gross = lost + clock.repaying * seen;
  clock.owed += lost * stepped;
  const share = (gross + clock.owed / (3 * Math.max(stepped, 1))) / seen;
  clock.repaying = Math.min(Math.max(share, 0), MOST_SHARE);
  for (const { plate } of census.counts) plate.repaying = clock.repaying;
}
