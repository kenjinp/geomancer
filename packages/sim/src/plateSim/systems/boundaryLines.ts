import { hexCenter } from "@geomancer/hex/tsl";
import {
  If,
  dot,
  float,
  floor,
  int,
  length,
  normalize,
  storage,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Node, StorageBufferAttribute, type WebGPURenderer } from "three/webgpu";
import { PLANET_RADIUS_KM } from "../constants";
import { packDirection, restPosition, turn, unpackDirection } from "../crust";
import type { World } from "../world";

/** How far from a boundary its line is known, in km: room for the widest line and its teeth. */
export const BOUNDARY_REACH_KM = 200;
/** Rounds of smoothing along a boundary; an even number. */
const SMOOTHINGS = 4;
/** A cell with no boundary near. */
const NONE = -100;
/** Added to a record's first number when the side that rides over is known. */
const KNOWN = 4;

/** A cell's record: (a point on the boundary, the way across it), each as two numbers. */
const pack = (anchor: Node, across: Node, known: Node) => {
  const point = packDirection(anchor).toVar();
  return vec4(point.x.add(known.mul(KNOWN)), point.y, packDirection(across));
};
/** The parts of a record. `across` points at the plate riding over when `known`. */
export const unpackBoundary = (record: Node) => {
  const known = floor(record.x.add(2).div(KNOWN)).clamp(0, 1).toVar();
  return {
    near: record.x.greaterThan(NONE / 2),
    known,
    anchor: unpackDirection(vec2(record.x.sub(known.mul(KNOWN)), record.y)),
    across: unpackDirection(record.zw),
  };
};

/**
 * Boundary lines: for every cell near a plate boundary, the nearest point
 * of the boundary and the way across it there, for drawing the boundary as
 * a line of some width (`views/boundaries.ts`).
 *
 * A boundary on this grid is a staircase of cell edges, a cell wide. A line
 * wide enough to see, with teeth on it, needs more: how far each place is
 * from the boundary and which way the boundary runs. So:
 *
 * 1. `edge`: each cell with a neighbour on another plate notes the point
 *    half way to it and the way across. Where one plate is riding over the
 *    other (its edge is marked as an overlap by `behaviours/squeeze.ts`)
 *    the way across points at the plate on top, and is marked as known.
 * 2. `smooth`, a few rounds: each of those cells averages its note with the
 *    ones beside it, which takes the staircase out of the line.
 * 3. `spread`: every cell takes the nearest note among its own and its
 *    neighbours', a cell further each round, out to `BOUNDARY_REACH_KM`.
 *
 * Nothing in the simulation reads this: it is only for drawing, and only
 * run when the boundaries are being drawn.
 */
