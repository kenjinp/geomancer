import type { TileInfo } from "@geomancer/sim/plateSim";
import { useLayoutEffect, useRef } from "react";
import { Facts } from "./Facts";
import { Swatch } from "./Section";
import { drawColumn, pigments } from "./rockColumn";

const length = (metres: number) =>
  Math.abs(metres) >= 10_000
    ? `${(metres / 1000).toFixed(1)} km`
    : `${Math.round(metres).toLocaleString()} m`;
const signed = (metres: number) => `${metres >= 0 ? "+" : "−"}${length(Math.abs(metres))}`;

export function ColumnView({ tile }: { tile: TileInfo }) {
  const { column } = tile;
  const ref = useRef<HTMLCanvasElement>(null);
  const angle = useRef(0.26);
  const drag = useRef({ x: 0, start: 0, moved: false });
  useLayoutEffect(() => {
    drawColumn(ref.current!, tile, angle.current);
  }, [tile]);
  function turn(to: number) {
    angle.current = to;
    drawColumn(ref.current!, tile, to);
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="core-plate">
        <button
          type="button"
          aria-label="Rotate rock column"
          data-tip="Drag to turn the column, or click to rotate it by 30°."
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            drag.current = { x: e.clientX, start: angle.current, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const dx = e.clientX - drag.current.x;
            if (Math.abs(dx) > 3) drag.current.moved = true;
            if (drag.current.moved) turn(drag.current.start + dx * 0.022);
          }}
          onClick={(e) => {
            if (!e.detail || !drag.current.moved) turn(angle.current + Math.PI / 6);
          }}
        >
          <canvas aria-hidden="true" width={320} height={448} ref={ref} />
        </button>
        <ul aria-label="Layer thicknesses">
          {column.layers.map((layer) => (
            <li key={layer.name}>
              <Swatch color={pigments[layer.name]} />
              <span>{layer.name}</span>
              <b>{length(layer.thicknessMetres)}</b>
            </li>
          ))}
          <li>
            <Swatch color={pigments.mantle} />
            <span>Mantle</span>
          </li>
        </ul>
      </div>
      <div className="text-xs text-foreground/75">Illustrative relief · Thin layers enlarged</div>
      <details>
        <summary className="cursor-pointer text-sm text-primary-200">
          Density and surface lift
        </summary>
        <table className="w-full text-sm mt-2">
          <thead>
            <tr className="text-left text-foreground/75">
              <th>Layer</th>
              <th className="text-right">kg/m³</th>
              <th className="text-right" data-tip="How much the layer raises the surface.">
                Lift
              </th>
            </tr>
          </thead>
          <tbody>
            {column.layers.map((layer) => (
              <tr key={layer.name}>
                <td className="first-letter:uppercase">{layer.name}</td>
                <td className="text-right tabular-nums">{layer.density.toLocaleString()}</td>
                <td className="text-right tabular-nums">
                  {layer.name === "sea" ? "—" : length(layer.addsMetres)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export function ColumnFacts({ tile }: { tile: TileInfo }) {
  const { column } = tile;
  return (
    <Facts
      facts={[
        { label: "Base of the crust", value: `${column.crustBaseKm.toFixed(1)} km down` },
        { label: "Lift from its warmth", value: signed(column.warmthMetres) },
        { label: "Bent by loads around", value: signed(column.flexMetres) },
        {
          label: "Trench depth",
          value: column.trenchMetres > 0.5 ? signed(-column.trenchMetres) : "—",
        },
        { label: "River change", value: signed(column.riverMetresPerMyr) + " / Myr" },
        { label: "Tectonic uplift", value: signed(column.upliftMetresPerMyr) + " / Myr" },
        { label: "Squeeze", value: tile.squeeze.toFixed(2) },
        { label: "Heat", value: tile.heat.toFixed(2) },
        {
          label: "Nearest boundary",
          value: `${column.closing > 0.4 ? "closing" : column.closing < -0.4 ? "parting" : "sliding"} · ${column.closingCmPerYear.toFixed(1)} cm/yr`,
        },
      ]}
    />
  );
}
