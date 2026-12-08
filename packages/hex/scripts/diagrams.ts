/**
 * Generates the SVG diagrams used by the hex docs.
 *
 *   pnpm --filter @geomancer/hex diagrams
 *
 * Every shape is computed with the library's own functions (`octDecode`,
 * `hexLocateUV`, `hexParent`, ...), so the pictures cannot drift from the
 * code. Output goes to `packages/hex/docs/diagrams/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HEX_TRIAD_REACH,
  hexCanonical,
  hexCellCount,
  hexHash,
  hexIsSingular,
  hexKey,
  hexParent,
  hexTriadUV,
  octDecode,
} from "../src/index";

type Point = [number, number];

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../docs/diagrams");

const INK = "#1f2430";
const MUTED = "#6b7280";
const PAPER = "#f6f5f1";
const LINE = "#ffffff";
const ACCENT = "#d9480f";
const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
/** The docs column shows the diagrams at about 2/3 size, so type is set a little large. */
const TEXT_SCALE = 1.14;
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

/** North and south colour of each quadrant, indexed by (u < 0) + 2 * (v < 0). */
const OCTANT_COLORS = [
  ["#8fb8de", "#4f7fb0"],
  ["#9ed3a8", "#5a9c68"],
  ["#f0c987", "#c9963f"],
  ["#d9a5c9", "#a8679a"],
];

const fmt = (value: number) => (Math.round(value * 100) / 100).toString();
const path = (points: Point[], close = true) =>
  `M${points.map((p) => `${fmt(p[0])},${fmt(p[1])}`).join("L")}${close ? "Z" : ""}`;

function text(
  x: number,
  y: number,
  content: string,
  options: {
    size?: number;
    fill?: string;
    anchor?: string;
    weight?: number;
    mono?: boolean;
    italic?: boolean;
    /** Paper-coloured outline so the label stays readable over line work. */
    halo?: boolean;
  } = {},
) {
  const { size = 13, fill = INK, anchor = "middle", weight = 400, mono = false, italic } = options;
  const halo = options.halo
    ? ` stroke="${PAPER}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke"`
    : "";
  return `<text x="${fmt(x)}" y="${fmt(y)}" font-family="${mono ? MONO : FONT}" font-size="${fmt(size * TEXT_SCALE)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${italic ? ' font-style="italic"' : ""}${halo}>${content}</text>`;
}

function svg(width: number, height: number, title: string, description: string, body: string[]) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t d">`,
    `<title id="t">${title}</title>`,
    `<desc id="d">${description}</desc>`,
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${INK}"/></marker>`,
    `<marker id="arrowAccent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${ACCENT}"/></marker></defs>`,
    `<rect width="${width}" height="${height}" rx="14" fill="${PAPER}"/>`,
    ...body,
    "</svg>",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/** Orthographic camera looking at the sphere from `eye`, with +Z up. */
function createSphereView(eye: [number, number, number], cx: number, cy: number, radius: number) {
  const el = Math.hypot(...eye);
  const f = [eye[0] / el, eye[1] / el, eye[2] / el];
  // right = up × forward, with world up = +Z
  let r = [-f[1], f[0], 0];
  const rl = Math.hypot(r[0], r[1], r[2]);
  r = [r[0] / rl, r[1] / rl, 0];
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
  return {
    cx,
    cy,
    radius,
    /** Screen position and depth (> 0 is the visible hemisphere). */
    project(d: number[]): [number, number, number] {
      const x = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
      const y = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
      const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
      return [cx + x * radius, cy - y * radius, z];
    },
  };
}
type SphereView = ReturnType<typeof createSphereView>;

/** The unfolded square, drawn with +v up. */
function createSquareView(cx: number, cy: number, half: number) {
  return { cx, cy, half, at: (u: number, v: number): Point => [cx + u * half, cy - v * half] };
}

/**
 * A closed uv polygon on the sphere. Points on the far side are pulled onto
 * the limb, so shapes that straddle the edge of the disc still draw; null
 * when the whole polygon is hidden.
 */