export function createBoundaryLines(world: World) {
  const rest = world.rest.write[0];
  const tags = world.tag.read[0];
  const attributes = [0, 1].map(
    () => new StorageBufferAttribute(new Float32Array(world.slotCount * 4).fill(NONE), 4),
  );
  const [first, second] = attributes.map((a) => storage(a, "vec4", world.slotCount));
  const placeOf = (parcel: Node) => turn(world.plateRotation(parcel.w), restPosition(parcel));
  /** Whether a parcel is on an overlap, riding over the plate beside it. */
  const ridesOver = (slot: Node) => {
    const tag = tags.element(slot).x;
    return tag
      .fract()
      .greaterThan(0.25)
      .and(floor(tag).greaterThan(0.5))
      .and(floor(tag).lessThan(3.5));
  };

  const edge = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    const center = hexCenter(cell, int(world.level)).toVar();
    const way = vec3(0).toVar();
    const count = float(0).toVar();
    const theirsOver = float(0).toVar();
    If(mine.greaterThan(0.5), () => {
      world.forEachNeighbour(cell, (neighbour) => {
        const parcel = rest.element(neighbour).toVar();
        If(parcel.w.greaterThan(0.5).and(parcel.w.notEqual(mine)), () => {
          way.addAssign(placeOf(parcel).sub(center));
          count.addAssign(1);
          If(ridesOver(neighbour), () => {
            theirsOver.assign(1);
          });
        });
      });
    });
    const record = vec4(NONE, 0, 0, 0).toVar();
    If(count.greaterThan(0.5).and(length(way).greaterThan(1e-9)), () => {
      const anchor = normalize(center.add(way.div(count).mul(0.5)));
      const mineOver = ridesOver(slot);
      // `way` points at the other plate: turned round if this one is on top.
      const across = normalize(way).mul(mineOver.select(float(-1), float(1)));
      record.assign(
        pack(anchor, across, mineOver.or(theirsOver.greaterThan(0.5)).select(float(1), float(0))),
      );
    });
    first.element(slot).assign(record);
  });

  const smoothing = (from: Node, to: Node) =>
    world.forEachCell((slot, cell) => {
      const record = from.element(slot).toVar();
      const own = unpackBoundary(record);
      If(own.near, () => {
        const ownAcross = own.across.toVar();
        const anchor = own.anchor.toVar();
        // A known way across counts for more, and is never turned round.
        const across = ownAcross.mul(own.known.mul(2).add(1)).toVar();
        const known = own.known.toVar();
        world.forEachNeighbour(cell, (neighbour) => {
          const theirs = unpackBoundary(from.element(neighbour).toVar());
          If(theirs.near, () => {
            anchor.addAssign(theirs.anchor);
            const facing = dot(theirs.across, ownAcross).greaterThanEqual(0);
            If(theirs.known.greaterThan(0.5), () => {
              across.addAssign(theirs.across.mul(3));
              known.assign(1);
            }).Else(() => {
              across.addAssign(theirs.across.mul(facing.select(float(1), float(-1))));
            });
          });
        });
        If(length(across).greaterThan(1e-6), () => {
          record.assign(pack(normalize(anchor), normalize(across), known));
        });
      });
      to.element(slot).assign(record);
    });
  const there = smoothing(first, second);
  const back = smoothing(second, first);

  const reach = BOUNDARY_REACH_KM / PLANET_RADIUS_KM;
  const spreading = (from: Node, to: Node) =>
    world.forEachCell((slot, cell) => {
      const center = hexCenter(cell, int(world.level)).toVar();
      const best = from.element(slot).toVar();
      const nearest = float(reach).toVar();
      If(best.x.greaterThan(NONE / 2), () => {
        nearest.assign(length(unpackBoundary(best).anchor.sub(center)));
      });
      world.forEachNeighbour(cell, (neighbour) => {
        const theirs = from.element(neighbour).toVar();
        If(theirs.x.greaterThan(NONE / 2), () => {
          const far = length(unpackBoundary(theirs).anchor.sub(center));
          If(far.lessThan(nearest), () => {
            nearest.assign(far);
            best.assign(theirs);
          });
        });
      });
      to.element(slot).assign(best);
    });
  const out = spreading(first, second);
  const home = spreading(second, first);

  // An even number of rounds, so the result ends up in `first`.
  const rounds = Math.max(2, 2 * Math.ceil((BOUNDARY_REACH_KM / world.cellKm + 1) / 2));
  const passes = { edge, there, back, out, home };
  for (const [name, pass] of Object.entries(passes)) {
    pass.setName(`plateSimBoundaryLines${name}${world.level}`);
  }
  return {
    /** The result, for drawing. */
    read: storage(attributes[0], "vec4", world.slotCount).toReadOnly(),
    run: (renderer: WebGPURenderer) => {
      renderer.compute(edge);
      for (let k = 0; k < SMOOTHINGS / 2; k++) {
        renderer.compute(there);
        renderer.compute(back);
      }
      for (let k = 0; k < rounds / 2; k++) {
        renderer.compute(out);
        renderer.compute(home);
      }
    },
    dispose: () => {
      for (const pass of Object.values(passes)) pass.dispose();
    },
  };
}

export type BoundaryLines = ReturnType<typeof createBoundaryLines>;
