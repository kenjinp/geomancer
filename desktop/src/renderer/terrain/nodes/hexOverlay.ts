import { hexBorderUV, hexHash, hexLocateUV, octEncode } from "@geomancer/hex/tsl";
import { float, int, mix, smoothstep, uint, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

/**
 * Uniforms driving the hex overlay. They are plain uniforms (rather than baked
 * constants) so changing the level never recompiles the
 * terrain material.
 */
export function createHexOverlayUniforms() {
  return {
    /** Grid level of `@geomancer/hex`. */
    level: uniform(int(10)),
    /** 1 draws the cell borders, 0 hides them. */
    gridOpacity: uniform(1),
    /** 1 tints every cell with its hash colour, 0 leaves the base colour. */
    cellColorOpacity: uniform(0),
  };
}

export type HexOverlayUniforms = ReturnType<typeof createHexOverlayUniforms>;

/** Stable pseudo-random colour for a cell, from the library's 32-bit hash. */
function hexCellColor(cell: Node, level: Node): Node {
  const hash = hexHash(cell, level).toVar();
  const channel = (shift: number) =>
    float(hash.shiftRight(uint(shift)).bitAnd(uint(0xff))).div(255);
  return vec3(channel(0), channel(8), channel(16));
}

/**
 * Composite the hex grid onto a base colour.
 *
 * `direction` is the fragment's direction from the planet centre (any
 * length). Everything is evaluated per pixel from two integers and a level,
 * with no lookup textures.
 */
export function applyHexOverlay(
  baseColor: Node,
  direction: Node,
  uniforms: HexOverlayUniforms,
): Node {
  const uv = octEncode(direction).toVar();
  const cell = hexLocateUV(uv, uniforms.level).toVar();
  // 0 at the cell centre, 1 on the border.
  const border = hexBorderUV(uv, uniforms.level).toVar();
  // Keep the line roughly one pixel-ish wide regardless of level.
  const width = border.fwidth().mul(1.5).max(0.02);
  const line = smoothstep(float(1).sub(width), float(1), border);

  const tinted = mix(
    baseColor,
    hexCellColor(cell, uniforms.level),
    uniforms.cellColorOpacity.mul(0.85),
  );
  return mix(tinted, vec3(0.04, 0.05, 0.06), line.mul(uniforms.gridOpacity).mul(0.7));
}
