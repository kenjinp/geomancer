import type { InstancedMesh } from "three";

// The splash lives outside the React root so it can paint while the app downloads.
const artwork = document.getElementById("splash");
let splash = artwork;
let firstDraw = false;
let reveal: () => void;
export const workspaceReady = new Promise<void>((resolve) => {
  reveal = resolve;
  if (!splash) resolve();
});

export function startupStage(label: string) {
  const status = splash?.querySelector('[role="status"]');
  if (status) status.textContent = label;
}

export function finishStartup() {
  if (!splash) return;
  const screen = splash;
  splash = null;
  clearTimeout(skipTimer);
  screen.querySelector("button")?.removeEventListener("click", finishStartup);
  dismiss(screen, reveal);
}

// Reuse the actual startup art so the preview always matches the next visit.
export function previewSplash(name: string) {
  if (!artwork || artwork.isConnected) return;
  document.getElementById("root")?.setAttribute("inert", "");
  artwork.setAttribute("role", "dialog");
  artwork.setAttribute("aria-label", "Splash preview");
  artwork.querySelector('[role="status"]')!.textContent = name;
  const button = artwork.querySelector("button")!;
  button.hidden = false;
  button.textContent = "Return to map";
  const close = () => {
    document.removeEventListener("keydown", escape);
    button.removeEventListener("click", close);
    dismiss(artwork, () =>
      document.querySelector<HTMLButtonElement>('[popovertarget="themes"]')?.focus(),
    );
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };
  button.addEventListener("click", close);
  document.addEventListener("keydown", escape);
  document.body.append(artwork);
  button.focus();
}

function dismiss(screen: HTMLElement, done: () => void) {
  const remove = () => {
    screen.remove();
    screen.classList.remove("departing");
    document.getElementById("root")?.removeAttribute("inert");
    done();
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    remove();
  } else {
    screen.classList.add("departing");
    const fade = screen.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 680,
      easing: "ease-in-out",
    });
    fade.onfinish = fade.oncancel = remove;
  }
}

// Terrain is hidden until the work graph has supplied its position node.
// Three calls this on the mesh before submitting the frame, so wait for
// the following paint opportunity. A skybox-only render cannot dismiss it.
export function terrainDrawn(this: InstancedMesh) {
  if (!splash || firstDraw || !this.count) return;
  firstDraw = true;
  requestAnimationFrame(finishStartup);
}

// A stalled graph should never trap someone behind the splash.
const skipTimer = window.setTimeout(() => {
  const skip = splash?.querySelector("button");
  if (skip) {
    skip.hidden = false;
    skip.addEventListener("click", finishStartup, { once: true });
  }
}, 12000);
