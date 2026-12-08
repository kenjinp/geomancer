import {
  HEX_MAX_LEVEL,
  hexHash,
  hexLevelForReach,
  hexLocateUV,
  hexTriadReach,
  hexTriadUV,
  octEncode,
} from "./core";

/**
 * Multi-resolution spatial hash of "things with a size" on the sphere.
 *
 * Every item is a direction plus a *reach* (the great-circle angle, in
 * radians, beyond which it has no influence). An item is stored once, in the
 * hex cell containing its centre, at the finest level whose cells are still
 * big enough that a 3-cell triad query is guaranteed to find it
 * (see `hexTriadReach`). Small items live in small cells, big items in big
 * cells, so a point query touches `3 x (number of levels)` buckets no matter
 * how many items exist.
 *
 * The layout is flat typed arrays so it can be uploaded to the GPU as-is:
 *
 * - `table`: open-addressing hash table, 4 x u32 per slot
 *   `[i, j, ((level + 1) << 24) | count, start]`; a zero third word is empty.
 * - `items`: 4 x f32 per item `[x, y, z, reach]`, sorted so each cell's items
 *   are contiguous (`start .. start + count`). Items too large for level 0
 *   come first (`0 .. globalCount`) and must always be visited.
 * - `order`: for each sorted item, its index in the source array.
 */
export type HexGrid = {
  table: Uint32Array;
  items: Float32Array;
  order: Uint32Array;
  /** Number of slots in `table` (a power of two). */
  capacity: number;
  /** `capacity - 1`. */
  mask: number;
  /** Probe-sequence bound: a lookup never needs more than this many slots. */
  maxProbe: number;
  /** Total item count. */
  count: number;
  /** Items larger than any cell; stored at the front of `items`. */
  globalCount: number;
  /** Coarsest / finest level that holds at least one item (-1 if none). */
  minLevel: number;
  maxLevel: number;
  /** Item count per level, index = level. */
  levelCounts: Uint32Array;
  /** Largest number of items in a single cell. */
  maxCellCount: number;
  /** Number of occupied cells. */
  cellCount: number;
};

export type HexGridOptions = {
  /** Finest level items may be stored at. Default {@link HEX_MAX_LEVEL}. */
  maxLevel?: number;
  /** Target fill of the hash table in (0, 1). Default 0.5. */
  loadFactor?: number;
};

const SLOT_STRIDE = 4;
const ITEM_STRIDE = 4;
/** Items per cell are stored in 24 bits. */
const MAX_CELL_COUNT = 0xffffff;

/**
 * Build a {@link HexGrid}.
 *
 * @param source `[x, y, z, reach]` per item: unit direction and angular reach
 *   in radians.
 */
