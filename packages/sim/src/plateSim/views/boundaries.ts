import { If, abs, cross, dot, float, length, max, mix, select, vec2, vec3 } from "three/tsl";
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
/** How far either side of its point a cell's piece of boundary is drawn, in cells. */
const PIECE = 0.75;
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
  // Each cell near a boundary holds one straight piece of it: a point on
  // the line and the way across. A piece is good only near its point (run
  // on as an endless line it shoots off past every bend as a spike), so
  // each is taken as a short stretch, `PIECE` cells either way, and the
  // place is as far from the boundary as from the nearest stretch among
  // the cells around. Together the stretches make one unbroken line.
  const nearest = float(1e9).toVar();
  const across = vec3(0, 0, 1).toVar();
  const known = float(0).toVar();
  If(boundaries.greaterThan(0.5), () => {
    for (const cell of world.jitterNodes.surfaceCells(direction)) {
      const piece = unpackBoundary(lines.read.element(cell.slot).toVar());
      If(piece.near.and(cell.spread.greaterThan(0)), () => {
        // The way across and the way along, on the ground here.
        const way = piece.across
          .sub(direction.mul(dot(piece.across, direction)))
          .normalize()
          .toVar();
        const from = direction.sub(piece.anchor).toVar();
        const off = dot(from, way).toVar();
        const run = dot(from, cross(direction, way)).toVar();
        const past = max(abs(run).sub(world.cellAngle * PIECE), 0);
        const far = length(vec2(off, past)).toVar();
        If(far.lessThan(abs(nearest)), () => {
          nearest.assign(far.mul(select(off.lessThan(0), float(-1), float(1))));
          across.assign(way);
          known.assign(piece.known);
        });
      });
    }
  });
  const line = { near: abs(nearest).lessThan(1e8), known };
  const offset = nearest;
  const distance = offset.mul(PLANET_RADIUS_KM).toVar();

  const closing = closingShare(world.fault.read.element(sample.picked).x).toVar();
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
  const along = abs(cross(direction, across)).toVar();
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
