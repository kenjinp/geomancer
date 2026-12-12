import type { PlateSim } from "@geomancer/sim/plateSim";
import type { WebGPURenderer } from "three/webgpu";
import type { RootState } from "@react-three/fiber";
import { EARTH_AUTHALIC_RADIUS } from "@/constants";
import store, { MapLayer } from "@/state/Context";
/** Boundary lines are never thinner than this either side, in km: about a cell at level 9. */
const MIN_BOUNDARY_KM = 12;
/** Half the width of a boundary line on screen, in pixels. */
const BOUNDARY_PIXELS = 2;

export function updateView(
  sim: PlateSim,
  renderer: WebGPURenderer,
  getThree: () => RootState,
  now: number,
) {
  // Boundary lines keep their width on screen: wider on the ground from further off.
  const { camera, size } = getThree();
  const fov = "fov" in camera ? (camera.fov * Math.PI) / 180 : Math.PI / 3;
  const altitudeKm = Math.max((camera.position.length() - EARTH_AUTHALIC_RADIUS) / 1000, 1);
  const kmPerPixel = (altitudeKm * 2 * Math.tan(fov / 2)) / size.height;
  sim.setBoundaries(
    store.getState().mapLayers.includes(MapLayer.BOUNDARIES),
    Math.max(BOUNDARY_PIXELS * kmPerPixel, MIN_BOUNDARY_KM),
  );
  sim.setHillshade(store.getState().mapLayers.includes(MapLayer.HILLSHADE));
  sim.setRivers(store.getState().mapLayers.includes(MapLayer.RIVERS));
  sim.traceBoundaries(renderer);
  // Kept small, so that the GPU's single-precision numbers still tell one frame from the next.
  sim.setFlowTime((now / 1000) % 1000);
}
