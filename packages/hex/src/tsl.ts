/**
 * Hex-sphere on the GPU (TSL).
 *
 * Node-for-node mirror of `./core` and `./grid`. Everything here is plain
 * arithmetic on two integers per cell — no textures, no faces, no 64-bit
 * ids — so it can be used in vertex, fragment and compute stages alike.
 *
 * Cells are `ivec2(i, j)` plus an `int` level, exactly as on the CPU, and
 * `hexHash` is bit-identical to the CPU hash.
 */
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  bool,
  float,
  floor,
  int,
  ivec2,
  ivec3,
  length,
  max,
  min,
  select,
  sqrt,
  storage,
  uint,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { StorageBufferAttribute } from "three/webgpu";
import type { Node } from "three/webgpu";
import { HEX_ATAN_COEFFICIENTS, HEX_SIN_COEFFICIENTS } from "./core";
import type { HexGrid } from "./grid";

/** Loose alias: TSL nodes are dynamically typed. */
type N = Node;
type NodeOrNumber = N | number;

/** Neighbour step directions in folded (|i|, |j|) space; see `core.ts`. */
const DIR_I = [1, 0, -1, -1, 0, 1];
const DIR_J = [0, 1, 1, 0, -1, -1];

function toInt(value: NodeOrNumber): N {
  return typeof value === "number" ? int(value) : int(value);
}

/** `N = 2^level` as an int node. */
export function hexResolution(level: NodeOrNumber): N {
  return int(1).shiftLeft(toInt(level));
}

// ---------------------------------------------------------------------------
// Sphere <-> square
// ---------------------------------------------------------------------------

/** Horner evaluation of `x · Σ cₖ x²ᵏ`; same polynomials as the CPU module. */
function oddPolynomial(x: N, coefficients: number[]): N {
  const x2 = x.mul(x).toVar();
  let acc: N = float(coefficients[coefficients.length - 1]);
  for (let k = coefficients.length - 2; k >= 0; k--) acc = acc.mul(x2).add(coefficients[k]);
  return acc.mul(x);
}

/**
 * Equal-area octahedral map: direction (any length) -> `vec2(u, v)` in
 * `[-1, 1]²`. Two `sqrt`, two divisions and an 8-term polynomial; no
 * trigonometry, so every GPU agrees with the CPU to float rounding.
 */
export const octEncode = Fn(([direction]: [N]) => {
  const d = vec3(direction).toVar();
  const a3 = abs(d);
  const len = length(d);
  const r = sqrt(
    a3.x
      .mul(a3.x)
      .add(a3.y.mul(a3.y))
      .div(len.mul(len.add(a3.z))),
  );
  // Fraction of the quarter turn, (2/π)·atan2(|y|, |x|); the max() guards 0/0
  // at the poles.
  const ratio = min(a3.x, a3.y)
    .div(max(max(a3.x, a3.y), float(1e-30)))
    .toVar();
  const turn = oddPolynomial(ratio, HEX_ATAN_COEFFICIENTS).toVar();
  const b = r.mul(select(a3.y.greaterThan(a3.x), float(1).sub(turn), turn)).toVar();
  const a = r.sub(b);
  const south = d.z.lessThan(0);
  const a2 = select(south, float(1).sub(b), a);
  const b2 = select(south, float(1).sub(a), b);
  return vec2(select(d.x.lessThan(0), a2.negate(), a2), select(d.y.lessThan(0), b2.negate(), b2));
});

/** Inverse of {@link octEncode}: `vec2(u, v)` -> unit direction. */
export const octDecode = Fn(([uv]: [N]) => {
  const p = vec2(uv).toVar();
  const a0 = abs(p.x);
  const b0 = abs(p.y);
  const south = a0.add(b0).greaterThan(1);
  const a = select(south, float(1).sub(b0), a0);
  const b = select(south, float(1).sub(a0), b0);
  const r = a.add(b).toVar();
  const turn = b.div(max(r, float(1e-30))).toVar();
  const s = r.mul(sqrt(float(2).sub(r.mul(r)))).toVar();
  const z = float(1).sub(r.mul(r));
  return vec3(
    select(p.x.lessThan(0), s.negate(), s).mul(
      oddPolynomial(float(1).sub(turn).toVar(), HEX_SIN_COEFFICIENTS),
    ),
    select(p.y.lessThan(0), s.negate(), s).mul(oddPolynomial(turn, HEX_SIN_COEFFICIENTS)),
    select(south, z.negate(), z),
  );
});

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

