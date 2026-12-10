import { hexCenter } from "@geomancer/hex";
import type { WebGPURenderer } from "three/webgpu";
import { COUNTERS_PER_PLATE, PLATE_SIM_MAX_PLATES } from "../constants";
import type { CapturePieces } from "../systems/capturePieces";
import type { Clock, Plate } from "../types";
import type { World } from "../world";

/**
 * A plate cut in two is two plates.
 *
 * A plate is one piece of lithosphere: forces reach across it because it
 * is joined up. When another plate overrides it right across, or a
 * trench eats through its middle, what is left either side has nothing to
 * pass a push or a pull through, and each side goes its own way from then
 * on. The Farallon plate went like this: the Americas rode over its
 * middle, and Juan de Fuca, Cocos and Nazca are what is left of it.
 *
 * Small bits cut off are captured by the plate around them
 * (`systems/capturePieces.ts`). A piece too large for that becomes a plate
 * here: it starts out moving as the plate it was part of, with that
 * plate's mantle beneath it, and from the next balance of forces on it is
 * driven by its own ridges and slabs.
 */
export function partPlates(
  world: World,
  renderer: WebGPURenderer,
  pieces: CapturePieces,
  cut: Awaited<ReturnType<CapturePieces["cutOff"]>>,
  plates: Plate[],
  totals: Uint32Array,
  clock: Clock,
) {
  const center: [number, number, number] = [0, 0, 0];
  let parted = false;
  for (const piece of cut) {
    const parent = plates[piece.plate];
    // An arc out opening its basin is joined to its plate again soon enough (`plates/backArc.ts`).
    if (!parent?.active || parent.arcOf !== undefined) continue;
    let free = plates.findIndex((plate) => !plate.active);
    if (free < 0 && plates.length < PLATE_SIM_MAX_PLATES) free = plates.length;
    if (free < 0) break;
    // A place inside the piece, as a rest position: where its cell would be with the plate turned back.
    hexCenter(
      (piece.slot % world.width) - world.n,
      Math.floor(piece.slot / world.width) - world.n,
      world.level,
      center,
    );
    const [x, y, z, w] = parent.rotation;
    const t = [
      2 * (center[1] * z - center[2] * y),
      2 * (center[2] * x - center[0] * z),
      2 * (center[0] * y - center[1] * x),
    ];
    const anchor: [number, number, number] = [
      center[0] + w * t[0] + (t[1] * z - t[2] * y),
      center[1] + w * t[1] + (t[2] * x - t[0] * z),
      center[2] + w * t[2] + (t[0] * y - t[1] * x),
    ];
    plates[free] = {
      active: true,
      rotation: [...parent.rotation],
      anchor,
      spin: [...parent.spin],
      load: [0, 0, 0],
      flow: [...parent.flow],
      flowTarget: [...parent.flowTarget],
      strain: parent.strain,
      relieved: parent.relieved,
      weight: parent.weight,
      seaAge: parent.seaAge,
      rankAge: parent.rankAge,
    };
    // The slot may have belonged to a retired plate: start its census afresh.
    for (let k = 0; k < COUNTERS_PER_PLATE; k++)
      clock.lastCounters[free * COUNTERS_PER_PLATE + k] = totals[free * COUNTERS_PER_PLATE + k];
    pieces.part(renderer, piece.slot, piece.plate, free);
    parted = true;
  }
  return parted;
}
