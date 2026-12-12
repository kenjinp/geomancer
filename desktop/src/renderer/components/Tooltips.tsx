import { useEffect, useRef } from "react";
import { drawColumn } from "./panels/rockColumn";
import { categoryOfTile } from "@/mapModes/index";
import store, { type Hover } from "@/state/Context";

const coordinate = (n: number, positive: string, negative: string) =>
  Math.abs(n).toFixed(2) + "° " + (n >= 0 ? positive : negative);

function describe(point: Hover, pinned: boolean) {
  const { tile, lat, lon } = point;
  const location = coordinate(lat, "N", "S") + "  ·  " + coordinate(lon, "E", "W");
  if (!tile) return ["Surveying…", location, ""];
  const height = Math.round(Math.abs(tile.elevationMetres)).toLocaleString();
  return [
    (pinned ? "Pinned · " : "") + tile.province,
    [
      location,
      `${tile.kind} · ${tile.rock}`,
      `${tile.elevationMetres < 0 ? "Depth" : "Elevation"} ${height} m`,
      `Plate ${tile.plate} · ${Math.round(tile.ageMillionYears)} Myr · ${tile.plateSpeedCmPerYear.toFixed(1)} cm/yr`,
    ].join("\n"),
    pinned ? "Open Inspect for the rock column" : "Click to pin this tile",
  ];
}

// React mounts the empty shell once. Cursor movement and GPU readbacks
// update the same native nodes, at most once per animation frame.
export function Tooltips() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return bindTooltips(ref.current!);
  }, []);
  return (
    <div className="field-tooltip" hidden role="tooltip" ref={ref}>
      <strong />
      <span />
      <small />
      <canvas width={224} height={314} aria-hidden="true" hidden />
    </div>
  );
}

