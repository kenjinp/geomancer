import { useStore } from "zustand";

import { cn } from "@/lib/ui/utilts";
import { categoryOfTile, type MapKey as MapKeyData } from "@/mapModes/index";
import store, { toggleCategory } from "@/state/Context";

import { Swatch } from "./Section";

/**
 * The key of the current map mode. Each line is a toggle: picking it greys
 * out everything else on the map.
 */
export const MapKey: React.FC<{ mapKey: MapKeyData }> = ({ mapKey }) => {
  const selectedCategory = useStore(store, (state) => state.selectedCategory);
  const hoveredCategory = useStore(store, (state) =>
    categoryOfTile(state.mapMode, state.hover?.tile ?? null),
  );

  return (
    <ul className="flex flex-col gap-px" aria-label={mapKey.title}>
      {mapKey.entries.map((entry) => {
        const selected = entry.category === selectedCategory;
        return (
          <li key={entry.category}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => toggleCategory(entry.category)}
              className={cn(
                "flex w-full items-start gap-2 rounded px-2 py-1 text-left text-sm",
                "hover:bg-white/10 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary",
                selected && "bg-white/15 font-semibold",
                !selected && entry.category === hoveredCategory && "bg-white/5",
                selectedCategory !== null && !selected && "opacity-50",
              )}
            >
              <span className="mt-1 flex">
                <Swatch color={entry.color} />
              </span>
              <span className="grow">
                <span className="block first-letter:uppercase">{entry.name}</span>
                {entry.note && (
                  <span className="block text-xs font-normal text-foreground/50">{entry.note}</span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};
