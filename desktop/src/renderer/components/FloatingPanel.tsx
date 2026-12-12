import { useEffect, useRef, type PropsWithChildren } from "react";

interface PanelProps {
  side: "left" | "right";
  title: string;
  close: () => void;
}

/** Drag within the space between playback and the map dock. */
export function FloatingPanel({ side, title, close, children }: PropsWithChildren<PanelProps>) {
  const panel = useRef<HTMLElement>(null);
  const grab = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const node = panel.current!;
    const area = node.parentElement!;
    const observer = new ResizeObserver(() => {
      if (!node.style.left) return;
      node.style.left =
        Math.max(0, Math.min(node.offsetLeft, area.clientWidth - node.offsetWidth)) + "px";
      node.style.top =
        Math.max(0, Math.min(node.offsetTop, area.clientHeight - node.offsetHeight)) + "px";
    });
    observer.observe(area);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <aside ref={panel} className={"floating-panel panel-content " + side} aria-label={title}>
      <header>
        <div
          data-tip="Drag to reposition this panel."
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const node = panel.current!;
            grab.current = { x: e.clientX - node.offsetLeft, y: e.clientY - node.offsetTop };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const node = panel.current!;
            const area = node.parentElement!;
            node.style.right = "auto";
            node.style.left =
              Math.max(
                0,
                Math.min(e.clientX - grab.current.x, area.clientWidth - node.offsetWidth),
              ) + "px";
            node.style.top =
              Math.max(
                0,
                Math.min(e.clientY - grab.current.y, area.clientHeight - node.offsetHeight),
              ) + "px";
          }}
        >
          {title}
        </div>
        <button
          type="button"
          aria-label={"Close " + title}
          data-tip="Close this panel. Escape closes both panels."
          onClick={close}
        >
          ×
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto">{children}</div>
    </aside>
  );
}
