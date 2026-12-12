import { floor, int, mix, select, smoothstep } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  CAUSE_COLLISION,
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  CONTINENT,
  ISLAND,
  rgb,
} from "../crust";
import { PLATE_SIM_PROVINCES } from "../types";
import type { ViewState as World } from "./state";
import { ARC_REACH, SHIELD_MYR } from "./lithology";
import type { Keyed, Sample } from "./sample";

type ProvinceName = (typeof PLATE_SIM_PROVINCES)[number]["name"];
/** Each province's place in `PLATE_SIM_PROVINCES`. */
export const PROVINCE = Object.fromEntries(
  PLATE_SIM_PROVINCES.map((province, index) => [province.name, index]),
) as Record<ProvinceName, number>;

/** Land standing higher than this that nothing is raising is what is left of an old range, as a height: about 1,000 m. */
export const OLD_RANGE = 0.15;
/** Squeezed harder than this, a continent is being built on now. */
export const BUILDING = 0.2;
/** Ground this warm was built on within the last ten million years or so. */
export const STILL_WARM = 0.3;
/** A range being built stands at least this high, as a height: about 500 m. */
export const RANGE = 0.08;

/**
 * Tectonic map: what kind of ground each place is, as a geologist's map of
 * tectonic provinces draws it.
 *
 * Like the lithology, nothing here is kept by the simulation: each province
 * is read off the column a cell holds and what is squeezing it now. A range
 * is a mountain belt while plates are still building it, and an ancient one
 * once they have stopped and it is only wearing down. The rest of a
 * continent is its platform, the low stable ground the ranges stand on:
 * shield where it is old enough, shelf where the sea covers it.
 *
 * Later provinces are drawn over earlier ones. The colours come from
 * `PLATE_SIM_PROVINCES`, which the page also uses for its legend.
 */
export function tectonicColor(world: World, sample: Sample): Keyed {
  const [ocean, islands, arc, platform, shield, shelf, ancient, belt] = PLATE_SIM_PROVINCES.map(
    (province) => rgb(Number.parseInt(province.color.slice(1), 16)),
  );
  const crust = world.crust.read[0].element(sample.slot).toVar();
  const tag = world.tag.read[0].element(sample.slot).toVar();
  const cause = floor(tag.x);
  const squeeze = crust.y;
  const continent = sample.kind.equal(CONTINENT);
  const overSlab = cause.equal(CAUSE_UNDER_CONTINENT).or(cause.equal(CAUSE_UNDER_SEA_FLOOR));
  const pressed = cause.equal(CAUSE_COLLISION).or(overSlab);

  const color = ocean.toVar();
  const province = int(PROVINCE["oceanic crust"]).toVar();
  const paint = (where: Node, what: Node, which: number) => {
    color.assign(select(where, what, color));
    province.assign(select(where, int(which), province));
  };
  paint(sample.kind.equal(ISLAND), islands, PROVINCE["volcanic islands"]);
  paint(
    continent.not().and(cause.equal(CAUSE_UNDER_SEA_FLOOR)).and(squeeze.greaterThan(ARC_REACH)),
    arc,
    PROVINCE["island arc"],
  );
  paint(continent, platform, PROVINCE.platform);
  paint(continent.and(crust.w.greaterThan(SHIELD_MYR)), shield, PROVINCE.shield);
  paint(continent.and(sample.land.not()), shelf, PROVINCE.shelf);
  const high = sample.land.and(sample.elevation.greaterThan(OLD_RANGE));
  paint(continent.and(high), ancient, PROVINCE["ancient mountain belt"]);
  paint(
    continent
      .and(sample.land)
      .and(sample.elevation.greaterThan(RANGE))
      .and(
        pressed.and(squeeze.greaterThan(BUILDING)).or(high.and(crust.z.greaterThan(STILL_WARM))),
      ),
    belt,
    PROVINCE["mountain belt"],
  );
  // Darker the deeper at sea, so the floor's shape still reads.
  const shade = select(sample.land, 1, mix(1, 0.75, smoothstep(0, 0.8, sample.elevation.negate())));
  return { color: color.mul(shade), category: province };
}
