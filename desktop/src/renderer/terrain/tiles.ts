// The quadtree and the instanced mesh allocate separately. Both need to
// cover all six faces, even when the camera is standing on a face edge.
export const tileSettings = {
  maxLevel: 18,
  maxNodes: 4096,
  innerTileSegments: 13,
};

const TILE_PIXELS = 160;
// Near the surface, ratios above five can exhaust the tree before the
// camera's face is visited. Leave room for balancing adjacent levels.
const MAX_GROUND_REFINEMENT = 4.5;

export function tileLod(height: number, fov: number, ground: boolean) {
  const projectionFactor = height / (2 * Math.tan(fov / 2));
  return {
    mode: "screen" as const,
    projectionFactor,
    targetPixels: ground
      ? Math.max(TILE_PIXELS, projectionFactor / MAX_GROUND_REFINEMENT)
      : TILE_PIXELS,
  };
}
