import { abs, floor, int, mix, select, smoothstep } from "three/tsl";
import type { Node } from "three/webgpu";
import { CRUST_KM_PER_HEIGHT, LAND_METRES, SEDIMENT_METRES } from "../constants";
import {
  CAUSE_COLLISION,
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  CONTINENT,
  rgb,
} from "../crust";
import { PLATE_SIM_ROCKS } from "../types";
import type { ViewState as World } from "./state";
import type { Keyed, Sample } from "./sample";

type RockName = (typeof PLATE_SIM_ROCKS)[number]["name"];
/** Each rock's place in `PLATE_SIM_ROCKS`. */
export const ROCK = Object.fromEntries(
  PLATE_SIM_ROCKS.map((rock, index) => [rock.name, index]),
) as Record<RockName, number>;

/** Sediment thicker than this hides the rock under it, in metres. */
export const COVER_METRES = 1000;
/** Volcanic rock piled higher than this is what shows, as a height (about 200 m). */
export const PILE = 0.03;
/** Continental crust thicker than this has had its roots buried deep enough to change them, in km. */
export const ROOT_KM = 45;
/** Collision squeeze past this does the same. */
export const HARD_SQUEEZE = 0.5;
/** Squeeze over a slab from the far side of the arc's band (`behaviours/arcs.ts`) to the trench. */
export const ARC_REACH = 0.28;
/** Continent that has stood this long, in million years, is shield. */
export const SHIELD_MYR = 1000;
/** Crust thinner than this, as a height, is sea floor to a plume (`behaviours/volcanism.ts`). */
export const THIN = 0.5;
/** Reefs grow in sea shallower than this, in metres, */
export const REEF_DEPTH = 200;
/** and nearer the equator than this, as the sine of the latitude (35 degrees). */
export const REEF_LATITUDE = 0.574;

/**
 * Lithology: the rock at the top of each column.
 *
 * Nothing here is kept by the simulation as a rock type. Each name is read
 * off the column a cell already holds (`crust.ts`): how thick its crust
 * is, how old, what lies on it, and what is squeezing it. So it is a map
 * of now: an arc's root is drawn while a slab is under it, and goes back
 * to granite once the slab has gone. Volcanic rock and sediment are
 * layers of the column, so those are a record for as long as they last.
 *
 * Later rocks are drawn over earlier ones: bedrock, then whatever covers
 * it. The colours come from `PLATE_SIM_ROCKS`, which the page also uses
 * for its legend. Land is lighter the higher it stands and sea darker the
 * deeper, so that relief still reads.
 */
export function lithologyColor(world: World, sample: Sample): Keyed {
  const [
    basalt,
    seaMud,
    granite,
    gneiss,
    granodiorite,
    metamorphic,
    sandstone,
    shale,
    andesite,
    lava,
    carbonate,
  ] = PLATE_SIM_ROCKS.map((rock) => rgb(Number.parseInt(rock.color.slice(1), 16)));
  const crust = world.crust.read[0].element(sample.slot).toVar();
  const cover = world.rest.read[0].element(sample.slot).z.mul(SEDIMENT_METRES).toVar();
  const tag = world.tag.read[0].element(sample.slot).toVar();
  const cause = floor(tag.x);
  const overSlab = cause.equal(CAUSE_UNDER_CONTINENT).or(cause.equal(CAUSE_UNDER_SEA_FLOOR));
  const continent = sample.kind.equal(CONTINENT);
  const thickKm = crust.x.mul(CRUST_KM_PER_HEIGHT);
  const squeeze = crust.y;
  const covered = cover.greaterThan(COVER_METRES);

  const color = select(continent, granite, basalt).toVar();
  // The rock's place in `PLATE_SIM_ROCKS`, kept beside its colour.
  const rock = select(continent, int(ROCK.granite), int(ROCK.basalt)).toVar();
  const paint = (where: Node, what: Node, which: Node | number) => {
    color.assign(select(where, what, color));
    rock.assign(select(where, typeof which === "number" ? int(which) : which, rock));
  };

  // Bedrock.
  paint(continent.and(crust.w.greaterThan(SHIELD_MYR)), gneiss, ROCK.gneiss);
  paint(
    continent.and(overSlab).and(squeeze.greaterThan(ARC_REACH)),
    granodiorite,
    ROCK.granodiorite,
  );
  paint(
    continent.and(
      thickKm
        .greaterThan(ROOT_KM)
        .or(cause.equal(CAUSE_COLLISION).and(squeeze.greaterThan(HARD_SQUEEZE))),
    ),
    metamorphic,
    ROCK.metamorphic,
  );
  // Sediment over it: sand on dry land, mud on a drowned margin and on the deep floor.
  paint(
    covered,
    select(continent, select(sample.land, sandstone, shale), seaMud),
    select(
      continent,
      select(sample.land, int(ROCK.sandstone), int(ROCK.shale)),
      int(ROCK["oceanic sediment"]),
    ),
  );
  // Volcanic rock on top of that: an arc's, or a plume's through thin sea floor.
  const onArc = overSlab.or(crust.x.greaterThan(THIN));
  paint(
    tag.w.greaterThan(PILE),
    select(onArc, andesite, lava),
    select(onArc, int(ROCK.andesite), int(ROCK["hotspot basalt"])),
  );
  // Reefs grow on whatever stands in warm shallow water.
  paint(
    sample.land
      .not()
      .and(sample.elevation.greaterThan(-REEF_DEPTH / LAND_METRES))
      .and(abs(sample.direction.z).lessThan(REEF_LATITUDE)),
    carbonate,
    ROCK.carbonate,
  );

  const shade = select(
    sample.land,
    mix(0.88, 1.12, smoothstep(0, 0.6, sample.elevation)),
    mix(1, 0.72, smoothstep(0, 0.8, sample.elevation.negate())),
  );
  return { color: color.mul(shade), category: rock };
}
