import { cross, float, floor, fract, length, max, normalize, sin, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

/** How many steps back along the flow each point is traced. */
const STEPS = 24;
/** The length of a step in a flow of the usual speed, in radians: slow flows draw shorter lines. No step is longer than a seed is wide, or the lines would break into beads. */
const STEP = (0.3 * Math.PI) / 180;
/** Seeds are scattered on a lattice this fine: cells about 0.8° across. */
const SEEDS = 70;
/** The share of the lattice's cells that seed a line, and a seed's size in cells. */
const DENSITY = 0.3;
const SEED_SIZE = 0.22;
/** How many times a second a line runs its length. */
const RATE = 0.35;

const scatter = (cell: Node, a: number, b: number, c: number) =>
  fract(sin(cell.dot(vec3(a, b, c))).mul(43758.5453));

/**
 * Moving lines that show which way a flow runs, as bright heads with
 * fading tails: 0 where there is none, 1 at a head.
 *
 * Nothing is kept from frame to frame. Seeds are fixed points scattered
 * over the planet; each sends a head down the flow again and again. A
 * point is lit if, tracing back up the flow from it, a seed is found the
 * right distance away for its head to be passing now.
 *
 * `flowAt` gives the flow at a place, east and north; `typical` is the
 * speed at which a line is drawn at its usual length.
 */
export function flowLines(
  direction: Node,
  flowAt: (at: Node) => Node,
  typical: number,
  time: Node,
): Node {
  const at = vec3(direction).toVar();
  const lit = float(0).toVar();
  for (let k = 0; k < STEPS; k++) {
    const flow = flowAt(at).toVar();
    const speed = max(length(flow), 1e-4).toVar();
    const place = at.mul(SEEDS).toVar();
    const cell = floor(place).toVar();
    const seeded = scatter(cell, 127.1, 311.7, 74.7)
      .lessThan(DENSITY)
      .and(length(place.sub(cell).sub(0.5)).lessThan(SEED_SIZE));
    // How far behind its head this point is, as a share of the line: 0 at the head.
    const behind = fract(
      time
        .mul(RATE)
        .add(scatter(cell, 269.5, 183.3, 246.1))
        .sub(k / STEPS),
    );
    lit.addAssign(seeded.select(float(1).sub(behind).pow(2), float(0)));
    const east = normalize(vec3(at.y.negate(), at.x, 0).add(vec3(1e-6, 0, 0)));
    const north = cross(at, east);
    const stride = speed.div(typical).clamp(0.3, 1.1).mul(STEP);
    at.assign(normalize(at.sub(east.mul(flow.x).add(north.mul(flow.y)).div(speed).mul(stride))));
  }
  return lit.min(1);
}