/** Canonical representative of a cell (only matters on the folded outer edge). */
export const hexCanonical = Fn(([cell, level]: [N, N]) => {
  const c = ivec2(cell).toVar();
  const n = hexResolution(level);
  const onI = abs(c.x).equal(n);
  const onJ = abs(c.y).equal(n);
  return ivec2(select(onJ, abs(c.x), c.x), select(onI, abs(c.y), c.y));
});

/** `bool`: true for the 6 square cells (poles + 4 equatorial octahedron vertices). */
export const hexIsSingular = Fn(([cell, level]: [N, N]) => {
  const c = abs(ivec2(cell)).toVar();
  const n = hexResolution(level);
  return c.x
    .equal(0)
    .or(c.x.equal(n))
    .and(c.y.equal(0).or(c.y.equal(n)));
});

/** Folded hexagon rounding shared by {@link hexLocateUV} and {@link hexBorderUV}. */
function roundFolded(uv: N, level: N) {
  const n = hexResolution(level).toVar();
  const nf = float(n);
  const q = abs(uv.x).mul(nf).toVar();
  const r = abs(uv.y).mul(nf).toVar();
  const rq = floor(q.add(0.5)).toVar();
  const rr = floor(r.add(0.5)).toVar();
  const rs = floor(float(0.5).sub(q).sub(r)).toVar();
  const dq = abs(rq.sub(q));
  const dr = abs(rr.sub(r));
  const ds = abs(rs.add(q).add(r));
  const fixQ = dq.greaterThan(dr).and(dq.greaterThan(ds));
  const fixR = fixQ.not().and(dr.greaterThan(ds));
  const cq = select(fixQ, rr.add(rs).negate(), rq).toVar();
  const cr = select(fixR, rq.add(rs).negate(), rr).toVar();
  return { n, q, r, cq, cr };
}

/** Cell containing the square coordinate `uv` -> `ivec2(i, j)`. */
export const hexLocateUV = Fn(([uv, level]: [N, N]) => {
  const p = vec2(uv).toVar();
  const { n, cq, cr } = roundFolded(p, int(level));
  const a = int(cq).clamp(int(0), n).toVar();
  const b = int(cr).clamp(int(0), n).toVar();
  return ivec2(
    select(p.x.lessThan(0).and(b.notEqual(n)), a.negate(), a),
    select(p.y.lessThan(0).and(a.notEqual(n)), b.negate(), b),
  );
});

/** Cell containing a direction -> `ivec2(i, j)`. */
export function hexLocate(direction: N, level: NodeOrNumber): N {
  return hexLocateUV(octEncode(direction), toInt(level));
}

/**
 * How close `uv` is to the border of its cell: 0 at the cell centre, 1 on the
 * border. Handy for drawing the grid in a fragment shader.
 */
export const hexBorderUV = Fn(([uv, level]: [N, N]) => {
  const p = vec2(uv).toVar();
  const { q, r, cq, cr } = roundFolded(p, int(level));
  const dx = q.sub(cq).toVar();
  const dz = r.sub(cr).toVar();
  const dy = dx.add(dz).negate();
  return max(abs(dx.sub(dy)), max(abs(dy.sub(dz)), abs(dz.sub(dx))));
});

/** Centre of a cell in the square -> `vec2(u, v)`. */
export function hexCenterUV(cell: N, level: NodeOrNumber): N {
  return vec2(ivec2(cell)).div(float(hexResolution(level)));
}

/** Centre of a cell as a unit direction. */
export function hexCenter(cell: N, level: NodeOrNumber): N {
  return octDecode(hexCenterUV(cell, level));
}

/**
 * Neighbour of a cell in direction `k` (0..5) -> `ivec3(i, j, valid)`.
 *
 * `valid` is 0 for the two duplicate slots of the 6 square cells (they have
 * 4 neighbours) and 1 otherwise. Interior cells take a branch that is just
 * an add.
 */
