import { atomicLoad, atomicStore, Fn, If, instanceIndex, Loop, storage, uint } from "three/tsl";
import type { Node } from "three/webgpu";
import { COUNTERS_IN_ALL, COUNTER_PAIRS, COUNTERS_PER_PLATE } from "../constants";
import type { createResources } from "../resources";

// Both reductions use a power of two so consecutive invocations update
// independent words. On smaller grids the extra dispatch costs more than it saves.
export const counterBanks = (level: number) => (level >= 8 ? 32 : 1);
export const counterBank = (banks: number) => uint(instanceIndex).bitAnd(uint(banks - 1));

/** Spread hot per-plate atomics across lanes. The sparse pair table only needs
 * one copy. Both fit in one binding, even on the eight-storage-buffer path. */
export function createPlateCounters(level: number, resources: ReturnType<typeof createResources>) {
  const banks = counterBanks(level);
  const extra = (banks - 1) * COUNTER_PAIRS;
  const data = new Uint32Array(COUNTERS_IN_ALL);
  const attribute = resources.buffer("state", data, 1);
  const totals = storage(attribute, "uint", COUNTERS_IN_ALL).toAtomic();
  const partials = extra
    ? resources.buffer("counterBanks", new Uint32Array(COUNTERS_IN_ALL + extra), 1)
    : attribute;
  const node = extra ? storage(partials, "uint", COUNTERS_IN_ALL + extra).toAtomic() : totals;

  // Counters are cumulative. Unsigned addition modulo 2^32 also preserves
  // signed fixed-point deltas and wraparound between consecutive censuses.
  const reduce = extra
    ? resources.own(
        Fn(() => {
          const at = uint(instanceIndex);
          const striped = at.lessThan(uint(COUNTER_PAIRS));
          const sum = atomicLoad(node.element(striped.select(at, at.add(uint(extra))))).toVar();
          If(striped, () => {
            Loop({ start: 1, end: banks }, ({ i }) => {
              sum.addAssign(atomicLoad(node.element(at.add(uint(i).mul(uint(COUNTER_PAIRS))))));
            });
          });
          atomicStore(totals.element(at), sum);
        })()
          .compute(COUNTERS_IN_ALL)
          .setName("plateSimReduce"),
      )
    : undefined;

  return {
    node,
    totals,
    data,
    attribute,
    reduce,
    pairOffset: banks * COUNTER_PAIRS,
    row(plate: Node) {
      const base = uint(plate.sub(1)).mul(uint(COUNTERS_PER_PLATE));
      if (!extra) return base;
      const bank = counterBank(banks);
      return base.add(bank.mul(uint(COUNTER_PAIRS)));
    },
    reset() {
      // GPU writes never change the zero-filled CPU mirror.
      partials.needsUpdate = true;
    },
  };
}