function onSphere(view: SphereView, uvPoints: Point[], subdivide = 10): Point[] | null {
  const out: Point[] = [];
  const d = [0, 0, 0];
  let visible = false;
  for (let n = 0; n < uvPoints.length; n++) {
    const a = uvPoints[n];
    const b = uvPoints[(n + 1) % uvPoints.length];
    for (let s = 0; s < subdivide; s++) {
      const t = s / subdivide;
      octDecode(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, d);
      const p = view.project(d);
      if (p[2] > 0) {
        visible = true;
        out.push([p[0], p[1]]);
      } else {
        const dx = p[0] - view.cx;
        const dy = p[1] - view.cy;
        const scale = view.radius / (Math.hypot(dx, dy) || 1);
        out.push([view.cx + dx * scale, view.cy + dy * scale]);
      }
    }
  }
  return visible ? out : null;
}

/** Visible stretches of an open uv polyline on the sphere. */
function sphereStrokes(view: SphereView, uvPoints: Point[]): Point[][] {
  const strokes: Point[][] = [];
  let current: Point[] = [];
  const d = [0, 0, 0];
  for (const uv of uvPoints) {
    octDecode(uv[0], uv[1], d);
    const p = view.project(d);
    if (p[2] > 0) current.push([p[0], p[1]]);
    else if (current.length) {
      strokes.push(current);
      current = [];
    }
  }
  if (current.length) strokes.push(current);
  return strokes.filter((stroke) => stroke.length > 1);
}

// ---------------------------------------------------------------------------
// Cell geometry in the unfolded square
// ---------------------------------------------------------------------------

/** Corners of a lattice hexagon around (0, 0), in folded lattice steps. */
const HEX_CORNERS: Point[] = [
  [2 / 3, -1 / 3],
  [1 / 3, 1 / 3],
  [-1 / 3, 2 / 3],
  [-2 / 3, 1 / 3],
  [-1 / 3, -1 / 3],
  [1 / 3, -2 / 3],
];

