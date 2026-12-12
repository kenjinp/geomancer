import type { TileInfo } from "@geomancer/sim/plateSim";
import { useStore } from "zustand";
import store from "@/state/Context";
import { ColumnFacts, ColumnView } from "./ColumnView";
import { Facts } from "./Facts";
import { Section } from "./Section";
import { ValidationView } from "./ValidationView";

const metres = (value: number) => `${Math.round(value).toLocaleString()} m`;
const coordinate = (value: number, positive: string, negative: string) =>
  `${Math.abs(value).toFixed(2)}° ${value >= 0 ? positive : negative}`;

// Keep the same rows as a selected tile evolves.
function tileFacts(tile: TileInfo): { label: string; value: string }[] {
  return [
    { label: "Kind", value: tile.kind },
    { label: "Rock", value: tile.rock },
    {
      label: tile.elevationMetres >= 0 ? "Height" : "Depth",
      value: metres(Math.abs(tile.elevationMetres)),
    },
    { label: "Plate", value: `${tile.plate} · ${tile.plateSpeedCmPerYear.toFixed(1)} cm/yr` },
    { label: "Age", value: `${Math.round(tile.ageMillionYears).toLocaleString()} Myr` },

    { label: "Continental crust", value: tile.crustKm > 0 ? tile.crustKm.toFixed(1) + " km" : "—" },
    { label: "Sediment", value: metres(tile.sedimentMetres) },
    {
      label: "Volcanic rock",
      value: metres(tile.volcanicPileMetres) + (tile.erupting ? " • active" : ""),
    },
    { label: "Feature", value: tile.feature ?? "—" },
    { label: "Squeezed by", value: tile.cause ?? "—" },
    { label: "Cell", value: `${tile.cell.i}, ${tile.cell.j} · L${tile.cell.level}` },
  ];
}

export function TilePanel() {
  const picked = useStore(store, (s) => s.selected);
  if (!picked?.tile)
    return (
      <p className="p-4">
        Click the globe to pin a tile here. Move the pointer to compare nearby terrain without
        changing the selection.
      </p>
    );
  return (
    <>
      <Section title="Rock column">
        <p className="mb-3">
          {coordinate(picked.lat, "N", "S")} · {coordinate(picked.lon, "E", "W")}
        </p>
        <ColumnView tile={picked.tile} />
      </Section>
      <Section title="Tile details">
        <Facts facts={tileFacts(picked.tile)} />
      </Section>
      <Section title="Surface change">
        <ColumnFacts tile={picked.tile} />
      </Section>
    </>
  );
}

export function InfoPanel() {
  const report = useStore(store, (state) => state.report);
  const seed = useStore(store, (state) => state.seed);
  const validation = useStore(store, (state) => state.validation);
  return (
    <>
      <Section title="World statistics">
        <Facts
          facts={[
            { label: "Seed", value: String(seed) },
            ...(report
              ? [
                  { label: "Time", value: `${Math.round(report.time).toLocaleString()} Myr` },
                  { label: "Plates", value: String(report.plates) },
                  {
                    label: "Land",
                    value: `${(report.land * 100).toFixed(0)}%`,
                  },
                  {
                    label: "Simulation grid",
                    value: `level ${report.level} · ${report.cellCount.toLocaleString()} cells`,
                  },
                  { label: "Actual speed", value: `${report.myrPerSecond.toFixed(1)} Myr/s` },
                  { label: "Simulation steps", value: report.steps.toLocaleString() },
                  { label: "Steps per second", value: report.stepsPerSecond.toFixed(0) },
                  { label: "Frames per second", value: report.framesPerSecond.toFixed(0) },
                ]
              : []),
          ]}
        />
      </Section>

      {validation && <ValidationView validation={validation} />}
      <div className="armillary h-36" aria-hidden="true" />
    </>
  );
}
