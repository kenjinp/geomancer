import { createCubeSphereTopology, createState, update } from "@hello-terrain/three";
import { expect, test } from "vitest";
import { tileLod, tileSettings } from "./tiles";

const radius = 6_371_007.2;
const fov = (75 * Math.PI) / 180;

test("4K ground views reach walking detail without exhausting the quadtree", () => {
  const sphere = createCubeSphereTopology({ radius, invert: false });
  const tree = createState(tileSettings, sphere);
  // Include the initial camera direction on a cube edge and a near-corner
  // position where more than two thousand tiles can be visible to the tree.
  for (const direction of [
    [1, 0, 1],
    [1, 1, 5 / 6],
    [-1, -0.2, 0.9],
    [0, 1, 0],
  ]) {
    const scale = (radius + 1.7) / Math.hypot(...direction);
    const [x, y, z] = direction.map((value) => value * scale);
    const leaves = update(tree, sphere, {
      cameraOrigin: { x, y, z },
      ...tileLod(2160, fov, true),
    });
    expect(tree.store.nodesUsed).toBeLessThan(tileSettings.maxNodes - 3);
    expect(Math.max(...leaves.level.subarray(0, leaves.count))).toBe(tileSettings.maxLevel);
  }
});

test("orbit and ordinary-size ground views keep the original pixel threshold", () => {
  expect(tileLod(2160, fov, false).targetPixels).toBe(160);
  expect(tileLod(1080, fov, true).targetPixels).toBe(160);
});