/** Sutherland–Hodgman clip of a polygon against `lo <= axis <= hi`. */
function clipAxis(polygon: Point[], axis: 0 | 1, lo: number, hi: number): Point[] {
  let points = polygon;
  for (const [limit, keepBelow] of [
    [lo, false],
    [hi, true],
  ] as const) {
    const next: Point[] = [];
    for (let n = 0; n < points.length; n++) {
      const a = points[n];
      const b = points[(n + 1) % points.length];
      const aIn = keepBelow ? a[axis] <= limit : a[axis] >= limit;
      const bIn = keepBelow ? b[axis] <= limit : b[axis] >= limit;
      if (aIn) next.push(a);
      if (aIn !== bIn) {
        const t = (limit - a[axis]) / (b[axis] - a[axis]);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    points = next;
  }
  return points;
}

type CellPiece = { i: number; j: number; uv: Point[] };

/**
 * Every cell of a level as polygons in the square. A cell on an axis or on
 * the folded outer edge is made of several mirrored pieces.
 */
function cellPieces(level: number): CellPiece[] {
  const n = 2 ** level;
  const pieces: CellPiece[] = [];
  const cell = [0, 0];
  for (const su of [1, -1]) {
    for (const sv of [1, -1]) {
      for (let a = 0; a <= n; a++) {
        for (let b = 0; b <= n; b++) {
          let polygon: Point[] = HEX_CORNERS.map(([q, r]) => [a + q, b + r]);
          polygon = clipAxis(clipAxis(polygon, 0, 0, n), 1, 0, n);
          if (polygon.length < 3) continue;
          hexCanonical(su * a, sv * b, level, cell);
          pieces.push({
            i: cell[0],
            j: cell[1],
            uv: polygon.map(([q, r]) => [(su * q) / n, (sv * r) / n]),
          });
        }
      }
    }
  }
  return pieces;
}

/** Soft, stable colour for a cell. */
function cellColor(i: number, j: number, level: number): string {
  const h = hexHash(i, j, level);
  const hue = h % 360;
  const light = 70 + ((h >>> 9) % 14);
  return `hsl(${hue} 42% ${light}%)`;
}

// ---------------------------------------------------------------------------
// Diagram 1: the equal-area octahedral map
// ---------------------------------------------------------------------------

function octahedralMapDiagram(): string {
  const W = 1000;
  const H = 520;
  const body: string[] = [];
  const sphere = createSphereView([0.62, -0.5, 0.6], 235, 262, 172);
  const square = createSquareView(710, 262, 172);

  body.push(text(235, 44, "The sphere", { size: 16, weight: 600 }));
  body.push(text(710, 44, "Unfolded: the square [-1, 1]²", { size: 16, weight: 600 }));

  // Octant triangles in the square: 4 inner (north) + 4 outer (south).
  const octants: { uv: Point[]; fill: string }[] = [];
  for (const su of [1, -1]) {
    for (const sv of [1, -1]) {
      const colors = OCTANT_COLORS[(su < 0 ? 1 : 0) + (sv < 0 ? 2 : 0)];
      octants.push({
        uv: [
          [0, 0],
          [su, 0],
          [0, sv],
        ],
        fill: colors[0],
      });
      octants.push({
        uv: [
          [su, 0],
          [su, sv],
          [0, sv],
        ],
        fill: colors[1],
      });
    }
  }

  // Sphere: disc, then the visible octants.
  body.push(`<circle cx="${sphere.cx}" cy="${sphere.cy}" r="${sphere.radius}" fill="#dcdad3"/>`);
  for (const octant of octants) {
    // Split each octant into small triangles so partially visible ones still draw.
    const [p0, p1, p2] = octant.uv;
    const steps = 12;
    const at = (s: number, t: number): Point => [
      p0[0] + (p1[0] - p0[0]) * s + (p2[0] - p0[0]) * t,
      p0[1] + (p1[1] - p0[1]) * s + (p2[1] - p0[1]) * t,
    ];
    for (let s = 0; s < steps; s++) {
      for (let t = 0; t < steps - s; t++) {
        const tris: Point[][] = [
          [
            at(s / steps, t / steps),
            at((s + 1) / steps, t / steps),
            at(s / steps, (t + 1) / steps),
          ],
        ];
        if (s + t < steps - 1) {
          tris.push([
            at((s + 1) / steps, t / steps),
            at((s + 1) / steps, (t + 1) / steps),
            at(s / steps, (t + 1) / steps),
          ]);
        }
        for (const tri of tris) {
          const projected = onSphere(sphere, tri, 2);
          if (projected) {
            body.push(
              `<path d="${path(projected)}" fill="${octant.fill}" stroke="${octant.fill}" stroke-width="0.8"/>`,
            );
          }
        }
      }
    }
  }
  // Square: octants.
  for (const octant of octants) {
    body.push(
      `<path d="${path(octant.uv.map(([u, v]) => square.at(u, v)))}" fill="${octant.fill}"/>`,
    );
  }

  // Shared curves: parallels (constant |u| + |v|) and meridians.
  const curves: { uv: Point[]; width: number; color: string }[] = [];
  for (const sum of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]) {
    const ring: Point[] = [];
    const steps = 240;
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * 4;
      const quadrant = Math.min(3, Math.floor(t));
      const f = t - quadrant;
      // Walk the diamond |u| + |v| = sum; in the south it is four separate corners.
      const edge = (a: number): Point => {
        const lo = Math.max(0, sum - 1);
        const hi = Math.min(1, sum);
        const x = hi + (lo - hi) * a;
        return [x, sum - x];
      };
      const [x, y] = edge(quadrant % 2 === 0 ? f : 1 - f);
      const su = quadrant === 0 || quadrant === 3 ? 1 : -1;
      const sv = quadrant < 2 ? 1 : -1;
      if (sum > 1 && f === 0 && s > 0) ring.push([Number.NaN, Number.NaN]);
      ring.push([su * x, sv * y]);
    }
    curves.push({ uv: ring, width: sum === 1 ? 2.6 : 1, color: sum === 1 ? INK : LINE });
  }
  for (const su of [1, -1]) {
    for (const sv of [1, -1]) {
      for (const turn of [0, 1 / 3, 2 / 3]) {
        const line: Point[] = [];
        for (let s = 0; s <= 80; s++) {
          const r = s / 80;
          line.push([su * r * (1 - turn), sv * r * turn]);
        }
        for (let s = 80; s >= 0; s--) {
          const r = s / 80;
          line.push([su * (1 - r * turn), sv * (1 - r * (1 - turn))]);
        }
        curves.push({ uv: line, width: turn === 0 ? 1.8 : 1, color: turn === 0 ? INK : LINE });
      }
    }
  }
  // The other two seams (x = 0): turn = 1 rays.
  for (const sv of [1, -1]) {
    const line: Point[] = [];
    for (let s = 0; s <= 80; s++) line.push([0, (sv * s) / 80]);
    // ...continuing south along the (folded) top or bottom edge of the square.
    for (let s = 0; s <= 80; s++) line.push([s / 80, sv]);
    curves.push({ uv: line, width: 1.8, color: INK });
  }

  for (const curve of curves) {
    // Split at NaN markers (the southern "ring" is four pieces in the square).
    const parts: Point[][] = [[]];
    for (const p of curve.uv) {
      if (Number.isNaN(p[0])) parts.push([]);
      else parts[parts.length - 1].push(p);
    }
    for (const part of parts) {
      if (part.length < 2) continue;
      const opacity = curve.color === LINE ? 0.75 : 0.85;
      body.push(
        `<path d="${path(
          part.map(([u, v]) => square.at(u, v)),
          false,
        )}" fill="none" stroke="${curve.color}" stroke-width="${curve.width}" stroke-opacity="${opacity}"/>`,
      );
      for (const stroke of sphereStrokes(sphere, part)) {
        body.push(
          `<path d="${path(stroke, false)}" fill="none" stroke="${curve.color}" stroke-width="${curve.width}" stroke-opacity="${opacity}" stroke-linecap="round"/>`,
        );
      }
    }
  }
  body.push(
    `<circle cx="${sphere.cx}" cy="${sphere.cy}" r="${sphere.radius}" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
  );
  body.push(
    `<rect x="${square.cx - square.half}" y="${square.cy - square.half}" width="${square.half * 2}" height="${square.half * 2}" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
  );

  // Landmarks, on both views.
  const landmarks: { name: string; uv: Point[]; dir: number[]; sphereOffset: Point }[] = [
    { name: "N", uv: [[0, 0]], dir: [0, 0, 1], sphereOffset: [0, -12] },
    { name: "+X", uv: [[1, 0]], dir: [1, 0, 0], sphereOffset: [16, 16] },
    { name: "−Y", uv: [[0, -1]], dir: [0, -1, 0], sphereOffset: [-20, 16] },
    { name: "+Y", uv: [[0, 1]], dir: [0, 1, 0], sphereOffset: [0, 0] },
    { name: "−X", uv: [[-1, 0]], dir: [-1, 0, 0], sphereOffset: [0, 0] },
    {
      name: "S",
      uv: [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ],
      dir: [0, 0, -1],
      sphereOffset: [0, 0],
    },
  ];
  for (const mark of landmarks) {
    const p = sphere.project(mark.dir);
    if (p[2] > 0) {
      body.push(`<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="4.5" fill="${INK}"/>`);
      body.push(
        text(p[0] + mark.sphereOffset[0], p[1] + mark.sphereOffset[1], mark.name, {
          size: 14,
          weight: 700,
          halo: true,
        }),
      );
    }
    for (const [u, v] of mark.uv) {
      const q = square.at(u, v);
      body.push(`<circle cx="${fmt(q[0])}" cy="${fmt(q[1])}" r="4.5" fill="${INK}"/>`);
      // Corners (S) are labelled outside the square; everything else just inside it.
      const corner = u !== 0 && v !== 0;
      const dx = corner ? u * 18 : u === 0 ? (v === 0 ? 16 : 22) : -u * 24;
      const dy = corner ? -v * 18 + 5 : v === 0 ? (u === 0 ? -10 : -10) : v * 22 + 5;
      body.push(text(q[0] + dx, q[1] + dy, mark.name, { size: 14, weight: 700, halo: true }));
    }
  }

  // Unfold arrow.
  body.push(
    `<path d="M424,262 C444,246 464,246 484,262" fill="none" stroke="${INK}" stroke-width="1.6" marker-end="url(#arrow)"/>`,
  );
  body.push(text(454, 238, "octEncode", { size: 12, mono: true }));
  body.push(
    `<path d="M484,282 C464,298 444,298 424,282" fill="none" stroke="${INK}" stroke-width="1.6" marker-end="url(#arrow)"/>`,
  );
  body.push(text(454, 316, "octDecode", { size: 12, mono: true }));

  // Fold hints on two edges of the square.
  const foldTop = square.at(0, 1);
  body.push(
    `<path d="M${fmt(foldTop[0] - 70)},${fmt(foldTop[1] - 8)} Q${fmt(foldTop[0])},${fmt(foldTop[1] - 34)} ${fmt(foldTop[0] + 70)},${fmt(foldTop[1] - 8)}" fill="none" stroke="${ACCENT}" stroke-width="1.5" stroke-dasharray="4 3" marker-start="url(#arrowAccent)" marker-end="url(#arrowAccent)"/>`,
  );
  const foldRight = square.at(1, 0);
  body.push(
    `<path d="M${fmt(foldRight[0] + 8)},${fmt(foldRight[1] - 70)} Q${fmt(foldRight[0] + 34)},${fmt(foldRight[1])} ${fmt(foldRight[0] + 8)},${fmt(foldRight[1] + 70)}" fill="none" stroke="${ACCENT}" stroke-width="1.5" stroke-dasharray="4 3" marker-start="url(#arrowAccent)" marker-end="url(#arrowAccent)"/>`,
  );
  body.push(
    text(988, foldRight[1] + 96, "each edge folds", {
      size: 12,
      fill: ACCENT,
      anchor: "end",
    }),
  );
  body.push(
    text(988, foldRight[1] + 110, "shut on itself", {
      size: 12,
      fill: ACCENT,
      anchor: "end",
    }),
  );

  // Legend.
  const ly = 470;
  body.push(`<line x1="80" y1="${ly}" x2="112" y2="${ly}" stroke="${INK}" stroke-width="2.6"/>`);
  body.push(text(120, ly + 4, "equator: the diamond |u| + |v| = 1", { anchor: "start", size: 12 }));
  body.push(
    `<line x1="80" y1="${ly + 22}" x2="112" y2="${ly + 22}" stroke="${INK}" stroke-width="1.8"/>`,
  );
  body.push(
    text(120, ly + 26, "octant seams: the axes and the outer edge", { anchor: "start", size: 12 }),
  );
  body.push(`<rect x="430" y="${ly - 8}" width="32" height="16" fill="#8fb8de"/>`);
  body.push(`<line x1="430" y1="${ly}" x2="462" y2="${ly}" stroke="${LINE}" stroke-width="1.2"/>`);
  body.push(
    text(470, ly + 4, "parallels become diamonds, meridians become straight lines", {
      anchor: "start",
      size: 12,
    }),
  );
  body.push(`<rect x="430" y="${ly + 14}" width="16" height="16" fill="#8fb8de"/>`);
  body.push(`<rect x="446" y="${ly + 14}" width="16" height="16" fill="#4f7fb0"/>`);
  body.push(
    text(470, ly + 26, "light: northern octant · dark: the southern octant below it", {
      anchor: "start",
      size: 12,
    }),
  );

  return svg(
    W,
    H,
    "The equal-area octahedral map",
    "A sphere divided into eight coloured octants next to the same octants unfolded into a square. The north pole is the centre of the square, the equator is a diamond, and the south pole is the four corners.",
    body,
  );
}

