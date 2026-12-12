import { hexCellCount, HEX_MAX_LEVEL_F32 } from "@geomancer/hex";
import { PLATE_SIM_BOUNDARIES } from "@geomancer/sim/plateSim";
import { useEffect, useState } from "react";
import { useStore } from "zustand";

import { cn } from "@/lib/ui/utilts";
import { PALEO_MAPS, type StartId } from "@/lib/validation/maps";
import store, {
  type CameraMode,
  MapLayer,
  setRoughness,
  setStart,
  setState,
} from "@/state/Context";

import { SeedInput } from "../SeedInput";

import { Section, Swatch } from "./Section";

const MIN_HEX_LEVEL = 0;
// Past this the cells are sub-pixel from orbit and approach the float32 limit
// of the GPU implementation (`HEX_MAX_LEVEL_F32`).
const MAX_HEX_LEVEL = Math.min(12, HEX_MAX_LEVEL_F32);

/** What a planet can be laid out from. */
const STARTS: { id: StartId; label: string }[] = [
  { id: "random", label: "Seed" },
  { id: "pangaea", label: PALEO_MAPS.pangaea.label },
  { id: "earth", label: PALEO_MAPS.earth.label },
];

const CAMERAS: { id: CameraMode; label: string; how: string }[] = [
  { id: "orbit", label: "Orbit", how: "Drag to rotate. Scroll to zoom." },
  {
    id: "fly",
    label: "Fly",
    how: "W A S D to fly, E and Q up and down, drag to look, Shift for speed, scroll to change it.",
  },
  {
    id: "walk",
    label: "Walk",
    how: "W A S D to walk, drag to look, Shift to run, scroll to change speed.",
  },
];

const OVERLAYS = [
  { label: "Hillshade", tip: "Shade slopes to bring out relief.", mapLayer: MapLayer.HILLSHADE },
  { label: "Rivers", tip: "Trace the largest drainage channels.", mapLayer: MapLayer.RIVERS },
  {
    label: "Boundaries",
    tip: "Show plate edges by type of motion.",
    mapLayer: MapLayer.BOUNDARIES,
  },
  { label: "Hex grid", tip: "Draw the display grid over the terrain.", mapLayer: MapLayer.HEXGRID },
  {
    label: "Sunlight",
    tip: "Light the globe from the sun, with a day and night side.",
    mapLayer: MapLayer.REALISTIC_LIGHTING,
  },
];

export const MapModePanel: React.FC = () => {
  const mapLayers = useStore(store, (state) => state.mapLayers);
  const cameraMode = useStore(store, (state) => state.cameraMode);
  const hexLevel = useStore(store, (state) => state.hexLevel);
  const roughness = useStore(store, (state) => state.roughness);
  const start = useStore(store, (state) => state.start);
  // The slider moves freely; the planet is laid out again when it is let go.
  const [roughnessShown, setRoughnessShown] = useState(roughness);
  useEffect(() => setRoughnessShown(roughness), [roughness]);
  const setHexLevel = (level: number) => {
    setState({ hexLevel: Math.min(MAX_HEX_LEVEL, Math.max(MIN_HEX_LEVEL, level)) });
  };
  const toggleLayer = (mapLayer: MapLayer) => {
    setState({
      mapLayers: mapLayers.includes(mapLayer)
        ? mapLayers.filter((layer) => layer !== mapLayer)
        : [...mapLayers, mapLayer],
    });
  };

  return (
    <>
      <Section title="Starting map">
        <div role="group" aria-label="Start from" className="segments mb-2">
          {STARTS.map((option) => (
            <button
              type="button"
              key={option.id}
              data-tip={
                option.id === "random"
                  ? "Generate continents from a seed. Changing the source resets time."
                  : "Reset the planet to " + option.label + "."
              }
              aria-pressed={option.id === start}
              onClick={() => setStart(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <SeedInput />
        {start === "pangaea" && (
          <p className="mt-2 text-sm text-foreground/75">
            Run 200 million years from Pangaea to compare the result with Earth today (PALEOMAP,
            Scotese &amp; Wright 2018).
          </p>
        )}
        <label className={cn("mt-2 flex flex-col gap-1 text-sm", { hidden: start !== "random" })}>
          <span className="flex justify-between">
            <span>Continent roughness</span>
            <span className="text-foreground/75">{Math.round(roughnessShown * 100)}%</span>
          </span>
          <input
            type="range"
            data-tip="Increase to break up the continents. Releasing resets the simulation."
            className="w-full accent-primary-300"
            min={0}
            max={1}
            aria-valuetext={`${Math.round(roughnessShown * 100)}%`}
            step={0.05}
            value={roughnessShown}
            onChange={(e) => setRoughnessShown(Number(e.target.value))}
            onPointerUp={() => setRoughness(roughnessShown)}
            onKeyUp={() => setRoughness(roughnessShown)}
            onBlur={() => setRoughness(roughnessShown)}
          />
        </label>
      </Section>
      <Section title="Camera">
        <div role="group" aria-label="Camera" className="segments">
          {CAMERAS.map((option) => (
            <button
              type="button"
              key={option.id}
              data-tip={option.how}
              aria-pressed={option.id === cameraMode}
              onClick={() => setState({ cameraMode: option.id })}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-sm text-foreground/75">
          {CAMERAS.find((option) => option.id === cameraMode)?.how}
        </p>
      </Section>

      <Section title="Overlays">
        <div className="overlays grid grid-cols-2 gap-1">
          {OVERLAYS.map((overlay) => (
            <button
              type="button"
              key={overlay.mapLayer}
              data-tip={overlay.tip}
              aria-pressed={mapLayers.includes(overlay.mapLayer)}
              onClick={() => toggleLayer(overlay.mapLayer)}
            >
              {overlay.label}
            </button>
          ))}
        </div>
        {mapLayers.includes(MapLayer.BOUNDARIES) && (
          <ul className="mt-2 flex flex-col gap-1 text-sm" aria-label="Plate boundaries">
            {PLATE_SIM_BOUNDARIES.map((kind) => (
              <li key={kind.name} className="flex items-start gap-2">
                <span className="mt-0.5 flex">
                  <Swatch color={kind.color} />
                </span>
                <span>
                  <span className="first-letter:uppercase">{kind.name}</span>
                  <span className="text-foreground/70">: {kind.note}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex items-center gap-2 text-sm">
          <div role="group" aria-label="Hex grid resolution" className="segments shrink-0">
            <button
              type="button"
              data-tip="Reduce the display grid resolution."
              aria-label="Coarser hex grid"
              disabled={hexLevel <= MIN_HEX_LEVEL}
              onClick={() => setHexLevel(hexLevel - 1)}
            >
              −
            </button>
            <button
              type="button"
              data-tip="Increase the display grid resolution."
              aria-label="Finer hex grid"
              disabled={hexLevel >= MAX_HEX_LEVEL}
              onClick={() => setHexLevel(hexLevel + 1)}
            >
              +
            </button>
          </div>
          <span>
            Hex level {hexLevel} · {hexCellCount(hexLevel).toLocaleString()} cells
          </span>
        </div>
      </Section>
    </>
  );
};
