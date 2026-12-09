import { EARTH_SEA_FLOOR_AGE, type Validation } from "@/lib/validation/maps";

import { Section } from "./Section";

const percent = (share: number) => `${(share * 100).toFixed(0)}%`;
const metres = (value: number) => `${Math.round(value).toLocaleString()} m`;
const myr = (value: number | undefined) => (value === undefined ? "–" : `${Math.round(value)} Myr`);
const sizes = (shares: number[]) =>
  shares
    .slice(0, 4)
    .map((share) => (share * 100).toFixed(0))
    .join(" · ");

/**
 * A planet that was started from a map of the old Earth and run on to
 * today, beside the real Earth of today: the same numbers measured the same
 * way on both (`describeGeography` in `@geomancer/sim`).
 */
export const ValidationView: React.FC<{ validation: Validation }> = ({ validation }) => {
  const { simulated, earth } = validation;
  const rows: [string, string, string][] = [
    ["Land", percent(simulated.landShare), percent(earth.landShare)],
    ["Continental crust", percent(simulated.continentShare), percent(earth.continentShare)],
    ["Landmasses", String(simulated.landmasses), String(earth.landmasses)],
    ["Largest, % of planet", sizes(simulated.largestLandmasses), sizes(earth.largestLandmasses)],
    ["Continents with shelves", String(simulated.continents), String(earth.continents)],
    ["Largest, % of planet", sizes(simulated.largestContinents), sizes(earth.largestContinents)],
    ["In fragments", percent(simulated.inFragments), percent(earth.inFragments)],
    ["Land height, median", metres(simulated.landHeight.median), metres(earth.landHeight.median)],
    ["Highest tenth above", metres(simulated.landHeight.p90), metres(earth.landHeight.p90)],
    ["Highest 1% above", metres(simulated.landHeight.p99), metres(earth.landHeight.p99)],
    ["Land above 3 km", percent(simulated.landAbove3km), percent(earth.landAbove3km)],
    ["Sea floor age, median", myr(simulated.seaFloorAge?.median), myr(EARTH_SEA_FLOOR_AGE.median)],
    ["Oldest tenth above", myr(simulated.seaFloorAge?.p90), myr(EARTH_SEA_FLOOR_AGE.p90)],
    ["Oldest 1% above", myr(simulated.seaFloorAge?.p99), myr(EARTH_SEA_FLOOR_AGE.p99)],
  ];
  return (
    <Section title="Against Earth today">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-foreground/60">
            <th className="text-left font-normal">After {Math.round(validation.time)} Myr</th>
            <th className="text-right font-normal">Simulated</th>
            <th className="text-right font-normal">Earth</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, mine, theirs], row) => (
            // oxlint-disable-next-line react/no-array-index-key
            <tr key={row}>
              <td className="text-foreground/60">{label}</td>
              <td className="text-right tabular-nums">{mine}</td>
              <td className="text-right tabular-nums">{theirs}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-foreground/60">
        Land lies where Earth&apos;s does over {percent(validation.overlap)} of the land on either;
        two unrelated planets would score {percent(validation.chance)}.
      </p>
    </Section>
  );
};
