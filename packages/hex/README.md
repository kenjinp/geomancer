# @geomancer/hex

A table-free hierarchical hexagonal grid on the sphere, with identical CPU (TypeScript) and GPU ([TSL](https://github.com/mrdoob/three.js/wiki/Three.js-Shading-Language)) implementations.

Find the hex cell of a point, its neighbours, its parent and its children — in a fragment shader if you like. A cell is two integers and a level; there are no lookup textures and no 64-bit ids.

## Quick start

```ts
import { hexLocate, hexNeighbors, hexParent } from "@geomancer/hex";

const cell = [0, 0];
hexLocate(x, y, z, 12, cell); // cell containing a direction, level 12

const neighbours = new Int32Array(12);
const count = hexNeighbors(cell[0], cell[1], 12, neighbours); // 6, or 4 at a square cell

hexParent(cell[0], cell[1], 12, cell); // now the level-11 parent
```

```ts
import { hexBorderUV, hexHash, hexLocateUV, octEncode } from "@geomancer/hex/tsl";

// Per pixel, in a fragment shader:
const uv = octEncode(positionWorld).toVar();
const cell = hexLocateUV(uv, int(6));
```

## Spatial hash

Index a million sized things and ask "what is near this point" with three cell lookups per level:

```ts
import { buildHexGrid } from "@geomancer/hex";
import { createHexGridNodes } from "@geomancer/hex/tsl";

const grid = buildHexGrid(items); // Float32Array of [x, y, z, reach]
const gridNodes = createHexGridNodes(grid);

gridNodes.forEachNear(direction, (item) => {
  // item: vec4(x, y, z, reach)
});
```

## How it works

The sphere is unfolded onto a square with an equal-area octahedral map, where the triangular lattice of a subdivided octahedron becomes the integer lattice. Cells are `(i, j)` with `i, j ∈ [-2^level, 2^level]`; the hierarchy is aperture 4. Every cell is a hexagon except six squares (the poles and four points on the equator).

The map uses no trigonometric functions — WGSL only guarantees `atan`/`sin`/`cos` to about 5e-4 — so CPU and GPU agree to float rounding.

## Development

```bash
pnpm test        # CPU test-suite, including pole and seam cases
pnpm bench       # CPU micro-benchmarks
pnpm diagrams    # regenerate the docs diagrams from the library's own math
```

Full documentation: http://hello-terrain.kenny.wtf/docs/hex
