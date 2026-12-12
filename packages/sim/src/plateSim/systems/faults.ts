import { hexCenter } from "@geomancer/hex/tsl";
import {
  If,
  cross,
  dot,
  float,
  floor,
  int,
  length,
  max,
  min,
  storage,
  vec3,
  vec4,
} from "three/tsl";
import { type WebGPURenderer } from "three/webgpu";
import { PLATE_SIM_MAX_RATE } from "../constants";
import { restPosition, turn, packClosing } from "../crust";
import type { CellPass, World } from "../world";

/** How far out from a boundary its direction is averaged over, and known, in km. */
const REACH_KM = 220;
/** A pair of plates as one number. */
const PAIR = 64;

/**
 * Faults: which way the plates on either side of a boundary are moving
 * against each other, for every cell near one.
 *
 * A cell can see only its six neighbours, and a boundary on this grid is a
 * staircase: from any one cell it seems to face up to 60 degrees off its
 * true line. So whether two plates are closing, sliding past or parting
 * cannot be told from one cell. Here it is worked out over a few cells
 * along the boundary and written down for the move to read:
 *
 * 1. `edge`: each cell with a neighbour on another plate notes the way from
 *    the lower-numbered plate's side to the higher's, and which two plates
 *    they are.
 * 2. `smooth`, a few rounds: each cell adds up the notes around it for the
 *    same two plates, and cells beside those that have a note take it up.
 *    The staircase averages out into the boundary's line.
 * 3. `judge`: the speed the two plates close at across that line, as a
 *    share of their whole speed against each other: 1 head-on, 0 sliding
 *    past, -1 parting. Cells with no boundary near get 1.
 *
 * `world.fault` holds the result, as the first of its numbers, and as its
 * last how fast the two are closing there, as a share of top speed (0
 * where they are not, or no boundary is near).
 */
export function createFaults(
  world: CellPass & Pick<World, "plateRotation" | "plateSpin" | "fault">,
) {
  const rest = world.rest.write[0];
  const notes = () =>
    storage(
      world.resources.buffer("faults", new Float32Array(world.slotCount * 4), 4),
      "vec4",
      world.slotCount,
    );
  const first = notes();
  const second = notes();

  const edge = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    const center = hexCenter(cell, int(world.level)).toVar();
    const other = float(0).toVar();
    world.forEachNeighbour(cell, (neighbour) => {
      const theirs = rest.element(neighbour).w;
      If(theirs.greaterThan(0.5).and(theirs.notEqual(mine)), () => {
        other.assign(theirs);
      });
    });
    const way = vec3(0).toVar();
    If(other.greaterThan(0.5).and(mine.greaterThan(0.5)), () => {
      world.forEachNeighbour(cell, (neighbour) => {
        const parcel = rest.element(neighbour).toVar();
        If(parcel.w.equal(other), () => {
          way.addAssign(turn(world.plateRotation(parcel.w), restPosition(parcel)).sub(center));
        });
      });
      // Always from the lower-numbered plate towards the higher.
      If(other.lessThan(mine), () => {
        way.assign(way.negate());
      });
    });
    const pair = min(mine, other).mul(PAIR).add(max(mine, other));
    first.element(slot).assign(vec4(way, other.greaterThan(0.5).select(pair, float(0))));
  });

  const smoothing = (from: ReturnType<typeof notes>, to: ReturnType<typeof notes>) =>
    world.forEachCell((slot, cell) => {
      const own = from.element(slot).toVar();
      const pair = own.w.toVar();
      // A cell with no note takes up a neighbour's.
      world.forEachNeighbour(cell, (neighbour) => {
        const theirs = from.element(neighbour).w;
        If(pair.lessThan(0.5).and(theirs.greaterThan(0.5)), () => {
          pair.assign(theirs);
        });
      });
      const way = vec3(0).toVar();
      If(own.w.equal(pair), () => {
        way.assign(own.xyz);
      });
      world.forEachNeighbour(cell, (neighbour) => {
        const theirs = from.element(neighbour).toVar();
        If(theirs.w.equal(pair), () => {
          way.addAssign(theirs.xyz);
        });
      });
      to.element(slot).assign(vec4(way, pair));
    });
  const there = smoothing(first, second);
  const back = smoothing(second, first);

  const judge = world.forEachCell((slot, cell) => {
    // After an even number of rounds the notes are back in `first`.
    const note = first.element(slot).toVar();
    const closing = float(1).toVar();
    const rate = float(0).toVar();
    If(note.w.greaterThan(0.5).and(length(note.xyz).greaterThan(1e-9)), () => {
      const low = floor(note.w.div(PAIR));
      const high = note.w.sub(low.mul(PAIR));
      const center = hexCenter(cell, int(world.level));
      // How the higher-numbered plate moves, seen from the lower.
      const drift = cross(world.plateSpin(high).sub(world.plateSpin(low)), center).toVar();
      const speed = length(drift);
      If(speed.greaterThan(1e-12), () => {
        closing.assign(
          dot(drift, note.xyz.div(length(note.xyz)))
            .negate()
            .div(speed),
        );
        rate.assign(max(closing.mul(speed), 0).div(PLATE_SIM_MAX_RATE));
      });
    });
    const kept = world.fault.node.element(slot);
    kept.assign(vec4(packClosing(closing, rate), kept.yzw));
  });

  // One round reaches one cell further; an even number, so the notes end
  // up back where they started.
  const rounds = Math.max(4, 2 * Math.ceil(REACH_KM / world.cellKm / 2));
  const passes = { edge, there, back, judge };
  for (const [name, pass] of Object.entries(passes)) {
    pass.setName(`plateSimFaults${name}${world.level}`);
  }
  const sequence = [edge];
  for (let k = 0; k < rounds / 2; k++) sequence.push(there, back);
  sequence.push(judge);
  return {
    run: (renderer: WebGPURenderer) => {
      renderer.compute(sequence);
    },
    dispose: () => {
      for (const pass of Object.values(passes)) pass.dispose();
    },
  };
}

export type Faults = ReturnType<typeof createFaults>;