// ---------------------------------------------------------------------------
// Diagram 2: cells on the lattice and on the sphere
// ---------------------------------------------------------------------------

function cellsDiagram(): string {
  const W = 960;
  const H = 520;
  const level = 2;
  const n = 2 ** level;
  const body: string[] = [];
  const square = createSquareView(250, 268, 180);
  const sphere = createSphereView([0.62, -0.5, 0.6], 715, 268, 180);
  const pieces = cellPieces(level);

  body.push(
    text(250, 44, `Level ${level}: cells are integer points (i, j)`, { size: 16, weight: 600 }),
  );
  body.push(
    text(715, 44, `The same ${hexCellCount(level)} cells on the sphere`, { size: 16, weight: 600 }),
  );

  body.push(`<circle cx="${sphere.cx}" cy="${sphere.cy}" r="${sphere.radius}" fill="#dcdad3"/>`);
  for (const piece of pieces) {
    const singular = hexIsSingular(piece.i, piece.j, level);
    const fill = singular ? "#f2a65a" : cellColor(piece.i, piece.j, level);
    body.push(
      `<path d="${path(piece.uv.map(([u, v]) => square.at(u, v)))}" fill="${fill}" stroke="${fill}" stroke-width="0.6"/>`,
    );
    const projected = onSphere(sphere, piece.uv, 8);
    if (projected) {
      body.push(
        `<path d="${path(projected)}" fill="${fill}" stroke="${fill}" stroke-width="0.6"/>`,
      );
    }
  }
  // Cell borders: hexagon edges only (not the cuts along the axes).
  for (const su of [1, -1]) {
    for (const sv of [1, -1]) {
      for (let a = 0; a <= n; a++) {
        for (let b = 0; b <= n; b++) {
          for (let c = 0; c < 6; c++) {
            const p = HEX_CORNERS[c];
            const q = HEX_CORNERS[(c + 1) % 6];
            const clipped = clipAxis(
              clipAxis(
                [
                  [a + p[0], b + p[1]],
                  [a + q[0], b + q[1]],
                ],
                0,
                0,
                n,
              ),
              1,
              0,
              n,
            );
            if (clipped.length < 2) continue;
            const uv: Point[] = [];
            for (let s = 0; s <= 8; s++) {
              const t = s / 8;
              uv.push([
                (su * (clipped[0][0] + (clipped[1][0] - clipped[0][0]) * t)) / n,
                (sv * (clipped[0][1] + (clipped[1][1] - clipped[0][1]) * t)) / n,
              ]);
            }
            body.push(
              `<path d="${path(
                uv.map(([u, v]) => square.at(u, v)),
                false,
              )}" fill="none" stroke="${LINE}" stroke-width="1.6" stroke-linecap="round"/>`,
            );
            for (const stroke of sphereStrokes(sphere, uv)) {
              body.push(
                `<path d="${path(stroke, false)}" fill="none" stroke="${LINE}" stroke-width="1.6" stroke-linecap="round"/>`,
              );
            }
          }
        }
      }
    }
  }
  // Equator on both views.
  const equator: Point[] = [];
  for (let s = 0; s <= 160; s++) {
    const t = (s / 160) * 4;
    const quadrant = Math.min(3, Math.floor(t));
    const f = t - quadrant;
    const x = quadrant % 2 === 0 ? 1 - f : f;
    equator.push([
      (quadrant === 0 || quadrant === 3 ? 1 : -1) * x,
      (quadrant < 2 ? 1 : -1) * (1 - x),
    ]);
  }
  body.push(
    `<path d="${path(
      equator.map(([u, v]) => square.at(u, v)),
      false,
    )}" fill="none" stroke="${INK}" stroke-width="1.4" stroke-dasharray="5 4"/>`,
  );
  for (const stroke of sphereStrokes(sphere, equator)) {
    body.push(
      `<path d="${path(stroke, false)}" fill="none" stroke="${INK}" stroke-width="1.4" stroke-dasharray="5 4"/>`,
    );
  }

  // Lattice points and a few coordinate labels.
  const seen = new Set<number>();
  const cell = [0, 0];
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const p = square.at(i / n, j / n);
      body.push(`<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="2.2" fill="${INK}"/>`);
      hexCanonical(i, j, level, cell);
      seen.add(hexKey(cell[0], cell[1], level));
    }
  }
  if (seen.size !== hexCellCount(level)) throw new Error("cell count mismatch");
  for (const [i, j] of [
    [0, 0],
    [2, 1],
    [-2, 2],
    [-1, -2],
    [3, -3],
    [4, 0],
    [0, -4],
  ]) {
    const p = square.at(i / n, j / n);
    body.push(
      text(p[0], p[1] - 7, `${i}, ${j}`, { size: 11, mono: true, weight: 600, halo: true }),
    );
  }
  body.push(
    `<rect x="${square.cx - square.half}" y="${square.cy - square.half}" width="${square.half * 2}" height="${square.half * 2}" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
  );
  body.push(
    `<circle cx="${sphere.cx}" cy="${sphere.cy}" r="${sphere.radius}" fill="none" stroke="${INK}" stroke-width="1.5"/>`,
  );
  for (const [name, dir, dx, dy] of [
    ["N", [0, 0, 1], 0, -12],
    ["+X", [1, 0, 0], 18, 16],
    ["−Y", [0, -1, 0], -20, 16],
  ] as const) {
    const p = sphere.project([...dir]);
    body.push(`<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="3.5" fill="${INK}"/>`);
    body.push(text(p[0] + dx, p[1] + dy, name, { size: 13, weight: 700, halo: true }));
  }

  // Axis labels for the square.
  body.push(text(square.cx, square.cy + square.half + 20, "i  →", { size: 12, mono: true }));
  body.push(
    `<text x="${square.cx - square.half - 14}" y="${square.cy}" font-family="${MONO}" font-size="12" fill="${INK}" text-anchor="middle" transform="rotate(-90 ${square.cx - square.half - 14} ${square.cy})">j  →</text>`,
  );

  const ly = 482;
  body.push(`<rect x="60" y="${ly - 9}" width="18" height="18" rx="3" fill="#f2a65a"/>`);
  body.push(
    text(
      86,
      ly + 4,
      "the 6 square cells: both poles and ±X, ±Y (the south pole is all four corners)",
      {
        anchor: "start",
        size: 12,
      },
    ),
  );
  body.push(
    `<line x1="600" y1="${ly}" x2="630" y2="${ly}" stroke="${INK}" stroke-width="1.4" stroke-dasharray="5 4"/>`,
  );
  body.push(text(638, ly + 4, "equator", { anchor: "start", size: 12 }));
  body.push(
    text(712, ly + 4, "hexagons: equal area · squares: ⅔", {
      anchor: "start",
      size: 12,
      italic: true,
    }),
  );

  return svg(
    W,
    H,
    "Hex cells on the lattice and on the sphere",
    "Level 2 of the grid drawn twice with matching colours: as hexagons around integer lattice points in the unfolded square, and as the same 66 cells on the sphere. Six cells are squares.",
    body,
  );
}

// ---------------------------------------------------------------------------
// Diagram 3: neighbours, hierarchy, triad
// ---------------------------------------------------------------------------

/** Ideal (unsheared) lattice: axial (q, r) to the plane, +r up. */
function createLatticeView(cx: number, cy: number, scale: number) {
  const at = (q: number, r: number): Point => [
    cx + (q + r / 2) * scale,
    cy - ((r * Math.sqrt(3)) / 2) * scale,
  ];
  const hexagon = (q: number, r: number, size = 1): Point[] =>
    HEX_CORNERS.map(([dq, dr]) => at(q + dq * size, r + dr * size));
  return { at, hexagon, scale };
}

function topologyDiagram(): string {
  const W = 960;
  const H = 470;
  const body: string[] = [];
  const DIRS: Point[] = [
    [1, 0],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [0, -1],
    [1, -1],
  ];

  // --- Panel A: neighbours -------------------------------------------------
  {
    const view = createLatticeView(165, 235, 74);
    body.push(text(165, 44, "Neighbours", { size: 16, weight: 600 }));
    body.push(text(165, 64, "six integer steps", { size: 12, fill: MUTED }));
    DIRS.forEach(([dq, dr], k) => {
      body.push(
        `<path d="${path(view.hexagon(dq, dr))}" fill="#cfe0f1" stroke="${LINE}" stroke-width="2.5"/>`,
      );
      const p = view.at(dq, dr);
      body.push(text(p[0], p[1] - 2, `k = ${k}`, { size: 13, weight: 700 }));
      body.push(
        text(p[0], p[1] + 15, `(${dq > 0 ? "+" : ""}${dq}, ${dr > 0 ? "+" : ""}${dr})`, {
          size: 11,
          mono: true,
          fill: MUTED,
        }),
      );
    });
    body.push(
      `<path d="${path(view.hexagon(0, 0))}" fill="#4f7fb0" stroke="${LINE}" stroke-width="2.5"/>`,
    );
    const c = view.at(0, 0);
    body.push(
      text(c[0], c[1] + 5, "(i, j)", { size: 13, mono: true, fill: "#ffffff", weight: 600 }),
    );
    body.push(text(165, 425, "hexNeighbor(i, j, level, k)", { size: 12, mono: true }));
    body.push(text(165, 444, "steps mirror when they cross a seam", { size: 11.5, fill: MUTED }));
  }

  // --- Panel B: hierarchy --------------------------------------------------
  {
    const view = createLatticeView(480, 240, 37);
    const level = 4;
    body.push(text(480, 44, "Parent and children", { size: 16, weight: 600 }));
    body.push(text(480, 64, "each level halves the spacing", { size: 12, fill: MUTED }));
    // Work around an interior cell so the picture is the generic case.
    const baseI = 4;
    const baseJ = 4;
    const parent = [0, 0];
    const palette = ["#f0c987", "#9ed3a8", "#d9a5c9", "#8fb8de", "#e8b4a0", "#b9c7a3", "#c3b6e0"];
    for (let q = -3; q <= 3; q++) {
      for (let r = -3; r <= 3; r++) {
        if (Math.abs(q + r) > 3) continue;
        hexParent(2 * baseI + q, 2 * baseJ + r, level + 1, parent);
        const pq = parent[0] - baseI;
        const pr = parent[1] - baseJ;
        const index = (((pq + 2 * pr) % 7) + 7) % 7;
        const own = pq === 0 && pr === 0;
        body.push(
          `<path d="${path(view.hexagon(q, r))}" fill="${own ? "#4f7fb0" : palette[index]}" fill-opacity="${own ? 1 : 0.55}" stroke="${LINE}" stroke-width="1.5"/>`,
        );
        if (own) {
          const p = view.at(q, r);
          body.push(`<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="2.5" fill="#ffffff"/>`);
        }
      }
    }
    // Coarse cells on top.
    for (let q = -1; q <= 1; q++) {
      for (let r = -1; r <= 1; r++) {
        if (Math.abs(q + r) > 1) continue;
        const main = q === 0 && r === 0;
        body.push(
          `<path d="${path(view.hexagon(q * 2, r * 2, 2))}" fill="none" stroke="${INK}" stroke-width="${main ? 2.6 : 1.2}" ${main ? "" : 'stroke-dasharray="5 4"'}/>`,
        );
      }
    }
    body.push(text(480, 425, "hexParent · hexChildren", { size: 12, mono: true }));
    body.push(
      text(480, 444, "4 children: the centre + 3 edge cells, 120° apart", {
        size: 11.5,
        fill: MUTED,
      }),
    );
  }

  // --- Panel C: triad ------------------------------------------------------
  {
    const view = createLatticeView(780, 262, 74);
    body.push(text(795, 44, "Triad query", { size: 16, weight: 600 }));
    body.push(text(795, 64, "what is near this point?", { size: 12, fill: MUTED }));
    const level = 4;
    const n = 2 ** level;
    // A query point in folded lattice steps, away from every seam.
    const px = 5.42;
    const py = 3.36;
    const triad = [0, 0, 0, 0, 0, 0];
    hexTriadUV(px / n, py / n, level, triad);
    const origin: Point = [5, 3];
    const inTriad = (q: number, r: number) => {
      for (let c = 0; c < 3; c++) {
        if (triad[c * 2] === q + origin[0] && triad[c * 2 + 1] === r + origin[1]) return true;
      }
      return false;
    };
    for (let q = -1; q <= 2; q++) {
      for (let r = -1; r <= 2; r++) {
        if (q + r < -1 || q + r > 2) continue;
        const hit = inTriad(q, r);
        body.push(
          `<path d="${path(view.hexagon(q, r))}" fill="${hit ? "#9ed3a8" : "#e4e2db"}" stroke="${LINE}" stroke-width="2.5"/>`,
        );
        const p = view.at(q, r);
        body.push(
          `<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="3" fill="${hit ? INK : "#a8a69f"}"/>`,
        );
      }
    }
    const corners: Point[] = [];
    for (let c = 0; c < 3; c++) {
      corners.push(view.at(triad[c * 2] - origin[0], triad[c * 2 + 1] - origin[1]));
    }
    body.push(
      `<path d="${path(corners)}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-dasharray="5 4"/>`,
    );
    const p = view.at(px - origin[0], py - origin[1]);
    // Reach: fraction of the centre spacing, drawn in the same lattice units.
    body.push(
      `<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="${fmt(HEX_TRIAD_REACH * view.scale)}" fill="${ACCENT}" fill-opacity="0.16" stroke="${ACCENT}" stroke-width="1.4"/>`,
    );
    body.push(`<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="4" fill="${ACCENT}"/>`);
    body.push(text(p[0] + 34, p[1] - 22, "reach", { size: 12, fill: ACCENT, weight: 600 }));
    body.push(text(795, 425, "hexTriad(x, y, z, level)", { size: 12, mono: true }));
    body.push(
      text(795, 444, "anything within reach lives in these 3 cells", { size: 11.5, fill: MUTED }),
    );
  }

  return svg(
    W,
    H,
    "Neighbours, hierarchy and triad queries",
    "Three panels. A cell with its six neighbours labelled k = 0 to 5 and their integer offsets. A coarse cell outlined over the four finer cells that are its children. A query point inside the triangle formed by three cell centres, with a circle showing the guaranteed reach.",
    body,
  );
}

mkdirSync(OUT_DIR, { recursive: true });
const diagrams: [string, string][] = [
  ["octahedral-map.svg", octahedralMapDiagram()],
  ["cells.svg", cellsDiagram()],
  ["topology.svg", topologyDiagram()],
];
for (const [name, content] of diagrams) {
  writeFileSync(resolve(OUT_DIR, name), `${content}\n`);
  console.log(`wrote ${name} (${(content.length / 1024).toFixed(0)} kB)`);
}
