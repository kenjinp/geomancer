import { useState } from "react";
import { previewSplash } from "../startup";

const themes = {
  night: {
    name: "Night Folio",
    scene: ["Orbit", "Polar lights", "Volcanic rift"],
    emblem: ["Armillary", "Lunar dial", "Crystals", "Hourglass"],
  },
  scriptorium: {
    name: "Scriptorium",
    scene: ["River valley", "Archipelago", "Golden falls"],
    emblem: ["Compass rose", "Oak", "Open atlas", "Fleur-de-lis"],
  },
  press: {
    name: "Press",
    scene: ["Volcano", "Glacier", "Canyon"],
    emblem: ["Rising sun", "Ammonite", "Peaks", "Tide"],
  },
};
type Theme = keyof typeof themes;
type Artwork = "scene" | "emblem";
const ids = Object.keys(themes) as Theme[];

// The inline bootstrap in index.html restores the active pair before first paint.
// Remember the other pairs too, including in sessions with storage disabled.
function readChoice(id: Theme, kind: Artwork) {
  try {
    const index = Number(localStorage.getItem(`geomancer.${kind}.${id}`));
    if (themes[id][kind][index]) return index;
  } catch {
    /* Use the original artwork. */
  }
  return 0;
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem("geomancer." + key, value);
  } catch {
    /* The current session still uses the selection. */
  }
}

export function ThemePicker() {
  const [theme, setTheme] = useState(
    () => (document.documentElement.dataset.theme ?? "night") as Theme,
  );
  const [art, setArt] = useState(() =>
    Object.fromEntries(
      ids.map((id) => [id, { scene: readChoice(id, "scene"), emblem: readChoice(id, "emblem") }]),
    ),
  );
  const current = themes[theme];

  function choose(id: Theme) {
    const root = document.documentElement.dataset;
    root.theme = id;
    root.scene = String(art[id].scene);
    root.emblem = String(art[id].emblem);
    setTheme(id);
    remember("theme", id);
  }
  function select(kind: Artwork, index: number) {
    document.documentElement.dataset[kind] = String(index);
    setArt({ ...art, [theme]: { ...art[theme], [kind]: index } });
    remember(kind + "." + theme, String(index));
  }

  function choices(kind: Artwork, label: string) {
    const selected = art[theme][kind];
    return (
      <div className="art-options" role="group" aria-label={label}>
        <div>
          {label}
          <span>{current[kind][selected]}</span>
        </div>
        {current[kind].map((name, index) => (
          <button
            type="button"
            key={name}
            aria-label={name}
            title={name}
            aria-pressed={selected === index}
            onClick={() => select(kind, index)}
          >
            <span className={kind} style={{ backgroundImage: `var(--${kind}-${index})` }} />
          </button>
        ))}
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        popoverTarget="themes"
        aria-label="Themes"
        data-tip="Choose a theme, landscape and emblem, or preview the splash."
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <path d="M12 2a10 10 0 1 0 0 20c5 0-2-7 4-7h2c6 0 5-7 4-9a10 10 0 0 0-10-4Z" />
          <g fill="currentColor">
            <circle cx="7" cy="14" r="1" />
            <circle cx="7.5" cy="9" r="1" />
            <circle cx="12" cy="6.5" r="1" />
            <circle cx="17" cy="9" r="1" />
          </g>
        </svg>
      </button>
      <div popover="auto" id="themes" className="panel-content" role="group" aria-label="Themes">
        <h2 className="folio-heading">Theme</h2>
        {ids.map((id) => (
          <button key={id} type="button" aria-pressed={theme === id} onClick={() => choose(id)}>
            <span className={"theme-swatch " + id} />
            {themes[id].name}
            {theme === id && (
              <span className="ml-auto" aria-hidden="true">
                ✓
              </span>
            )}
          </button>
        ))}
        {choices("scene", "Landscape")}
        {choices("emblem", "Emblem")}
        <button
          type="button"
          className="preview"
          onClick={(e) => {
            e.currentTarget.parentElement?.hidePopover();
            previewSplash(current.name);
          }}
        >
          Preview splash
        </button>
      </div>
    </>
  );
}
