import { mix, select, smoothstep } from "three/tsl";
import type { Node } from "three/webgpu";
import { rgb } from "../crust";
import type { Grade } from "../systems/grade";
import type { World } from "../world";
import type { Sample } from "./sample";

/** A river is drawn once this much land drains through a cell, in square km, */
const SMALLEST_RIVER = 8_000;
/** and at full strength from this much. */
const GREAT_RIVER = 150_000;

/**
 * Rivers drawn over a view: the cells on land that the most land drains
 * through (`systems/grade.ts`), stronger the larger the basin. A river is
 * a cell wide, which is all the simulation knows of it. Returns `color`
 * with the rivers on it.
 */
export function drawRivers(world: World, grade: Grade, sample: Sample, color: Node): Node {
  const basin = grade.read.element(sample.slot).y.mul(grade.cellArea);
  const strength = smoothstep(SMALLEST_RIVER, GREAT_RIVER, basin).mul(0.6).add(0.4);
  const river = mix(color, rgb(0x2f7fd0), strength);
  return select(
    sample.land.and(basin.greaterThan(SMALLEST_RIVER)).and(world.uniforms.rivers.greaterThan(0.5)),
    river,
    color,
  );
}
