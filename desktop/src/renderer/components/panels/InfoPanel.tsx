import type { TileInfo } from "@geomancer/sim/plateSim";
import { useStore } from "zustand";

import { categoryOfTile, keyEntry, mapKey, type KeyEntry } from "@/mapModes/index";
import store from "@/state/Context";

import { ColumnView } from "./ColumnView";
import { Facts } from "./Facts";
import { Section, Swatch } from "./Section";
import { ValidationView } from "./ValidationView";

const EntryHeading: React.FC<{ entry: KeyEntry }> = ({ entry }) => (
  <div className="mb-2 flex items-center gap-2">
    <Swatch color={entry.color} />
    <span className="font-semibold first-letter:uppercase">{entry.name}</span>
  </div>
);

const Hint: React.FC<React.PropsWithChildren> = ({ children }) => (
  <p className="text-sm text-foreground/50">{children}</p>
);

const metres = (value: number) => `${Math.round(value).toLocaleString()} m`;
const coordinate = (value: number, positive: string, negative: string) =>
  `${Math.abs(value).toFixed(2)}° ${value >= 0 ? positive : negative}`;

/** A tile in a person's terms. Lines that would say "none" are left out. */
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
    ...(tile.crustKm > 0 ? [{ label: "Crust", value: `${tile.crustKm.toFixed(1)} km` }] : []),
    ...(tile.sedimentMetres >= 1
      ? [{ label: "Sediment", value: metres(tile.sedimentMetres) }]
      : []),
    ...(tile.volcanicPileMetres >= 1
      ? [
          {
            label: tile.erupting ? "Volcanic rock, erupting" : "Volcanic rock",
            value: metres(tile.volcanicPileMetres),
          },
        ]
      : []),
    ...(tile.feature ? [{ label: "Feature", value: tile.feature }] : []),
    ...(tile.cause ? [{ label: "Squeezed by", value: tile.cause }] : []),
    { label: "Cell", value: `${tile.cell.i}, ${tile.cell.j} at level ${tile.cell.level}` },
  ];
}

/** Right panel: what is picked out, what is under the cursor, and the planet in numbers. */
export const InfoPanel: React.FC = () => {
  const mapMode = useStore(store, (state) => state.mapMode);
  const plates = useStore(store, (state) => state.plates);
  const selectedCategory = useStore(store, (state) => state.selectedCategory);
  const hover = useStore(store, (state) => state.hover);
  const picked = useStore(store, (state) => state.selected);
  const report = useStore(store, (state) => state.report);
  const seed = useStore(store, (state) => state.seed);
  const validation = useStore(store, (state) => state.validation);

  const key = mapKey(mapMode, plates);
  const selected = keyEntry(key, selectedCategory);
  const hovered = keyEntry(key, categoryOfTile(mapMode, hover?.tile ?? null));

  return (
    <aside className="flex h-full flex-col overflow-y-auto bg-background" aria-label="Information">
      <Section title="Highlighted">
        {selected ? (
          <>
            <EntryHeading entry={selected} />
            {selected.note && <p className="mb-2 text-sm text-foreground/60">{selected.note}</p>}
            <Facts facts={selected.details} />
          </>
        ) : selectedCategory !== null ? (
          <Hint>Plate {selectedCategory} is gone: it has joined another plate.</Hint>
        ) : (
          <Hint>
            {key
              ? "Pick a line of the key, or click the map, to highlight it."
              : "This map mode has no key to highlight."}
          </Hint>
        )}
      </Section>

      <Section title="Under cursor">
        {hover ? (
          <>
            {hovered && <EntryHeading entry={hovered} />}
            <Facts
              facts={[
                { label: "Latitude", value: coordinate(hover.lat, "N", "S") },
                { label: "Longitude", value: coordinate(hover.lon, "E", "W") },
                ...(hover.tile ? tileFacts(hover.tile) : []),
              ]}
            />
          </>
        ) : (
          <Hint>Move the cursor over the planet.</Hint>
        )}
      </Section>

      <Section title="Selected column">
        {picked?.tile ? (
          <>
            <p className="mb-2 text-xs text-foreground/50">
              {coordinate(picked.lat, "N", "S")}, {coordinate(picked.lon, "E", "W")} ·{" "}
              {picked.tile.kind} · {picked.tile.rock}
            </p>
            <ColumnView tile={picked.tile} />
          </>
        ) : (
          <Hint>Click the planet to pick a tile and see the column of rock under it.</Hint>
        )}
      </Section>

      {validation && <ValidationView validation={validation} />}

      <Section title="World">
        <Facts
          facts={[
            { label: "Seed", value: String(seed) },
            ...(report
              ? [
                  { label: "Time", value: `${Math.round(report.time).toLocaleString()} Myr` },
                  { label: "Plates", value: String(report.plates) },
                  {
                    label: "Continent",
                    value: `${(report.land * 100).toFixed(0)}% of the surface`,
                  },
                  {
                    label: "Simulation grid",
                    value: `level ${report.level} · ${report.cellCount.toLocaleString()} cells`,
                  },
                  { label: "Ageing", value: `${report.myrPerSecond.toFixed(1)} Myr a second` },
                  { label: "Steps per second", value: report.stepsPerSecond.toFixed(0) },
                  { label: "Frames per second", value: report.framesPerSecond.toFixed(0) },
                ]
              : []),
          ]}
        />
      </Section>
    </aside>
  );
};