function bindTooltips(box: HTMLDivElement) {
  const heading = box.querySelector("strong")!;
  const content = box.querySelector("span")!;
  const hint = box.querySelector("small")!;
  const preview = box.querySelector("canvas")!;
  let drawn: Hover["tile"] = null;
  const canvas = document.getElementById("three-canvas");
  const area = document.querySelector(".panel-space");
  const signal = new AbortController();
  const options = { signal: signal.signal, capture: true };
  let x = 0,
    y = 0,
    overMap = false,
    dragging = false;
  let control: HTMLElement | null = null;
  let frame = 0;
  let previous: Hover | null = null;
  let lastPinned = false;
  let width = 0,
    height = 0;
  let highlighted: HTMLElement | null = null;
  let lastCategory: number | null = null;
  const observer = new ResizeObserver(() => {
    if (box.hidden) return;
    width = box.offsetWidth;
    height = box.offsetHeight;
    schedule();
  });
  observer.observe(box);

  function write(lines: string[]) {
    const [title, body, footer] = lines;
    if (heading.textContent !== title) heading.textContent = title;
    if (content.textContent !== body) content.textContent = body;
    if (hint.textContent !== footer) hint.textContent = footer;
    if (box.hidden || control) {
      box.hidden = false;
      width = box.offsetWidth;
      height = box.offsetHeight;
    }
  }

  function draw() {
    frame = 0;
    const { hover, selected, mapMode, cameraMode } = store.getState();
    const category = cameraMode === "orbit" ? categoryOfTile(mapMode, hover?.tile ?? null) : null;
    if (category !== lastCategory || (highlighted && !highlighted.isConnected)) {
      highlighted?.removeAttribute("data-hovered");
      highlighted =
        category === null
          ? null
          : document.querySelector<HTMLElement>('[data-category="' + category + '"]');
      highlighted?.setAttribute("data-hovered", "");
      lastCategory = category;
    }
    if (dragging || document.querySelector('[role="dialog"], :popover-open')) {
      box.hidden = true;
      return;
    }
    let left: number, top: number;
    if (control?.isConnected) {
      const rect = control.getBoundingClientRect();
      box.classList.remove("tile-tip");
      write([control.dataset.heading ?? "", control.dataset.tip ?? "", ""]);
      previous = null;
      left = rect.left + (rect.width - width) / 2;
      // Anchor above the whole icon row, even when the roster wraps.
      // Leave the raised map name and month controls visible in the middle.
      const roster = control.closest(".mode-roster");
      if (roster) {
        const ribbon = roster
          .closest(".map-dock")
          ?.querySelector(".map-ribbon")
          ?.getBoundingClientRect();
        const start = Math.max(6, Math.min(left, innerWidth - width - 6));
        const overlaps = ribbon && start + width + 8 > ribbon.left && start - 8 < ribbon.right;
        const edge = overlaps ? ribbon.top : roster.getBoundingClientRect().top;
        top = edge - height - 20;
      } else {
        top = rect.top > height + 18 ? rect.top - height - 12 : rect.bottom + 12;
      }
    } else {
      const point = overMap ? hover : null;
      const active = point ?? selected;
      const pinned =
        !!selected &&
        (!point ||
          (point.tile &&
            point.tile.cell.i === selected.tile?.cell.i &&
            point.tile.cell.j === selected.tile?.cell.j));
      if (
        cameraMode !== "orbit" ||
        !active ||
        (!point &&
          area?.querySelector(innerWidth < 760 ? ".floating-panel" : ".floating-panel.right"))
      ) {
        box.hidden = true;
        return;
      }
      if (active !== previous || box.hidden || lastPinned !== !!pinned) {
        box.classList.add("tile-tip");
        if (active.tile !== drawn) {
          drawn = active.tile;
          preview.hidden = !drawn;
          if (drawn) drawColumn(preview, drawn);
        }
        write(describe(active, !!pinned));
        previous = active;
        lastPinned = !!pinned;
      }
      if (point) {
        left = x + width + 22 < innerWidth ? x + 16 : x - width - 16;
        top = y + height + 22 < innerHeight ? y + 16 : y - height - 16;
      } else {
        left = innerWidth - width - 14;
        top = area?.getBoundingClientRect().top ?? 64;
      }
    }
    const clamp = (n: number, max: number) => Math.round(Math.max(6, Math.min(n, max - 6)));
    const tx = clamp(left, innerWidth - width);
    const ty = clamp(top, innerHeight - height);
    box.style.transform = `translate3d(${tx}px,${ty}px,0)`;
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function target(element: EventTarget | null) {
    return element instanceof Element ? element.closest<HTMLElement>("[data-tip]") : null;
  }
  function move(e: PointerEvent) {
    x = e.clientX;
    y = e.clientY;
    overMap = e.pointerType !== "touch" && canvas?.contains(e.target as Node) === true;
    const next = e.pointerType === "touch" ? null : target(e.target);
    if (control === next && next) return;
    control = next;
    schedule();
  }
  function release() {
    dragging = false;
    schedule();
  }
  function leave() {
    overMap = false;
    control = null;
    release();
  }
  document.addEventListener("pointermove", move, options);
  document.addEventListener("pointerover", move, options);
  document.addEventListener(
    "pointerdown",
    () => {
      dragging = true;
      control = null;
      schedule();
    },
    options,
  );
  document.addEventListener("pointerup", release, options);
  document.addEventListener("pointercancel", leave, options);
  document.documentElement.addEventListener("pointerleave", leave, options);
  document.addEventListener(
    "focusin",
    (e) => {
      control =
        e.target instanceof Element && e.target.matches(":focus-visible") ? target(e.target) : null;
      schedule();
    },
    options,
  );
  document.addEventListener(
    "focusout",
    () => {
      control = null;
      schedule();
    },
    options,
  );
  document.addEventListener(
    "scroll",
    () => {
      control = null;
      schedule();
    },
    options,
  );
  window.addEventListener("blur", leave, options);
  window.addEventListener(
    "resize",
    () => {
      box.hidden = true;
      schedule();
    },
    options,
  );
  const unsubscribe = store.subscribe((next, prev) => {
    if (
      next.cameraMode !== prev.cameraMode ||
      next.hover !== prev.hover ||
      (!control && next.selected !== prev.selected) ||
      next.mapMode !== prev.mapMode
    )
      schedule();
  });
  return () => {
    unsubscribe();
    observer.disconnect();
    signal.abort();
    cancelAnimationFrame(frame);
    highlighted?.removeAttribute("data-hovered");
  };
}
