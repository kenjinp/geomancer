import { hexCenter } from "@geomancer/hex/tsl";
import {
  If,
  atomicAdd,
  atomicLoad,
  atomicMax,
  atomicMin,
  atomicStore,
  float,
  int,
  min,
  storage,
  uint,
} from "three/tsl";
import { StorageBufferAttribute, type WebGPURenderer } from "three/webgpu";
import { PLATE_SIM_MAX_PLATES } from "../constants";
import { packRest, turnBack } from "../crust";
import type { World } from "../world";

/** A piece cut off from its plate is captured if it is smaller than this share of the planet. */
const LARGEST_PIECE = 0.02;
/** How many rings of cells a piece adrift loses each time: what is left goes the next time. */
const RINGS = 16;

/**
 * A strip of plate narrower than this, in km, is too slight to carry its
 * plate's push or pull along its length: a few times as wide as a plate
 * is thick. It welds to the plate on either side of it.
 */
const NARROWEST_KM = 400;

/**
 * Pieces: a plate is one piece of lithosphere.
 *
 * Rifts, collisions and ragged trenches leave bits of a plate cut off from
 * the rest of it, inside another plate. Here such a bit would go on turning
 * with the plate it came from, sailing through its new surroundings as an
 * island of its own. On Earth nothing drives a fragment like that: it has
 * no ridge and no slab, it is welded to the plate around it within a few
 * million years, and from then on it rides with that plate. Terranes,
 * microcontinents and captured slivers of sea floor are all this.
 *
 * So, every so often, the cells of each plate are sorted into connected
 * pieces. Every piece but a plate's largest, if it is small, is handed ring
 * by ring to the plates it touches. A parcel handed over keeps its crust
 * and sediment and does not move: it is given the rest position on its new
 * plate that leaves it where it is.
 *
 * The same goes for a strip of a plate that is still joined to it but
 * reaches far into another: a ribbon of thick crust that would not go
 * down a trench while the floor on either side of it did, left standing
 * as a finger inside the plate that took the rest. A plate is stiff
 * because it is broad. A finger a few hundred km wide cannot pass its
 * plate's forces along its length, and it docks: it becomes part of the
 * plate around it, as terranes do. So each cell measures how far it is
 * from its plate's edge; the cells further in than half the narrowest
 * width a plate can keep (`NARROWEST_KM`) are its body, with every cell
 * within that reach of them; and what is left, the fingers and necks,
 * is handed ring by ring to the plate beside it. Corners are rounded the
 * same way, so plates stay the blunt shards they are on Earth.
 *
 * All of it runs on the GPU, in small passes, and nothing is read back:
 *
 * 1. `start`: every cell names itself as its piece.
 * 2. `join`, many times: a cell takes the lowest name among itself and its
 *    neighbours on the same plate, then follows that name to the name it
 *    has taken in turn, and passes the result on to the cell it used to
 *    name. Names spread across a plate in a few dozen rounds this way, not
 *    the thousand a cell-by-cell spread would need.
 * 3. `count`: each piece's cells are counted under its name. A cell whose
 *    neighbour on the same plate still has another name raises a flag: the
 *    names have not settled, and nothing is captured this time.
 * 4. `largest`: each plate notes the size of its largest piece.
 * 5. `capture`, once per ring: a cell of a small piece that is not its
 *    plate's largest joins a neighbour that is settled on another plate.
 */
