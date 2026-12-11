import { abs, dot, float, mx_noise_float, mx_noise_vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import type { World } from "../world";

/**
 * How many times further a fold runs than it stands from the next: the
 * ridges of a fold belt are several times longer than they are apart.
 * By eye from the Earth's belts; see `docs/earthTuned.md`.
 */
export const FOLD_RUNS = 6;
/**
 * How far a fold line stands above the ground half way to the next, as
 * a share of how high the range stands over the sea: about as far as
 * the range stands, at most. Fitted to the Earth's great ranges, whose
 * valleys lie a few kilometres below their crests; see
 * `docs/earthTuned.md`.
 */
export const FOLD_SHARE = 1;
/** How far a fold strays from a ruled line, in fold spacings. */
const FOLD_STRAYS = 0.35;

/**
 * Folds: where over-thick crust gives way.
 *
 * Crust stacked up by a collision does not settle into a level table. It
 * buckles and breaks along lines that run across the push, a few crustal
 * thicknesses apart (`world.foldFrequency`), and stands higher along
 * them than between them. This says where those lines lie for a parcel
 * pushed along `push`, from 1 on a line to -1 half way between two.
 *
 * Which rock gives way is a matter of the rock, so the pattern is looked
 * up at the parcel's rest position, like `crustGrain`, and belongs to
 * the crust: it travels with the plate, and it is the same line whichever
 * end of `push` it is pushed from. It is plain noise, stretched along the
 * line so that it changes quickly across the folds and slowly along
 * them, and folded over at its middle so that the lines are narrow.
 */
export function foldAt(world: World, position: Node, push: Node): Node {
  const f = world.foldFrequency;
  // Rock is not ruled: the place is nudged first, the same way whatever the push.
  const place = position
    .add(mx_noise_vec3(position.mul(f / FOLD_RUNS)).mul(FOLD_STRAYS / f))
    .toVar();
  const where = place
    .mul(f / FOLD_RUNS)
    .add(push.mul(dot(place, push).mul(f * (1 - 1 / FOLD_RUNS))));
  return float(1).sub(abs(mx_noise_float(where)).mul(2));
}