export const hexNeighbor = Fn(([cell, level, k]: [N, N, N]) => {
  const c = ivec2(cell).toVar();
  const n = hexResolution(level).toVar();
  const dirK = int(k).toVar();
  const a = abs(c.x).toVar();
  const b = abs(c.y).toVar();
  const si = select(c.x.lessThan(0), int(-1), int(1)).toVar();
  const sj = select(c.y.lessThan(0), int(-1), int(1)).toVar();
  const d = ivec2(selectByIndex(dirK, DIR_I), selectByIndex(dirK, DIR_J)).toVar();
  const valid = int(1).toVar();

  const interior = a.greaterThan(0).and(a.lessThan(n)).and(b.greaterThan(0)).and(b.lessThan(n));

  If(interior.not(), () => {
    // Crossing an axis or the folded outer edge mirrors the lattice: mirror
    // the step and flip the sign of the coordinate the crossed line separates.
    for (let pass = 0; pass < 3; pass++) {
      const na = a.add(d.x).toVar();
      If(na.lessThan(0), () => {
        d.assign(ivec2(d.x.negate(), d.y.add(d.x)));
        si.assign(si.negate());
      }).ElseIf(na.greaterThan(n), () => {
        d.assign(ivec2(d.x.negate(), d.y.add(d.x)));
        sj.assign(sj.negate());
      });
      const nb = b.add(d.y).toVar();
      If(nb.lessThan(0), () => {
        d.assign(ivec2(d.x.add(d.y), d.y.negate()));
        sj.assign(sj.negate());
      }).ElseIf(nb.greaterThan(n), () => {
        d.assign(ivec2(d.x.add(d.y), d.y.negate()));
        si.assign(si.negate());
      });
    }
    const singular = a
      .equal(0)
      .or(a.equal(n))
      .and(b.equal(0).or(b.equal(n)));
    If(singular, () => {
      // Valid-slot bit masks of the square cells; see SINGULAR_SLOTS in core.
      const slots = select(
        b.equal(n),
        select(a.equal(n), int(0b011011), int(0b110011)),
        int(0b001111),
      );
      valid.assign(slots.shiftRight(dirK).bitAnd(int(1)));
    });
  });

  const na = a.add(d.x).toVar();
  const nb = b.add(d.y).toVar();
  return ivec3(select(nb.equal(n), na, si.mul(na)), select(na.equal(n), nb, sj.mul(nb)), valid);
});

/** Parent of a cell (at `level - 1`) -> canonical `ivec2(i, j)`. */
export const hexParent = Fn(([cell, level]: [N, N]) => {
  const c = ivec2(cell).toVar();
  const a = abs(c.x).toVar();
  const b = abs(c.y).toVar();
  const pa = a
    .add(a.bitAnd(b.bitXor(int(1))).bitAnd(int(1)))
    .shiftRight(int(1))
    .toVar();
  const pb = b
    .add(a.bitAnd(b).bitAnd(int(1)))
    .shiftRight(int(1))
    .toVar();
  const n = hexResolution(int(level).sub(1));
  return ivec2(
    select(c.x.lessThan(0).and(pb.notEqual(n)), pa.negate(), pa),
    select(c.y.lessThan(0).and(pa.notEqual(n)), pb.negate(), pb),
  );
});

/** The child (at `level + 1`) sharing this cell's centre. */
export function hexCenterChild(cell: N): N {
  return ivec2(cell).mul(int(2));
}

/**
 * Child slot `k` (0..6) of a cell -> `ivec3(i, j, valid)` at `level + 1`.
 * Slot 0 is the centre child (always valid); slots 1..6 are the centre
 * child's neighbours and are valid when their {@link hexParent} is this cell.
 */
export const hexChild = Fn(([cell, level, k]: [N, N, N]) => {
  const parent = hexCanonical(cell, level).toVar();
  const childLevel = int(level).add(1).toVar();
  const centre = hexCanonical(parent.mul(int(2)), childLevel).toVar();
  const result = ivec3(centre, int(1)).toVar();
  If(int(k).greaterThan(0), () => {
    const candidate = hexNeighbor(centre, childLevel, int(k).sub(1)).toVar();
    const owner = hexParent(candidate.xy, childLevel).toVar();
    const owned = owner.x.equal(parent.x).and(owner.y.equal(parent.y)).and(candidate.z.equal(1));
    result.assign(ivec3(candidate.xy, select(owned, int(1), int(0))));
  });
  return result;
});

