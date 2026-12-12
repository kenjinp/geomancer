import { clamp, mix, select, smoothstep, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { overHotspot } from "../behaviours/hotspots";
import { rgb } from "../crust";
import type { ViewState as World } from "./state";
import type { Sample } from "./sample";

/**
 * Volcanism: where volcanic rock lies, and where it is being added to.
 *
 * Everything else is dimmed: land dark grey, sea near black. Volcanic rock
 * that is no longer growing shows violet, deeper the more of it there is.
 * Rock being added to right now shows from orange to yellow-white, and the
 * hotspots themselves are ringed in cyan whether or not they are erupting.
 *
 * The record of old volcanism lasts only as long as the rock does: a pile
 * wears away once nothing feeds it, and its mark fades with it.
 */
export function volcanismColor(world: World, sample: Sample): Node {
  const pile = world.tag.read[0].element(sample.slot).w.toVar();
  const base = select(sample.land, rgb(0x2b2d31), rgb(0x0a1220));
  // Old rock: from a faint tint at the least trace to full violet at 300 m or so.
  const old = mix(rgb(0x3d2f52), rgb(0xb98cf0), smoothstep(0.01, 0.35, pile));
  const color = mix(base, old, smoothstep(0.005, 0.03, pile)).toVar();
  // Erupting: a pile that is warm is one being added to.
  const erupting = smoothstep(0.45, 0.85, sample.heat).mul(smoothstep(0.01, 0.04, pile));
  const fire = mix(rgb(0xff6a1a), rgb(0xfff2b0), clamp(sample.heat.sub(0.6).div(0.3), 0, 1));
  color.assign(mix(color, fire, erupting));
  color.assign(
    select(overHotspot(world, sample.direction), mix(color, vec3(0.13, 0.89, 0.82), 0.45), color),
  );
  return color;
}
