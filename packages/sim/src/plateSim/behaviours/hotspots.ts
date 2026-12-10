import { If, clamp, dot, float, int, max, mx_noise_float, smoothstep } from "three/tsl";
import type { Node } from "three/webgpu";
import { PLANET_RADIUS_KM, PLATE_SIM_MAX_HOTSPOTS } from "../constants";
import type { World } from "../world";

/**
 * Hotspots: fixed points in space where the mantle wells up.
 *
 * The plates slide over them, and three things keep the trail from being a
 * ruled line:
 *
 * - A plume surges and rests (`pulseHotspots`), so a trail comes in runs
 *   with gaps between them.
 * - A plume is strongest at its middle and fades to nothing at its edge.
 * - Magma only breaks through where the crust lets it (`ventAt`), so a run
 *   is a string of separate volcanoes: one builds while it sits over the
 *   plume, the plate carries it off, and the next vent along takes over.
 *
 * Each hotspot is stored as (position, 0 when unlit, otherwise 1 + how hard
 * it is surging right now).
 */

/** A plume at the top of a surge on the top of its swell pushes this hard. */
const MOST = 2.2;

/** How hard the plume under a point is pushing (0 if none or resting, up to `MOST`). */
export function plumeAt(world: World, direction: Node): Node {
  const plume = float(0).toVar();
  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    const hotspot = world.hotspots.node.element(int(h)).toVar();
    const nearness = dot(direction, hotspot.xyz).toVar();
    If(hotspot.w.greaterThan(0.5).and(nearness.greaterThan(world.hotspotReach)), () => {
      const middle = smoothstep(world.hotspotReach, 1, nearness);
      plume.assign(max(plume, hotspot.w.sub(1).mul(middle.mul(0.8).add(0.2))));
    });
  }
  return plume;
}

/** Whether a point is over a lit hotspot, surging or not. */
export function overHotspot(world: World, direction: Node): Node {
  const over = float(0).toVar();
  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    const hotspot = world.hotspots.node.element(int(h)).toVar();
    If(
      hotspot.w.greaterThan(0.5).and(dot(direction, hotspot.xyz).greaterThan(world.hotspotReach)),
      () => {
        over.assign(1);
      },
    );
  }
  return over.greaterThan(0.5);
}

/**
 * How readily magma breaks through a piece of crust: weak patches a
 * hundred kilometres or so across (never less than a couple of cells) with
 * nothing between them. Magma takes the easiest way up, so what a patch
 * lets through comes out at its weakest point and little anywhere else:
 * this is 0 over most of a patch and `VENT_GATHERS` at its middle, which
 * is about as much in all as if the whole patch let it through evenly.
 * Looked up at the rest position, so the vents belong to the crust and
 * ride with the plate.
 */
const VENT_GATHERS = 4;
export function ventAt(world: World, restPosition: Node): Node {
  const patchKm = Math.max(110, world.cellKm * 2);
  const weakness = mx_noise_float(restPosition.mul(PLANET_RADIUS_KM / patchKm).add(31.7));
  const middle = clamp(weakness.sub(0.15).div(0.25), 0, 1);
  return middle.mul(middle).mul(middle).mul(VENT_GATHERS);
}

/**
 * Set how hard each hotspot is surging at a time (million years); `lit` is
 * how many are switched on. Each has its own rhythm: a surge every 8 to 18
 * million years with a rest after it, stronger or weaker with a swell of
 * 40 to 90.
 */
export function pulseHotspots(world: World, lit: number, time: number) {
  const { data } = world.hotspots;
  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    if (h >= lit) {
      data[h * 4 + 3] = 0;
      continue;
    }
    // Fixed, different numbers for each hotspot.
    const a = (h * 0.618034 + 0.13) % 1;
    const b = (h * 0.414214 + 0.57) % 1;
    const surge = 0.5 + 0.5 * Math.sin((time / (8 + 10 * a) + b) * Math.PI * 2);
    const swell = 0.5 + 0.5 * Math.sin((time / (40 + 50 * b) + a) * Math.PI * 2);
    // A surge is a burst: on for the top of each cycle and off between,
    // however high the swell, which only sets how strong the burst is.
    const burst = Math.min(Math.max((surge - 0.6) / 0.25, 0), 1);
    const strength = burst * (0.4 + 0.6 * swell) * MOST;
    data[h * 4 + 3] = 1 + strength;
  }
  world.hotspots.upload();
}