export function buildHexGrid(source: Float32Array, options: HexGridOptions = {}): HexGrid {
  const count = Math.floor(source.length / ITEM_STRIDE);
  const maxLevelAllowed = Math.min(options.maxLevel ?? HEX_MAX_LEVEL, HEX_MAX_LEVEL);
  const loadFactor = options.loadFactor ?? 0.5;

  let capacity = 16;
  while (capacity * loadFactor < count) capacity *= 2;
  const mask = capacity - 1;

  const table = new Uint32Array(capacity * SLOT_STRIDE);
  const slotOfItem = new Int32Array(count);
  const levelCounts = new Uint32Array(HEX_MAX_LEVEL + 1);
  const globalReach = hexReachLimit();
  const cell = [0, 0];
  let globalCount = 0;
  let maxProbe = 1;
  let cellCount = 0;
  let maxCellCount = 0;

  // Pass 1: assign every item to a slot and count items per slot.
  for (let n = 0; n < count; n++) {
    const o = n * ITEM_STRIDE;
    const reach = source[o + 3];
    if (!(reach <= globalReach)) {
      slotOfItem[n] = -1;
      globalCount++;
      continue;
    }
    const level = hexLevelForReach(reach, maxLevelAllowed);
    octEncode(source[o], source[o + 1], source[o + 2], cell);
    hexLocateUV(cell[0], cell[1], level, cell);
    const i = cell[0];
    const j = cell[1];
    let slot = hexHash(i, j, level) & mask;
    let probe = 1;
    for (;;) {
      const s = slot * SLOT_STRIDE;
      const tag = table[s + 2];
      if (tag === 0) {
        table[s] = i;
        table[s + 1] = j;
        table[s + 2] = ((level + 1) << 24) | 1;
        cellCount++;
        break;
      }
      if (tag >>> 24 === level + 1 && (table[s] | 0) === i && (table[s + 1] | 0) === j) {
        if ((tag & MAX_CELL_COUNT) === MAX_CELL_COUNT) {
          throw new Error("buildHexGrid: more than 16,777,215 items in one cell");
        }
        table[s + 2] = tag + 1;
        break;
      }
      slot = (slot + 1) & mask;
      probe++;
    }
    if (probe > maxProbe) maxProbe = probe;
    slotOfItem[n] = slot;
    levelCounts[level]++;
  }

  // Pass 2: turn per-slot counts into start offsets.
  let cursor = globalCount;
  for (let slot = 0; slot < capacity; slot++) {
    const s = slot * SLOT_STRIDE;
    const tag = table[s + 2];
    if (tag === 0) continue;
    const cellItems = tag & MAX_CELL_COUNT;
    if (cellItems > maxCellCount) maxCellCount = cellItems;
    table[s + 3] = cursor;
    cursor += cellItems;
  }

  // Pass 3: scatter items into their cell ranges (source order within a cell).
  const items = new Float32Array(count * ITEM_STRIDE);
  const order = new Uint32Array(count);
  const filled = new Uint32Array(capacity);
  let globalCursor = 0;
  for (let n = 0; n < count; n++) {
    const slot = slotOfItem[n];
    const position = slot < 0 ? globalCursor++ : table[slot * SLOT_STRIDE + 3] + filled[slot]++;
    const o = n * ITEM_STRIDE;
    const d = position * ITEM_STRIDE;
    items[d] = source[o];
    items[d + 1] = source[o + 1];
    items[d + 2] = source[o + 2];
    items[d + 3] = source[o + 3];
    order[position] = n;
  }

  let minLevel = -1;
  let maxLevel = -1;
  for (let level = 0; level <= HEX_MAX_LEVEL; level++) {
    if (levelCounts[level] === 0) continue;
    if (minLevel < 0) minLevel = level;
    maxLevel = level;
  }

  return {
    table,
    items,
    order,
    capacity,
    mask,
    maxProbe,
    count,
    globalCount,
    minLevel,
    maxLevel,
    levelCounts,
    maxCellCount,
    cellCount,
  };
}

/** Largest reach that still fits a level-0 cell; anything bigger is "global". */
export function hexReachLimit(): number {
  return hexTriadReach(0);
}

/**
 * Find a cell's bucket. Returns the start index into `items` (in items, not
 * floats) and writes the item count to `out[0]`; returns -1 when the cell is
 * empty.
 */
export function hexGridLookup(
  grid: HexGrid,
  i: number,
  j: number,
  level: number,
  out: number[] | Uint32Array,
): number {
  const { table, mask, maxProbe } = grid;
  let slot = hexHash(i, j, level) & mask;
  for (let probe = 0; probe < maxProbe; probe++) {
    const s = slot * SLOT_STRIDE;
    const tag = table[s + 2];
    if (tag === 0) break;
    if (tag >>> 24 === level + 1 && (table[s] | 0) === i && (table[s + 1] | 0) === j) {
      out[0] = tag & MAX_CELL_COUNT;
      return table[s + 3];
    }
    slot = (slot + 1) & mask;
  }
  out[0] = 0;
  return -1;
}

/**
 * Visit every item that can influence a direction: the global items plus the
 * triad buckets of every populated level. `visit` receives the item's index
 * into the sorted `items` array (multiply by 4 for the float offset; use
 * `grid.order[index]` for the source index).
 *
 * This is a superset: check the actual distance against the item's reach.
 * `finestLevel` lets a caller skip items that are too small to matter.
 */
export function hexGridForEachNear(
  grid: HexGrid,
  x: number,
  y: number,
  z: number,
  visit: (index: number) => void,
  finestLevel: number = grid.maxLevel,
): void {
  for (let n = 0; n < grid.globalCount; n++) visit(n);
  if (grid.minLevel < 0) return;
  const uv = [0, 0];
  const triad = [0, 0, 0, 0, 0, 0];
  const size = [0];
  octEncode(x, y, z, uv);
  const last = Math.min(finestLevel, grid.maxLevel);
  for (let level = grid.minLevel; level <= last; level++) {
    if (grid.levelCounts[level] === 0) continue;
    hexTriadUV(uv[0], uv[1], level, triad);
    for (let c = 0; c < 3; c++) {
      const start = hexGridLookup(grid, triad[c * 2], triad[c * 2 + 1], level, size);
      for (let n = 0; n < size[0]; n++) visit(start + n);
    }
  }
}
