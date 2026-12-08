import { hexCellCount, HEX_MAX_LEVEL_F32 } from "@geomancer/hex";
import { PLATE_SIM_BOUNDARIES } from "@geomancer/sim/plateSim";
import { Button, ButtonGroup } from "@nextui-org/react";
import { useStore } from "zustand";

import { cn } from "@/lib/ui/utilts";
import { MAP_MODES, mapKey, mapMode as describeMapMode } from "@/mapModes/index";
import store, { MapLayer, setMapMode, setState } from "@/state/Context";

import { SeedInput } from "../SeedInput";
import { MapKey } from "./MapKey";
import { Section, Swatch } from "./Section";

const MIN_HEX_LEVEL = 0;
// Past this the cells are sub-pixel from orbit and approach the float32 limit
// of the GPU implementation (`HEX_MAX_LEVEL_F32`).
const MAX_HEX_LEVEL = Math.min(12, HEX_MAX_LEVEL_F32);

/** Simulated million years per second on offer. */
const SPEEDS = [1, 6, 20, 60];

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
  const hexLevel = useStore(store, (state) => state.hexLevel);
  const plates = useStore(store, (state) => state.plates);
  const paused = useStore(store, (state) => state.paused);
  const speed = useStore(store, (state) => state.speed);
  const selectedCategory = useStore(store, (state) => state.selectedCategory);
  const key = mapKey(mapMode, plates);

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
        <SeedInput />
        <div className="mt-2 flex items-center gap-2 text-xs">
          <Button size="sm" variant="bordered" onPress={() => setState({ paused: !paused })}>
            {paused ? "Resume" : "Pause"}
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
        <div className="flex flex-col gap-1" role="radiogroup" aria-label="Map mode">
          {MAP_MODES.map((mode) => (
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
