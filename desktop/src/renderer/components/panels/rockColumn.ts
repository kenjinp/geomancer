import type { ColumnLayer, TileInfo } from "@geomancer/sim/plateSim";

type Rock = ColumnLayer["name"] | "mantle";
export const pigments: Record<Rock, string> = {
  sea: "#288cb7",
  sediment: "#e4bc72",
  "volcanic rock": "#806790",
  crust: "#bc7352",
  mantle: "#ec522e",
};

// Reserve a sliver for thin seams and distribute the remaining space by
// thickness. The mantle is a cut edge, with no implied thickness.
export function strata(layers: ColumnLayer[]) {
  const total = layers.reduce((sum, l) => sum + l.thicknessMetres, 0);
  const free = 118 - 9 * layers.length;
  return layers.map((l) => ({
    name: l.name,
    height: 9 + (free * l.thicknessMetres) / (total || 1),
  }));
}

type Point = [number, number];
const tau = Math.PI * 2;

/** Orthographic projection of a rotating hexagonal core. Both views use
 * this small canvas so inspecting a tile never allocates another GPU scene. */
export function drawColumn(canvas: HTMLCanvasElement, tile: TileInfo, yaw = 0.26) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / 160, 0, 0, canvas.height / 224, 0, 0);
  ctx.clearRect(0, 0, 160, 224);
  ctx.lineJoin = "round";
  const path = (points: Point[], fill: string, stroke = fill, width = 0.55) => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  };
  const project = (angle: number, r: number, z = 0): Point => [
    80 + Math.cos(angle + yaw) * r,
    50 + Math.sin(angle + yaw) * r * 0.39 - z,
  ];
  const angles = Array.from({ length: 6 }, (_, i) => (i * tau) / 6);
  const rim = angles.map((a) => project(a, 65));
  const beds: { name: Rock; height: number }[] = [
    ...strata(tile.column.layers),
    { name: "mantle", height: 17 },
  ];
  // A fine graduated foot, like the dial of a survey instrument.
  ctx.beginPath();
  ctx.ellipse(80, 188, 74, 30, 0, 0, tau);
  ctx.fillStyle = "#100d1c44";
  ctx.fill();
  ctx.setLineDash([0.8, 3]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#c49e60";
  ctx.stroke();
  ctx.setLineDash([]);
  for (const [i, a] of angles.entries()) {
    const [x, y] = rim[i],
      [u, v] = rim[(i + 1) % 6];
    if (x <= u) continue; // back face
    const normal = a + yaw + Math.PI / 6;
    let offset = 0;
    for (const { name, height: h } of beds) {
      // Draw in face-local coordinates, so veins rotate with the stone.
      ctx.save();
      ctx.transform((x - u) / 65, (y - v) / 65, 0, 1, u, v + offset);
      ctx.fillStyle = pigments[name];
      ctx.fillRect(0, 0, 65, h + 0.4);
      const bands = name === "mantle" ? 3 : Math.max(2, Math.round(h / 8));
      for (let j = 0; j < bands; j++) {
        const step = h / bands;
        const t = j * step;
        const k = step * (0.45 + 0.25 * Math.cos(j * 7 + i));
        path(
          [
            [0, t + k],
            [18, t + step * 0.35],
            [43, t + k],
            [65, t + step * 0.25],
            [65, t + step * 0.56],
            [29, t + step * 0.85],
            [0, t + step],
          ],
          j % 2 ? "#21172b33" : "#ffe1a62b",
        );
      }
      if (name === "mantle" || name === "volcanic rock") {
        path(
          [
            [0, h * 0.36],
            [19, h * 0.54],
            [32, h * 0.23],
            [52, h * 0.59],
            [65, h * 0.36],
            [52, h * 0.73],
            [32, h * 0.42],
            [18, h * 0.62],
          ],
          name === "mantle" ? "#ffbf45" : "#e6b9ac88",
        );
      } else if (name === "crust") {
        path(
          [
            [4, 0],
            [26, h * 0.36],
            [20, h * 0.54],
            [45, h],
            [18, h * 0.56],
            [22, h * 0.38],
          ],
          "#39233355",
        );
        path(
          [
            [65, 0],
            [43, h * 0.38],
            [61, h * 0.77],
            [39, h * 0.38],
          ],
          "#ffd59666",
        );
      }
      for (let j = 0; j < h * 0.5; j++) {
        ctx.fillStyle = j % 3 ? "#fff6d668" : "#281c3288";
        ctx.fillRect(
          (11 + j * 37 + i * 17) % 60,
          1 + ((j * 13.23) % (h - 3)),
          name === "sea" ? 5 : 1.7,
          1,
        );
      }
      const light = Math.cos(normal + Math.PI / 6);
      ctx.fillStyle = light < 0 ? "#ffdfae" : "#130e23";
      ctx.globalAlpha = light < 0 ? -0.18 * light : 0.54 * light;
      ctx.fillRect(0, 0, 65, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#2010218c";
      ctx.lineWidth = 1;
      ctx.strokeRect(0, 0, 65, h);
      ctx.fillStyle = "#fff6df70";
      ctx.fillRect(0, 0, 65, 0.8);
      ctx.fillRect(0, 0, 1, h);
      ctx.restore();
      offset += h;
    }
  }
  if (tile.elevationMetres < 0) {
    path(rim, "#52c6db", "#b4ecf6", 1);
    for (let i = 0; i < 26; i++) {
      const [x, y] = project(i * 2.4, Math.sqrt(i) * 9.1);
      const w = 2 + (i % 8);
      path(
        [
          [x - w, y],
          [x, y - 1.1],
          [x + w, y],
        ],
        i % 3 ? "#e1ffffc4" : "#237fac99",
      );
    }
    return;
  }
  // A ring of folded foothills around a faceted summit. Draw the far
  // slopes first, so nearer slopes hide them as the specimen rotates.
  const peak = tile.erupting ? 36 : Math.min(40, 8 + tile.elevationMetres / 115);
  const summit = project(3, 9, peak);
  const inner = angles.map((a, i) => project(a, 34, peak * (i % 2 ? 0.28 : 0.55)));
  path(rim, "#50765a", "#e7cca0");
  const order = angles
    .map((a, i) => ({ i, depth: Math.sin(a + yaw + Math.PI / 6) }))
    .sort((a, b) => a.depth - b.depth);
  for (const { i } of order) {
    const next = (i + 1) % 6;
    const l = inner[i],
      r = inner[next];
    const lit = Math.cos(angles[i] + yaw + Math.PI / 6) < 0;
    path([rim[i], rim[next], r], lit ? "#b4be76" : "#3a756b");
    path([rim[i], r, l], lit ? "#779550" : "#295c52");
  }
  for (const { i } of order) {
    const l = inner[i],
      r = inner[(i + 1) % 6];
    const lit = Math.cos(angles[i] + yaw + Math.PI / 6) < 0;
    const rocky = tile.erupting || peak > 19;
    path([l, r, summit], rocky ? (lit ? "#d7b68e" : "#605466") : lit ? "#a7b465" : "#52774b");
    const along = ([x, y]: Point, t: number): Point => [
      summit[0] + (x - summit[0]) * t,
      summit[1] + (y - summit[1]) * t,
    ];
    path([l, along(r, 0.5), summit], lit ? "#fff3ca45" : "#221c374f");
    if (peak > 26)
      path(
        [summit, along(l, i % 2 ? 0.55 : 0.32), along(r, i % 2 ? 0.32 : 0.55)],
        tile.erupting ? "#ff682c" : lit ? "#fff8de" : "#bacfdd",
      );
  }
}
