import { hexCellCount, HEX_MAX_LEVEL_F32 } from "@geomancer/hex";
import { PLATE_SIM_BOUNDARIES } from "@geomancer/sim/plateSim";
import { Button, ButtonGroup } from "@nextui-org/react";
import { useEffect, useState } from "react";
import { useStore } from "zustand";

import { cn } from "@/lib/ui/utilts";
import {
  groupOf,
  MAP_MODES,
  mapKey,
  mapMode as describeMapMode,
  mapScale,
  type MapModeGroup,
} from "@/mapModes/index";
import { PALEO_MAPS, type StartId } from "@/lib/validation/maps";
import store, {
  type CameraMode,
  MapLayer,
  setMapMode,
  setRoughness,
  setStart,
  setState,
} from "@/state/Context";

import { SeedInput } from "../SeedInput";
import { MapKey } from "./MapKey";
import { Section, Swatch } from "./Section";

const MIN_HEX_LEVEL = 0;
// Past this the cells are sub-pixel from orbit and approach the float32 limit
// of the GPU implementation (`HEX_MAX_LEVEL_F32`).
const MAX_HEX_LEVEL = Math.min(12, HEX_MAX_LEVEL_F32);

/** Simulated million years per second on offer. */
const SPEEDS = [1, 6, 20, 60];

/** What a planet can be laid out from. */
const STARTS: { id: StartId; label: string }[] = [
  { id: "random", label: "Seed" },
  { id: "pangaea", label: PALEO_MAPS.pangaea.label },
  { id: "earth", label: PALEO_MAPS.earth.label },
];

