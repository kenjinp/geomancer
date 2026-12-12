import { float, floor, int, max, select, texture, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { CLIMATE_HEIGHT, CLIMATE_WIDTH, LAPSE_RATE } from "../../climate/energyBalance";
import { KOPPEN, KOPPEN_RULES as R } from "../../climate/koppen";
import { LAND_METRES } from "../constants";
import { rgb } from "../crust";
import type { ViewState as World } from "./state";
import { terrainColor } from "./palettes";
import type { Keyed, Sample } from "./sample";
import { climateUv } from "./wind";

/** The zone (its number in `KOPPEN`) that a year's figures come to, where the ground is `colder` than sea level. */
function zoneFrom(heat: Node, rains: Node, seasons: Node, colder: Node): Node {
  const coldest = heat.x.sub(colder);
  const warmest = heat.y.sub(colder);
  const mean = heat.z.sub(colder);
  const fourth = heat.w.sub(colder);
  const rain = rains.x;
  const driest = rains.y;
  const share = rains.z;
  const [summerDriest, summerWettest, winterDriest, winterWettest] = [
    seasons.x,
    seasons.y,
    seasons.z,
    seasons.w,
  ];

  const needs = mean
    .mul(2)
    .add(
      select(
        share.greaterThanEqual(R.inOneSeason),
        float(28),
        select(share.lessThanEqual(1 - R.inOneSeason), float(0), float(14)),
      ),
    );
  const dry = select(rain.lessThan(needs.mul(5)), int(3), int(5)).add(
    select(mean.greaterThanEqual(R.hotDry), int(0), int(1)),
  );
  const polar = select(warmest.greaterThan(R.freezing), int(28), int(29));
  const tropical = select(
    driest.greaterThanEqual(R.noDryMonth),
    int(0),
    select(driest.greaterThanEqual(float(100).sub(rain.div(25))), int(1), int(2)),
  );
  const drySummer = summerDriest
    .lessThan(R.drySummerUnder)
    .and(summerDriest.lessThan(winterWettest.div(3)));
  const dryWinter = winterDriest.lessThan(summerWettest.div(10));
  const season = select(
    drySummer.and(dryWinter.not().or(share.lessThan(0.5))),
    int(0),
    select(dryWinter, int(1), int(2)),
  );
  const cold = coldest.lessThanEqual(R.freezing);
  const summer = select(
    warmest.greaterThanEqual(R.hotSummer),
    int(0),
    select(
      fourth.greaterThanEqual(R.summer),
      int(1),
      select(cold.and(coldest.lessThan(R.bitter)), int(3), int(2)),
    ),
  );
  const temperate = select(
    cold,
    int(16).add(season.mul(4)).add(summer),
    int(7).add(season.mul(3)).add(summer),
  );
  return select(
    rain.lessThan(needs.mul(10)),
    dry,
    select(
      warmest.lessThan(R.summer),
      polar,
      select(coldest.greaterThanEqual(R.tropical), tropical, temperate),
    ),
  );
}

const hex = (color: string) => rgb(Number.parseInt(color.slice(1), 16));

/** How much colder the ground is than sea level, in °C. */
const colderAt = (sample: Sample) => max(sample.elevation, 0).mul(LAND_METRES * LAPSE_RATE);

/**
 * Climate zones (Köppen and Geiger): the rules of `koppenAt` in the
 * climate, worked for every pixel from the year's figures
 * (`setClimateYear`), with the ground's own height taken off the
 * temperatures. So a range carries its own tundra and ice above the
 * forest. The sea is drawn as terrain.
 */
export function koppenColor(world: World, sample: Sample): Keyed {
  const uv = climateUv(sample.direction);
  const zone = zoneFrom(
    texture(world.yearHeat, uv),
    texture(world.yearRain, uv),
    texture(world.yearSeasons, uv),
    colderAt(sample),
  ).toVar();
  const color = rgb(0x4a4a4a).toVar();
  KOPPEN.forEach((entry, index) => {
    color.assign(select(zone.equal(index), hex(entry.color), color));
  });
  const known = world.uniforms.climateKnown.greaterThan(0.5);
  return {
    color: select(sample.land, select(known, color, rgb(0x4a4a4a)), terrainColor(sample)),
    category: select(sample.land.and(known), zone, int(-1)),
  };
}

/**
 * What the ground of a place looks like from above, snow apart: the
 * colour of its climate zone's ground and what grows there (`KOPPEN`).
 * The zone is told at each of the four squares of the climate's grid
 * round the place, for the height the place itself is at, and their
 * colours blended: so zones shade into each other over a square or
 * so, as vegetation does, but a mountain's zones stay as sharp as its
 * slopes. Call inside an `If`: it is a good deal of work.
 */
export function zoneGround(world: World, sample: Sample): Node {
  const size = vec2(CLIMATE_WIDTH, CLIMATE_HEIGHT);
  const at = climateUv(sample.direction).mul(size).sub(0.5);
  const corner = floor(at);
  const part = at.sub(corner);
  const colder = colderAt(sample);
  const blend = vec3(0).toVar();
  for (const [dx, dy] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]) {
    const uv = corner.add(vec2(dx + 0.5, dy + 0.5)).div(size);
    const zone = zoneFrom(
      texture(world.yearHeat, uv).level(float(0)),
      texture(world.yearRain, uv).level(float(0)),
      texture(world.yearSeasons, uv).level(float(0)),
      colder,
    ).toVar();
    const color = vec3(0).toVar();
    KOPPEN.forEach((entry, index) => {
      color.assign(select(zone.equal(index), hex(entry.ground), color));
    });
    const weight = (dx ? part.x : part.x.oneMinus()).mul(dy ? part.y : part.y.oneMinus());
    blend.addAssign(color.mul(weight));
  }
  return blend;
}
