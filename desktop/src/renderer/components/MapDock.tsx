import { useStore } from "zustand";
import { groupOf, MAP_MODES, mapKey, mapMode, mapScale } from "@/mapModes/index";
import store, { setMapMode, setState } from "@/state/Context";
import { MapIcon } from "./MapIcon";
import { MapKey } from "./panels/MapKey";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const groups = ["tectonic", "climate"] as const;

export function MapDock({ legend, toggleLegend }: { legend: boolean; toggleLegend: () => void }) {
  const id = useStore(store, (s) => s.mapMode);
  const mode = mapMode(id);
  const month = useStore(store, (s) => s.month);
  const scale = mapScale(id);
  return (
    <nav aria-label="Map modes" className="map-dock">
      <div className="map-ribbon">
        <button
          type="button"
          aria-expanded={legend}
          data-tip="Show the map description and any legend entries."
          onClick={toggleLegend}
        >
          <span>{mode.label}</span> <small>Key {legend ? "▾" : "▴"}</small>
        </button>
        {groupOf(mode) === "climate" && (
          <label className="month">
            {MONTHS[month]}
            <input
              type="range"
              min="0"
              max="11"
              aria-label="Climate month"
              aria-valuetext={MONTHS[month]}
              data-tip="Change the month shown on climate maps."
              value={month}
              onChange={(event) => setState({ month: Number(event.target.value) })}
            />
          </label>
        )}
        {scale && (
          <div className="map-scale" aria-label={`Scale, ${scale.unit}`}>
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
            <div className="mt-0.5 flex justify-between text-foreground/75">
              <span>{scale.stops[0].value}</span>
              <span>{scale.unit}</span>
              <span>{scale.stops[scale.stops.length - 1].value}</span>
            </div>
          </div>
        )}
      </div>
      <div className="mode-roster">
        {groups.map((group) => (
          <div
            key={group}
            role="group"
            aria-label={group === "tectonic" ? "Tectonics" : "Climate"}
            className={"mode-group " + group}
            onKeyDown={(event) => {
              const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
              const index = buttons.indexOf(event.target as HTMLButtonElement);
              if (index < 0) return;
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              buttons[(index + step + buttons.length) % buttons.length].focus();
            }}
          >
            {MAP_MODES.filter((item) => groupOf(item) === group).map((item) => (
              <button
                type="button"
                key={item.id}
                aria-label={item.label}
                aria-description={item.description}
                data-tip={item.description}
                data-heading={item.label}
                aria-pressed={item.id === id}
                onClick={() => setMapMode(item.id)}
              >
                <MapIcon id={item.id} />
              </button>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
}

export function Legend() {
  const id = useStore(store, (s) => s.mapMode);
  const plates = useStore(store, (s) => s.plates);
  const selected = useStore(store, (s) => s.selectedCategory);
  const climate = useStore(store, (s) => s.climate);
  const key = mapKey(id, plates);
  const mode = mapMode(id);
  return (
    <>
      <div className="p-3">
        <h2 className="folio-heading">{mode.label}</h2>
        <p className="mt-2">{mode.description}</p>
        {groupOf(mode) === "climate" && (
          <div className="mt-2 text-sm text-primary-200">
            {climate.working
              ? "Calculating climate…"
              : climate.time === null
                ? "No climate yet."
                : "Climate at " + Math.round(climate.time) + " Myr"}
          </div>
        )}
      </div>
      {key && (
        <>
          <div className="flex justify-between px-3 text-sm text-primary-200">
            {key.title}
            {selected !== null && (
              <button
                type="button"
                data-tip="Remove the highlight from this map."
                onClick={() => setState({ selectedCategory: null })}
              >
                Clear
              </button>
            )}
          </div>
          <div className="p-1">
            <MapKey mapKey={key} />
          </div>
        </>
      )}
    </>
  );
}
