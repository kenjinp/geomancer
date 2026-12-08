import { abs, cross, dot, float, mix, select, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { PLANET_RADIUS_KM } from "../constants";
import { rgb, closingShare } from "../crust";
import { type BoundaryLines, unpackBoundary } from "../systems/boundaryLines";
import { PLATE_SIM_BOUNDARIES } from "../types";
import type { World } from "../world";
import type { Sample } from "./sample";

/** Plates closing or parting more head-on than this are convergent or divergent; the rest slide past. */
const HEAD_ON = 0.4;
/** A tooth's height and the gap from one to the next, in line half-widths. */
const TOOTH_HEIGHT = 5.5;
const TOOTH_SPACING = 13;
/** The pale edge round a line, in line half-widths, and how pale. */
const CASING = 0.9;

/**
 * Plate boundaries drawn over a view the way a plate map draws them: a line
 * coloured by what the plates either side are doing, with teeth on a
 * convergent boundary pointing onto the plate that rides over.
 *
 * `systems/boundaryLines.ts` gives the nearest point of the boundary and
 * the way across it; `systems/faults.ts` gives how head-on the plates meet.
 * The line has a pale edge so that it reads on dark sea and pale land
 * alike. Returns `color` with the boundaries on it.
 */
export function drawBoundaries(
  world: World,
  lines: BoundaryLines,
  sample: Sample,
  color: Node,
): Node {
  const [convergent, divergent, transform] = PLATE_SIM_BOUNDARIES.map((kind) =>
    rgb(Number.parseInt(kind.color.slice(1), 16)),
  );
  const { boundaries, boundaryWidth } = world.uniforms;
  const { direction } = sample;
  const line = unpackBoundary(lines.read.element(sample.slot).toVar());
  // The way across, along the ground here.
  const across = line.across
    .sub(direction.mul(dot(line.across, direction)))
    .normalize()
    .toVar();
  const offset = dot(direction.sub(line.anchor), across).toVar();
  const distance = offset.mul(PLANET_RADIUS_KM).toVar();

  const closing = closingShare(world.fault.read.element(sample.slot).x).toVar();
  const meeting = closing.greaterThan(HEAD_ON);
  const paint = select(
    meeting,
    convergent,
    select(closing.lessThan(-HEAD_ON), divergent, transform),
  );

  // Teeth are spaced by whichever of x, y and z changes fastest along the
  // boundary, with the part of that change that comes from moving across
  // the boundary taken out, so the teeth stand square to the line. The
  // spacing is in that coordinate, not along the boundary itself, so that
  // it does not jump with every small turn of the line: teeth are up to
  // 1.7 times further apart where the boundary runs between the axes.
  const along = abs(cross(line.anchor, line.across)).toVar();
  const useX = along.x.greaterThanEqual(along.y).and(along.x.greaterThanEqual(along.z));
  const useY = along.y.greaterThanEqual(along.z);
  const pick = (v: Node) => select(useX, v.x, select(useY, v.y, v.z));
  const run = pick(direction.sub(across.mul(offset))).mul(PLANET_RADIUS_KM);
  const beat = run.div(boundaryWidth.mul(TOOTH_SPACING)).fract();
  // 1 at the middle of a tooth, 0 at its ends and between teeth.
  const tooth = float(1)
    .sub(abs(beat.mul(2).sub(1)).mul(2))
    .max(0);
  const toothed = meeting.and(line.known.greaterThan(0.5));
  const inside = (margin: Node) =>
    abs(distance)
      .lessThan(boundaryWidth.add(margin))
      .or(
        toothed
          .and(distance.greaterThan(0))
          .and(distance.lessThan(tooth.mul(boundaryWidth).mul(TOOTH_HEIGHT).add(margin))),
      );
  const casing = boundaryWidth.mul(CASING);
  const cased = mix(color, vec3(0.92), 0.85);
  const drawn = select(inside(float(0)), paint, select(inside(casing), cased, color));
  return select(line.near.and(boundaries.greaterThan(0.5)), drawn, color);
}