const CAMERAS: { id: CameraMode; label: string; how: string }[] = [
  { id: "orbit", label: "Orbit", how: "Drag to turn the planet, scroll to come closer." },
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

const GROUPS: { id: MapModeGroup; label: string }[] = [
  { id: "tectonic", label: "Tectonic" },
  { id: "climate", label: "Climate" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const OVERLAYS = [
  { label: "Hillshade", mapLayer: MapLayer.HILLSHADE },
  { label: "Rivers", mapLayer: MapLayer.RIVERS },
  { label: "Boundaries", mapLayer: MapLayer.BOUNDARIES },
  { label: "Hex grid", mapLayer: MapLayer.HEXGRID },
  { label: "Sunlight", mapLayer: MapLayer.REALISTIC_LIGHTING },
];

/** Left panel: which map is shown, its key, and what is drawn over it. */
export const MapModePanel: React.FC = () => {
  const mapMode = useStore(store, (state) => state.mapMode);
  const mapLayers = useStore(store, (state) => state.mapLayers);
  const cameraMode = useStore(store, (state) => state.cameraMode);
  const hexLevel = useStore(store, (state) => state.hexLevel);
  const plates = useStore(store, (state) => state.plates);
  const paused = useStore(store, (state) => state.paused);
  const started = useStore(store, (state) => (state.report?.time ?? 0) > 0);
  const speed = useStore(store, (state) => state.speed);
  const roughness = useStore(store, (state) => state.roughness);
  const start = useStore(store, (state) => state.start);
  // The slider moves freely; the planet is laid out again when it is let go.
  const [roughnessShown, setRoughnessShown] = useState(roughness);
  useEffect(() => setRoughnessShown(roughness), [roughness]);
  const selectedCategory = useStore(store, (state) => state.selectedCategory);
  const key = mapKey(mapMode, plates);
  const scale = mapScale(mapMode);
  const month = useStore(store, (state) => state.month);
  const climate = useStore(store, (state) => state.climate);
  const time = useStore(store, (state) => state.report?.time ?? 0);
  // The tab shown follows the map mode, and can be turned to look at the other's list.
  const [group, setGroup] = useState<MapModeGroup>(groupOf(describeMapMode(mapMode)));
  useEffect(() => setGroup(groupOf(describeMapMode(mapMode))), [mapMode]);
  const climateShown = groupOf(describeMapMode(mapMode)) === "climate";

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
    <aside className="flex h-full flex-col bg-background" aria-label="Map">
      <Section title="World">
        <ButtonGroup aria-label="Start from" className="mb-2">
          {STARTS.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant="ghost"
              aria-pressed={option.id === start}
              className={cn("px-2", { "bg-primary/30": option.id === start })}
              onPress={() => setStart(option.id)}
            >
              {option.label}
            </Button>
          ))}
        </ButtonGroup>
        <SeedInput />
        {start === "pangaea" && (
          <p className="mt-2 text-xs text-foreground/60">
            The Earth of 200 million years ago (PALEOMAP, Scotese &amp; Wright 2018). It runs for
            200 million years and is then held against today&apos;s.
          </p>
        )}
        <label className={cn("mt-2 flex flex-col gap-1 text-xs", { hidden: start !== "random" })}>
          <span className="flex justify-between">
            <span>Continent roughness</span>
            <span className="text-foreground/60">{Math.round(roughnessShown * 100)}%</span>
          </span>
          <input
            type="range"
            className="w-full accent-primary"
            min={0}
            max={1}
            step={0.05}
            value={roughnessShown}
            onChange={(e) => setRoughnessShown(Number(e.target.value))}
            onPointerUp={() => setRoughness(roughnessShown)}
            onKeyUp={() => setRoughness(roughnessShown)}
            onBlur={() => setRoughness(roughnessShown)}
          />
        </label>
        <div className="mt-2 flex items-center gap-2 text-xs">
          <Button size="sm" variant="bordered" onPress={() => setState({ paused: !paused })}>
            {paused ? (started ? "Resume" : "Start") : "Pause"}
          </Button>
          <ButtonGroup aria-label="Million years per second">
            {SPEEDS.map((value) => (
              <Button
                key={value}
                size="sm"
                variant="ghost"
                aria-pressed={value === speed}
                className={cn("min-w-8 px-2", { "bg-primary/30": value === speed })}
                onPress={() => setState({ speed: value })}
              >
                {value}
              </Button>
            ))}
          </ButtonGroup>
          <span className="text-foreground/60">Myr/s</span>
        </div>
      </Section>

      <Section title="Map mode">
        <ButtonGroup aria-label="Kind of map" className="mb-2">
          {GROUPS.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant="ghost"
              aria-pressed={option.id === group}
              className={cn("px-2", { "bg-primary/30": option.id === group })}
              onPress={() => setGroup(option.id)}
            >
              {option.label}
            </Button>
          ))}
        </ButtonGroup>
        <div className="flex flex-col gap-1" role="radiogroup" aria-label="Map mode">
          {MAP_MODES.filter((mode) => groupOf(mode) === group).map((mode) => (
            <button
              key={mode.id}
              type="button"
              role="radio"
              aria-checked={mode.id === mapMode}
              onClick={() => setMapMode(mode.id)}
              className={cn(
                "rounded px-2 py-1 text-left text-sm hover:bg-white/10",
                "focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary",
                mode.id === mapMode && "bg-primary/30 font-semibold",
              )}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-foreground/60">{describeMapMode(mapMode).description}</p>
        {scale && (
          <div className="mt-2 text-xs" aria-label={`Scale, ${scale.unit}`}>
            <div
              className="h-2 rounded"
              style={{
                background: `linear-gradient(to right, ${scale.stops
                  .map(
                    (stop) =>
                      `${stop.color} ${(
                        ((stop.value - scale.stops[0].value) /
                          (scale.stops[scale.stops.length - 1].value - scale.stops[0].value)) *
                        100
                      ).toFixed(1)}%`,
                  )
                  .join(", ")})`,
              }}
            />
            <div className="mt-0.5 flex justify-between text-foreground/60">
              <span>{scale.stops[0].value}</span>
              <span>{scale.unit}</span>
              <span>{scale.stops[scale.stops.length - 1].value}</span>
            </div>
          </div>
        )}
        {climateShown && (
          <label className="mt-2 flex flex-col gap-1 text-xs">
            <span className="flex justify-between">
              <span>Month</span>
              <span className="text-foreground/60">{MONTHS[month]}</span>
            </span>
            <input
              type="range"
              className="w-full accent-primary"
              min={0}
              max={11}
              step={1}
              value={month}
              onChange={(e) => setState({ month: Number(e.target.value) })}
            />
            <span className="text-foreground/60">
              {climate.working
                ? `Working the climate out… ${climate.progress ? `(${climate.progress.stage}, ${Math.round(climate.progress.done * 100)}%)` : ""}`
                : climate.time === null
                  ? "No climate yet."
                  : Math.abs(time - climate.time) < 0.5
                    ? "Climate of the planet as it is."
                    : `Climate of the planet at ${Math.round(climate.time)} Myr.`}
            </span>
          </label>
        )}
      </Section>

      {key && (
        <div className="flex min-h-0 grow flex-col border-b border-dark">
          <header className="flex items-center justify-between px-3 pt-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground/60">
              Key: {key.title}
            </h2>
            {selectedCategory !== null && (
              <button
                type="button"
                className="text-xs text-foreground/60 underline hover:text-foreground"
                onClick={() => setState({ selectedCategory: null })}
              >
                Clear
              </button>
            )}
          </header>
          <div className="min-h-0 grow overflow-y-auto p-1">
            <MapKey mapKey={key} />
          </div>
        </div>
      )}
      {!key && <div className="grow border-b border-dark" />}

      <Section title="Camera">
        <ButtonGroup aria-label="Camera">
          {CAMERAS.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant="ghost"
              aria-pressed={option.id === cameraMode}
              className={cn("px-2", { "bg-primary/30": option.id === cameraMode })}
              onPress={() => setState({ cameraMode: option.id })}
            >
              {option.label}
            </Button>
          ))}
        </ButtonGroup>
        <p className="mt-2 text-xs text-foreground/60">
          {CAMERAS.find((option) => option.id === cameraMode)?.how}
        </p>
      </Section>

      <Section title="Overlays">
        <div className="flex flex-wrap gap-2">
          {OVERLAYS.map((overlay) => (
            <Button
              key={overlay.mapLayer}
              variant="bordered"
              size="sm"
              aria-pressed={mapLayers.includes(overlay.mapLayer)}
              className={cn({ "bg-primary/30": mapLayers.includes(overlay.mapLayer) })}
              onPress={() => toggleLayer(overlay.mapLayer)}
            >
              {overlay.label}
            </Button>
          ))}
        </div>
        {mapLayers.includes(MapLayer.BOUNDARIES) && (
          <ul className="mt-2 flex flex-col gap-1 text-xs" aria-label="Plate boundaries">
            {PLATE_SIM_BOUNDARIES.map((kind) => (
              <li key={kind.name} className="flex items-start gap-2">
                <span className="mt-0.5 flex">
                  <Swatch color={kind.color} />
                </span>
                <span>
                  <span className="first-letter:uppercase">{kind.name}</span>
                  <span className="text-foreground/50">: {kind.note}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex items-center gap-2 text-xs">
          <ButtonGroup>
            <Button
              variant="ghost"
              size="sm"
              isIconOnly
              aria-label="Coarser hex grid"
              isDisabled={hexLevel <= MIN_HEX_LEVEL}
              onPress={() => setHexLevel(hexLevel - 1)}
            >
              −
            </Button>
            <Button
              variant="ghost"
              size="sm"
              isIconOnly
              aria-label="Finer hex grid"
              isDisabled={hexLevel >= MAX_HEX_LEVEL}
              onPress={() => setHexLevel(hexLevel + 1)}
            >
              +
            </Button>
          </ButtonGroup>
          <span>
            Hex level {hexLevel} · {hexCellCount(hexLevel).toLocaleString()} cells
          </span>
        </div>
      </Section>
    </aside>
  );
};
