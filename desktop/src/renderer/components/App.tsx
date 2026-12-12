import { NextUIProvider } from "@nextui-org/react";
import { useEffect, useState } from "react";
import "../styles/app.css";
import { useStore } from "zustand";
import store from "@/state/Context";
import { Canvas } from "./Canvas";
import { ClimateProgress } from "./ClimateProgress";
import { FloatingPanel } from "./FloatingPanel";
import { MapDock, Legend } from "./MapDock";
import { Playback } from "./Playback";
import { ThemePicker } from "./ThemePicker";
import { Tooltips } from "./Tooltips";
import { InfoPanel, TilePanel } from "./panels/InfoPanel";
import { MapModePanel } from "./panels/MapModePanel";
import { WebGPUWarning } from "./WebGPUWarning";
import { WelcomeModal } from "./WelcomeModal";
import { Home } from "../views/Home";

export function App() {
  const orbit = useStore(store, (s) => s.cameraMode === "orbit");
  const [left, setLeft] = useState<"World" | "Key" | null>(null);
  const [right, setRight] = useState<"Stats" | "Inspect" | null>(null);
  function toggleLeft(name: NonNullable<typeof left>) {
    if (window.innerWidth < 760) setRight(null);
    setLeft(left === name ? null : name);
  }
  function toggleRight(name: NonNullable<typeof right>) {
    if (window.innerWidth < 760) setLeft(null);
    setRight(right === name ? null : name);
  }
  const [guide, setGuide] = useState(() => {
    try {
      return localStorage.getItem("welcomeModalShown") !== "true";
    } catch {
      return true;
    }
  });

  function closeGuide() {
    setGuide(false);
    try {
      localStorage.setItem("welcomeModalShown", "true");
    } catch {
      // Storage may be disabled. The guide can still be closed for this visit.
    }
  }

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[role="dialog"], :popover-open')) {
        setLeft(null);
        setRight(null);
      }
    };
    const narrow = window.matchMedia("(max-width:759px)");
    const resize = () => {
      if (narrow.matches && left && right) setLeft(null);
    };
    narrow.addEventListener("change", resize);
    document.addEventListener("keydown", close);
    return () => {
      narrow.removeEventListener("change", resize);
      document.removeEventListener("keydown", close);
    };
  }, [left, right]);
  return (
    <NextUIProvider>
      <div className="fixed inset-0 bg-dark">
        <Canvas>
          <Home />
        </Canvas>
        <div
          className="workspace"
          onClick={(event) => {
            // Return pointer users to map shortcuts. Keep Tab focus for keyboard activation.
            if (event.detail && event.target instanceof Element)
              event.target.closest("button")?.blur();
          }}
        >
          <header className="drag-region">
            <h1 className="flex items-center gap-2 font-semibold tracking-wide">
              <svg
                aria-hidden="true"
                width="30"
                height="30"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="0.8"
                className="text-[var(--gold)]"
              >
                <circle cx="12" cy="12" r="10" />
                <ellipse cx="12" cy="12" rx="11.8" ry="4.4" transform="rotate(-30 12 12)" />
                <ellipse cx="12" cy="12" rx="4.6" ry="10" transform="rotate(-30 12 12)" />
                <path
                  d="M12 5l1.3 5.7L18 12l-4.7 1.3L12 19l-1.3-5.7L6 12l4.7-1.3Z"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              Geomancer
            </h1>

            <Playback />
            <nav className="flex gap-1" aria-label="Workspace">
              <button
                type="button"
                aria-expanded={left === "World"}
                data-tip="Set up the world, change cameras and toggle overlays."
                onClick={() => toggleLeft("World")}
              >
                World
              </button>
              <button
                type="button"
                aria-expanded={right === "Stats"}
                data-tip="View world statistics and simulation performance."
                onClick={() => toggleRight("Stats")}
              >
                Stats
              </button>
              <button
                type="button"
                aria-expanded={orbit && right === "Inspect"}
                disabled={!orbit}
                data-tip={
                  orbit
                    ? "Examine the pinned tile and its rock column."
                    : "Switch to Orbit to inspect tiles."
                }
                onClick={() => toggleRight("Inspect")}
              >
                Inspect
              </button>
              <ThemePicker />
              <button
                type="button"
                aria-label="Help"
                data-tip="Open the field guide and project links."
                onClick={() => setGuide(true)}
              >
                ?
              </button>
            </nav>
          </header>
          <div className="panel-space">
            <ClimateProgress />
            {left && (
              <FloatingPanel key={left} side="left" title={left} close={() => setLeft(null)}>
                {left === "Key" ? <Legend /> : <MapModePanel />}
              </FloatingPanel>
            )}
            {right && (orbit || right !== "Inspect") && (
              <FloatingPanel key={right} side="right" title={right} close={() => setRight(null)}>
                {right === "Stats" ? <InfoPanel /> : <TilePanel />}
              </FloatingPanel>
            )}
          </div>
          <MapDock legend={left === "Key"} toggleLegend={() => toggleLeft("Key")} />
        </div>
        <Tooltips />
      </div>
      <WebGPUWarning>
        <WelcomeModal isOpen={guide} onClose={closeGuide} />
      </WebGPUWarning>
    </NextUIProvider>
  );
}