export function createCapturePieces(world: World) {
  const rest = world.rest.write[0];
  const cells = (count: number) =>
    storage(new StorageBufferAttribute(new Uint32Array(count), 1), "uint", count).toAtomic();
  const names = cells(world.slotCount);
  const sizes = cells(world.slotCount);
  // Per plate, the size of its largest piece. Entry 0 is the flag.
  const largest = cells(PLATE_SIM_MAX_PLATES + 1);
  const unsettled = largest.element(uint(0));
  const small = uint(Math.floor(world.cellCount * LARGEST_PIECE));
  const nameOf = (slot: unknown) => atomicLoad(names.element(slot as never));

  const start = world.forEachCell((slot) => {
    atomicStore(names.element(slot), slot);
    atomicStore(sizes.element(slot), uint(0));
    atomicStore(largest.element(uint(rest.element(slot).w)), uint(0));
    atomicStore(unsettled, uint(0));
  });

  const join = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    If(mine.greaterThan(0.5), () => {
      const was = nameOf(slot).toVar();
      const least = was.toVar();
      world.forEachNeighbour(cell, (neighbour) => {
        If(rest.element(neighbour).w.equal(mine), () => {
          least.assign(min(least, nameOf(neighbour)));
        });
      });
      least.assign(nameOf(least));
      least.assign(nameOf(least));
      If(least.lessThan(was), () => {
        atomicMin(names.element(slot), least);
        atomicMin(names.element(was), least);
      });
    });
  });

  const count = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    If(mine.greaterThan(0.5), () => {
      const name = nameOf(slot).toVar();
      atomicAdd(sizes.element(name), uint(1));
      world.forEachNeighbour(cell, (neighbour) => {
        If(rest.element(neighbour).w.equal(mine).and(nameOf(neighbour).notEqual(name)), () => {
          atomicStore(unsettled, uint(1));
        });
      });
    });
  });

  const note = world.forEachCell((slot) => {
    const mine = rest.element(slot).w.toVar();
    If(mine.greaterThan(0.5), () => {
      atomicMax(largest.element(uint(mine)), atomicLoad(sizes.element(nameOf(slot))));
    });
  });

  // Whether a cell of this plate, in the piece of this name, is there to stay.
  const settled = (plate: unknown, name: unknown) => {
    const size = atomicLoad(sizes.element(name as never)).toVar();
    return size
      .greaterThanEqual(atomicLoad(largest.element(uint(plate as never))))
      .or(size.greaterThanEqual(small));
  };
  const capture = world.forEachCell((slot, cell) => {
    const parcel = rest.element(slot).toVar();
    const mine = parcel.w.toVar();
    If(mine.greaterThan(0.5).and(atomicLoad(unsettled).equal(uint(0))), () => {
      If(settled(mine, nameOf(slot)).not(), () => {
        const to = float(0).toVar();
        const toName = uint(0).toVar();
        world.forEachNeighbour(cell, (neighbour) => {
          const theirs = rest.element(neighbour).w.toVar();
          const theirName = nameOf(neighbour).toVar();
          If(
            to
              .lessThan(0.5)
              .and(theirs.greaterThan(0.5))
              .and(theirs.notEqual(mine))
              .and(settled(theirs, theirName)),
            () => {
              to.assign(theirs);
              toName.assign(theirName);
            },
          );
        });
        If(to.greaterThan(0.5), () => {
          const center = hexCenter(cell, int(world.level));
          rest
            .element(slot)
            .assign(packRest(turnBack(world.plateRotation(to), center), parcel.z, to));
          atomicStore(names.element(slot), toName);
        });
      });
    });
  });

  // Fingers. How far each cell is from its plate's edge, in cells, up to `reach`.
  const reach = Math.max(2, Math.round(NARROWEST_KM / 2 / world.cellKm));
  const depth = cells(world.slotCount);
  // How far each cell is inside its plate's body and the ground within
  // `reach` of it: none for a cell in a finger.
  const body = cells(world.slotCount);
  const edge = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    const deep = uint(reach).toVar();
    world.forEachNeighbour(cell, (neighbour) => {
      const theirs = rest.element(neighbour).w;
      If(theirs.greaterThan(0.5).and(theirs.notEqual(mine)), () => {
        deep.assign(uint(0));
      });
    });
    atomicStore(depth.element(slot), deep);
    atomicStore(body.element(slot), uint(0));
  });
  const deepen = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    const least = atomicLoad(depth.element(slot)).toVar();
    world.forEachNeighbour(cell, (neighbour) => {
      If(rest.element(neighbour).w.equal(mine), () => {
        least.assign(min(least, atomicLoad(depth.element(neighbour)).add(uint(1))));
      });
    });
    atomicMin(depth.element(slot), least);
  });
  const core = world.forEachCell((slot) => {
    If(atomicLoad(depth.element(slot)).greaterThanEqual(uint(reach)), () => {
      atomicStore(body.element(slot), uint(reach + 1));
    });
  });
  const widen = world.forEachCell((slot, cell) => {
    const mine = rest.element(slot).w.toVar();
    const most = atomicLoad(body.element(slot)).toVar();
    world.forEachNeighbour(cell, (neighbour) => {
      const theirs = atomicLoad(body.element(neighbour)).toVar();
      If(
        rest
          .element(neighbour)
          .w.equal(mine)
          .and(theirs.greaterThan(most.add(uint(1)))),
        () => {
          most.assign(theirs.sub(uint(1)));
        },
      );
    });
    atomicMax(body.element(slot), most);
  });
  const dock = world.forEachCell((slot, cell) => {
    const parcel = rest.element(slot).toVar();
    const mine = parcel.w.toVar();
    If(mine.greaterThan(0.5).and(atomicLoad(body.element(slot)).equal(uint(0))), () => {
      const to = float(0).toVar();
      world.forEachNeighbour(cell, (neighbour) => {
        const theirs = rest.element(neighbour).w.toVar();
        If(
          to
            .lessThan(0.5)
            .and(theirs.greaterThan(0.5))
            .and(theirs.notEqual(mine))
            .and(atomicLoad(body.element(neighbour)).greaterThan(uint(0))),
          () => {
            to.assign(theirs);
          },
        );
      });
      If(to.greaterThan(0.5), () => {
        const center = hexCenter(cell, int(world.level));
        rest
          .element(slot)
          .assign(packRest(turnBack(world.plateRotation(to), center), parcel.z, to));
        atomicStore(body.element(slot), uint(1));
      });
    });
  });

  const passes = { start, join, count, note, capture, edge, deepen, core, widen, dock };
  for (const [name, pass] of Object.entries(passes)) {
    pass.setName(`plateSimPieces${name}${world.level}`);
  }
  // Names cross a plate in a number of rounds that grows slowly with its
  // width in cells, which doubles with each level.
  const rounds = 12 + 3 * world.level;
  return {
    run: (renderer: WebGPURenderer) => {
      renderer.compute(start);
      for (let k = 0; k < rounds; k++) renderer.compute(join);
      renderer.compute(count);
      renderer.compute(note);
      for (let k = 0; k < RINGS; k++) renderer.compute(capture);
      renderer.compute(edge);
      for (let k = 0; k < reach; k++) renderer.compute(deepen);
      renderer.compute(core);
      for (let k = 0; k < reach; k++) renderer.compute(widen);
      for (let k = 0; k < reach; k++) renderer.compute(dock);
    },
    dispose: () => {
      for (const pass of Object.values(passes)) pass.dispose();
    },
  };
}

export type CapturePieces = ReturnType<typeof createCapturePieces>;
