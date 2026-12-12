import type { PlateSim } from "@geomancer/sim/plateSim";
import type { WebGPURenderer } from "three/webgpu";
import { latLon, type Direction } from "../../lib/coordinate-systems/planet";
import { categoryOfTile } from "../../mapModes/index";
import store, { setState, toggleCategory } from "../../state/Context";

export type Target = {
  cell: ReturnType<PlateSim["pick"]>;
  direction: Direction;
  clicked?: boolean;
};
type Ref = { current: Target | null };
export function inspectionController(
  sim: PlateSim,
  renderer: WebGPURenderer,
  pointer: Ref,
  picked: Ref,
  signal: AbortSignal,
) {
  let inspectedAt = 0;
  let selectedAt = 0;

  const inactive = () => signal.aborted || store.getState().cameraMode !== "orbit";
  return async (now: number) => {
    if (inactive()) return;
    // The hovered tile is read back a few times a second: it changes as
    // the simulation runs, and as the pointer moves.
    const hovered = pointer.current;
    let inspected: Awaited<ReturnType<PlateSim["inspect"]>> | undefined;
    if (hovered && (hovered.clicked || now - inspectedAt > 120)) {
      inspectedAt = now;
      const { clicked } = hovered;
      hovered.clicked = false;
      const tile = await sim.inspect(renderer, hovered.cell);
      if (inactive()) return;
      inspected = tile;
      if (pointer.current?.cell.slot === hovered.cell.slot)
        setState({ hover: { ...latLon(pointer.current.direction), tile } });
      const category = clicked ? categoryOfTile(store.getState().mapMode, tile) : null;
      if (category !== null) toggleCategory(category);
      if (clicked && pointer.current) {
        const same = picked.current?.cell.slot === hovered.cell.slot;
        picked.current = same ? null : { cell: hovered.cell, direction: hovered.direction };
        setState({ selected: same ? null : { ...latLon(hovered.direction), tile } });
      }
    }
    // The picked tile is read again a few times a second, to watch it change.
    const chosen = picked.current;
    if (chosen && now - selectedAt > 300) {
      selectedAt = now;
      // A click may just have selected the tile we polled this frame.
      const tile =
        inspected && hovered?.cell.slot === chosen.cell.slot
          ? inspected
          : await sim.inspect(renderer, chosen.cell);
      if (inactive()) return;
      if (picked.current === chosen) setState({ selected: { ...latLon(chosen.direction), tile } });
    }
  };
}
