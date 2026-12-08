import type { ColumnLayer, TileInfo } from "@geomancer/sim/plateSim";

import { Facts } from "./Facts";

const COLOURS: Record<ColumnLayer["name"], string> = {
  sea: "#3f8fc9",
  sediment: "#d8c38a",
  "volcanic rock": "#6b3b3b",
  crust: "#9a8f86",
};
/** The drawing is this tall, and no layer is drawn thinner than this, so that a thin one can be seen. */
const HEIGHT = 150;
const THINNEST = 4;

const length = (metres: number) =>
  Math.abs(metres) >= 10_000
    ? `${(metres / 1000).toFixed(1)} km`
    : `${Math.round(metres).toLocaleString()} m`;
const signed = (metres: number) => `${metres >= 0 ? "+" : "−"}${length(Math.abs(metres))}`;

/**
 * A tile's column of rock: its layers drawn top to bottom (thin ones
 * thicker than they are, so they show), and each thing that goes into the
 * height of its surface.
 */
export const ColumnView: React.FC<{ tile: TileInfo }> = ({ tile }) => {
  const { column } = tile;
  const total = column.layers.reduce((sum, layer) => sum + layer.thicknessMetres, 0) || 1;
  const drawn = column.layers.map((layer) =>
    Math.max((layer.thicknessMetres / total) * HEIGHT, THINNEST),
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2 text-xs">
        <div className="w-10 shrink-0 overflow-hidden rounded-sm border border-black/40">
          {column.layers.map((layer, index) => (
            <div
              key={layer.name}
              title={`${layer.name}: ${length(layer.thicknessMetres)}`}
              style={{ height: drawn[index], backgroundColor: COLOURS[layer.name] }}
            />
          ))}
          <div title="mantle" style={{ height: 14, backgroundColor: "#5a3d2b" }} />
        </div>
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-left text-foreground/50">
              <th className="font-normal">Layer</th>
              <th className="text-right font-normal">Thick</th>
              <th className="text-right font-normal">kg/m³</th>
              <th className="text-right font-normal">Lifts</th>
            </tr>
          </thead>
          <tbody>
            {column.layers.map((layer) => (
              <tr key={layer.name}>
                <td className="first-letter:uppercase">{layer.name}</td>
                <td className="text-right">{length(layer.thicknessMetres)}</td>
                <td className="text-right">{layer.density.toLocaleString()}</td>
                <td className="text-right">
                  {layer.name === "sea" ? "" : length(layer.addsMetres)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Facts
        facts={[
          {
            label: tile.elevationMetres >= 0 ? "Surface height" : "Surface depth",
            value: length(Math.abs(tile.elevationMetres)),
          },
          { label: "Base of the crust", value: `${column.crustBaseKm.toFixed(1)} km down` },
          { label: "Age of the plate", value: `${Math.round(tile.ageMillionYears)} Myr` },
          { label: "Lift from its warmth", value: signed(column.warmthMetres) },
          { label: "Bent by loads around", value: signed(column.flexMetres) },
          ...(column.trenchMetres > 0.5
            ? [{ label: "Bent into trench", value: signed(-column.trenchMetres) }]
            : []),
          ...(Math.abs(column.riverMetresPerMyr) >= 0.5
            ? [
                {
                  label: column.riverMetresPerMyr < 0 ? "Rivers cut down" : "Rivers lay down",
                  value: `${length(Math.abs(column.riverMetresPerMyr))} / Myr`,
                },
              ]
            : []),
          ...(Math.abs(column.upliftMetresPerMyr) >= 0.5
            ? [
                {
                  label: column.upliftMetresPerMyr > 0 ? "Tectonics raises" : "Tectonics lowers",
                  value: `${length(Math.abs(column.upliftMetresPerMyr))} / Myr`,
                },
              ]
            : []),
          { label: "Squeeze", value: tile.squeeze.toFixed(2) },
          { label: "Heat", value: tile.heat.toFixed(2) },
          {
            label: "Nearest boundary",
            value: `${column.closing > 0.4 ? "closing" : column.closing < -0.4 ? "parting" : "sliding"} · ${column.closingCmPerYear.toFixed(1)} cm/yr`,
          },
        ]}
      />
    </div>
  );
};
