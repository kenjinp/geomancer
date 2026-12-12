import { useEffect } from "react";
import { useStore } from "zustand";
import store, { setState, requestStep, togglePlayback } from "@/state/Context";
/** Simulated million years per second on offer. */
const SPEEDS = [1, 6, 20, 60];

function playbackKey(event: KeyboardEvent) {
  if (event.key !== " " && event.key !== "ArrowRight") return;
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  if (document.querySelector('#splash, [role="dialog"]')) return;
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input,textarea,select,a") ||
      (target.closest("button") && event.key === " "))
  )
    return;
  event.preventDefault();
  if (event.repeat) return;
  if (event.key === " ") togglePlayback();
  else requestStep();
}

export function Playback() {
  useEffect(() => {
    window.addEventListener("keydown", playbackKey);
    return () => window.removeEventListener("keydown", playbackKey);
  }, []);
  const paused = useStore(store, (state) => state.paused);
  const started = useStore(store, (state) => (state.report?.time ?? 0) > 0);
  const speed = useStore(store, (state) => state.speed);

  const time = useStore(store, (state) => state.report?.time ?? 0);
  return (
    <div className="playback-bar">
      <output data-tip="Elapsed geological time in millions of years." aria-live="off">
        {time.toLocaleString(undefined, { maximumFractionDigits: paused ? 3 : 0 })} Myr
      </output>
      <button
        type="button"
        className="playback"
        aria-keyshortcuts="Space"
        data-tip={paused ? "Resume geological time (Space)." : "Pause geological time (Space)."}
        onClick={togglePlayback}
      >
        {paused ? (started ? "Resume" : "Start") : "Pause"}
      </button>
      <button
        type="button"
        className="step-once"
        aria-keyshortcuts="ArrowRight"
        aria-label="Advance one step"
        data-tip="Pause and advance one simulation step (Right Arrow)."
        onClick={requestStep}
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <path d="M2 3v10l8-5zM12 3h2v10h-2z" />
        </svg>
      </button>
      <div role="group" aria-label="Million years per second" className="segments grow">
        {SPEEDS.map((value) => (
          <button
            type="button"
            key={value}
            data-tip={value + " million years per second (target speed)."}
            aria-pressed={value === speed}
            onClick={() => setState({ speed: value })}
          >
            {value}
          </button>
        ))}
      </div>
      <abbr className="text-foreground/75 no-underline" title="Million years per second">
        Myr/s
      </abbr>
    </div>
  );
}