export type HexTriadNodes = { a: N; b: N; c: N };

/**
 * The three cells whose centres surround `uv` (corners of its lattice
 * triangle), as canonical `ivec2`s. Cheaper than {@link hexLocateUV}, and all
 * a "what is near me" query needs; see `hexTriadReach` in the CPU module.
 *
 * Call inside a `Fn` (it declares variables).
 */
export function hexTriadUV(uv: N, level: NodeOrNumber): HexTriadNodes {
  const p = vec2(uv).toVar();
  const n = hexResolution(level).toVar();
  const nf = float(n);
  const q = abs(p.x).mul(nf).toVar();
  const r = abs(p.y).mul(nf).toVar();
  const last = n.sub(1);
  const fq = min(int(floor(q)), last).toVar();
  const fr = min(int(floor(r)), last).toVar();
  const upper = select(
    q
      .sub(float(fq))
      .add(r.sub(float(fr)))
      .greaterThanEqual(1),
    int(1),
    int(0),
  );
  const negU = p.x.lessThan(0);
  const negV = p.y.lessThan(0);
  const fold = (a: N, b: N) =>
    ivec2(
      select(negU.and(b.notEqual(n)), a.negate(), a),
      select(negV.and(a.notEqual(n)), b.negate(), b),
    );
  return {
    a: fold(fq.add(upper), fr.add(upper)).toVar(),
    b: fold(fq.add(1), fr).toVar(),
    c: fold(fq, fr.add(1)).toVar(),
  };
}

/** 32-bit hash of a canonical cell -> `uint`. Bit-identical to the CPU `hexHash`. */
export const hexHash = Fn(([cell, level]: [N, N]) => {
  const c = ivec2(cell);
  const h = uint(c.x)
    .mul(uint(0x9e3779b1))
    .bitXor(uint(c.y).mul(uint(0x85ebca77)))
    .bitXor(uint(int(level).add(1)).mul(uint(0xc2b2ae3d)))
    .toVar();
  h.assign(h.bitXor(h.shiftRight(uint(15))));
  h.assign(h.mul(uint(0x2c1b3c6d)));
  h.assign(h.bitXor(h.shiftRight(uint(12))));
  h.assign(h.mul(uint(0x297a2d39)));
  h.assign(h.bitXor(h.shiftRight(uint(15))));
  return h;
});

function selectByIndex(index: N, values: number[]): N {
  let acc: N = int(values[values.length - 1]);
  for (let n = values.length - 2; n >= 0; n--) {
    acc = select(index.equal(int(n)), int(values[n]), acc);
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Spatial hash grid
// ---------------------------------------------------------------------------

export type HexGridNodes = {
  /** `u32` storage, 4 per slot: `[i, j, ((level + 1) << 24) | count, start]`. */
  table: N;
  /** `vec4` storage: `(x, y, z, reach)` per item, sorted by cell. */
  items: N;
  tableAttribute: StorageBufferAttribute;
  itemsAttribute: StorageBufferAttribute;
  /** `ivec2(start, count)` of a canonical cell's bucket; count 0 when empty. */
  lookup: (cell: N, level: N) => N;
  /**
   * Visit every item that can influence `direction`: global items plus the
   * triad buckets of each populated level up to `finestLevel`. `visit` gets
   * the item as `vec4(x, y, z, reach)` and its index into the sorted items.
   * It is a superset — test the real distance against the reach yourself.
   *
   * Call inside a `Fn`.
   */
  forEachNear: (
    direction: N,
    visit: (item: N, index: N) => void,
    options?: { finestLevel?: NodeOrNumber },
  ) => void;
};

/**
 * Upload a CPU {@link HexGrid} and return the nodes to query it from any
 * shader stage. The buffers are read-only on the GPU.
 */
export function createHexGridNodes(grid: HexGrid, name = "hexGrid"): HexGridNodes {
  // WebGPU rejects zero-sized bindings, so keep at least one element.
  const itemData = grid.items.length > 0 ? grid.items : new Float32Array(4);
  const tableAttribute = new StorageBufferAttribute(grid.table, 1);
  const itemsAttribute = new StorageBufferAttribute(itemData, 4);
  tableAttribute.name = `${name}Table`;
  itemsAttribute.name = `${name}Items`;
  const table = storage(tableAttribute, "uint", grid.table.length)
    .toReadOnly()
    .setName(`${name}Table`);
  const items = storage(itemsAttribute, "vec4", itemData.length / 4)
    .toReadOnly()
    .setName(`${name}Items`);

  const mask = uniform(uint(grid.mask)).setName(`${name}Mask`);
  const maxProbe = uniform(int(grid.maxProbe)).setName(`${name}MaxProbe`);
  const globalCount = uniform(int(grid.globalCount)).setName(`${name}GlobalCount`);
  const minLevel = uniform(int(Math.max(grid.minLevel, 0))).setName(`${name}MinLevel`);
  const maxLevel = uniform(int(grid.maxLevel)).setName(`${name}MaxLevel`);
  let populated = 0;
  for (let level = 0; level < grid.levelCounts.length; level++) {
    if (grid.levelCounts[level] > 0) populated |= 1 << level;
  }
  const levelMask = uniform(int(populated)).setName(`${name}LevelMask`);

  const lookup = Fn(([cell, level]: [N, N]) => {
    const c = ivec2(cell).toVar();
    const tagLevel = int(level).add(1).toVar();
    const slot = hexHash(c, level).bitAnd(mask).toVar();
    const result = ivec2(0, 0).toVar();
    Loop({ start: int(0), end: maxProbe, type: "int", condition: "<", name: "hexProbe" }, () => {
      const base = int(slot).mul(int(4)).toVar();
      const tag = table.element(base.add(2)).toVar();
      If(tag.equal(uint(0)), () => {
        Break();
      });
      If(
        int(tag.shiftRight(uint(24)))
          .equal(tagLevel)
          // Compare as signed ints. Negative coordinates are huge as unsigned
          // values, and an unsigned comparison that goes through float would
          // round them all to the same number.
          .and(int(table.element(base)).equal(c.x))
          .and(int(table.element(base.add(1))).equal(c.y)),
        () => {
          result.assign(ivec2(int(table.element(base.add(3))), int(tag.bitAnd(uint(0xffffff)))));
          Break();
        },
      );
      slot.assign(slot.add(uint(1)).bitAnd(mask));
    });
    return result;
  });

  const forEachNear: HexGridNodes["forEachNear"] = (direction, visit, options = {}) => {
    Loop({ start: int(0), end: globalCount, type: "int", condition: "<", name: "hexGlobal" }, ((
      loop: Record<string, N>,
    ) => {
      visit(items.element(loop.hexGlobal), loop.hexGlobal);
    }) as never);

    const uv = octEncode(direction).toVar();
    const finest =
      options.finestLevel === undefined ? maxLevel : min(toInt(options.finestLevel), maxLevel);
    const end = finest.add(1).toVar();
    Loop({ start: minLevel, end, type: "int", condition: "<", name: "hexLevel" }, ((
      levelLoop: Record<string, N>,
    ) => {
      const level = levelLoop.hexLevel;
      If(levelMask.shiftRight(level).bitAnd(int(1)).equal(1), () => {
        const triad = hexTriadUV(uv, level);
        Loop({ start: int(0), end: int(3), type: "int", condition: "<", name: "hexCorner" }, ((
          cornerLoop: Record<string, N>,
        ) => {
          const corner = cornerLoop.hexCorner;
          const cell = select(corner.equal(0), triad.a, select(corner.equal(1), triad.b, triad.c));
          const bucket = lookup(cell, level).toVar();
          Loop(
            {
              start: bucket.x,
              end: bucket.x.add(bucket.y),
              type: "int",
              condition: "<",
              name: "hexItem",
            },
            ((itemLoop: Record<string, N>) => {
              visit(items.element(itemLoop.hexItem), itemLoop.hexItem);
            }) as never,
          );
        }) as never);
      });
    }) as never);
  };

  return {
    table,
    items,
    tableAttribute,
    itemsAttribute,
    lookup: (cell, level) => lookup(cell, level),
    forEachNear,
  };
}

/** `bool` node helper kept for symmetry with the CPU API. */
export function hexCellsEqual(a: N, b: N): N {
  const x = ivec2(a);
  const y = ivec2(b);
  return bool(x.x.equal(y.x).and(x.y.equal(y.y)));
}
