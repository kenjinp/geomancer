# Climate

`@geomancer/sim/climate` works out the climate a planet's geography would
have, month by month. It is a steady seasonal state, not weather: the
plates move in millions of years and the climate settles in decades, so it
is solved for the planet as it stands and solved again when the planet has
changed.

Built so far: sunlight, temperature, pressure and winds, and moisture
(evaporation, humidity, rain, cloud). Still to come, in order: climate
zones, ocean currents, and rain driving erosion.

Every number here that is set from Earth is listed in
[`earthTuned.md`](earthTuned.md).

## What is worked out where

- **Smooth fields, on a coarse grid** (two degrees, on the CPU, in a
  worker): sunlight, the air's temperature at sea level, pressure,
  winds, and the water in the air with the rain it gives flat ground.
- **What follows the ground, at the full grid** (in the views, on the
  GPU): the temperature at the ground is the sea-level temperature less
  6.5 °C per km of height, so every range is as cold as it is high and
  carries its own snow line; and the rain that mountains wring from
  the wind, with the dry lee behind them (`views/rain.ts`).

## From the moving crust to the climate grid

`await sim.climateSurface(renderer)` returns the geological time, planet
and step revision alongside the solver's 180 × 90 `surface`. The desktop
requests it on demand when looking at climate and refreshes it after
2 Myr of motion. Climate runs in a CPU worker and does not gate plate
motion. A reset invalidates the desktop request. A headless caller can
identify an older result by its revision.

On first use the simulation computes four hex addresses per square
using the same double-precision lookup as `surfaceOf(snapshot)`. Rows
run south from the north pole, columns east from −180° longitude.
Samples are centred in each one-degree quadrant. The addresses stay
fixed even as plates move, so the engine retains this 259,200-byte
`u32` table across resets. This avoids resolving hex edges in shader
precision. Engines that never request climate skip these allocations.

An uncached Work task submits one GPU dispatch and the output copy in
queue order. Each thread reads four addresses and samples the settled
rest, crust, tag and fault buffers. Only positive elevations count as
land. The output stores two contiguous `f32` planes, first the fraction
of samples on land and then their mean height in metres (zero for open
ocean). Concurrent requests for the same revision share the pending
read. The two arrays share one 129,600-byte buffer. At level 9 a full
geological snapshot after motion would read 67,240,000 bytes.

From `packages/sim`, run
`node scripts/headless.mjs --surface --desktop --profile` to check seed
42 at levels 5, 7, 8 and 9. The check compares the first request with
the CPU reference at step zero, then times 16 warm extractions after
13 steps with the queue drained. It measures mapped bytes and checks
reset during a pending read. Land fractions must agree exactly for these
fixtures. The CPU comparison allows 1 cm of height error for `f32`
arithmetic on kilometre-scale elevations. Other inputs very close to sea
level can change classification due to rounding. Repeated GPU results
on the same device and build must agree exactly.

## Sunlight (`orbit.ts`)

The day's mean sunlight at each latitude from the orbit: tilt,
eccentricity, the date of the nearest approach. Nothing fitted.

## Temperature (`energyBalance.ts`)

Each column gains the sunlight it does not reflect, loses heat to space
in proportion to its temperature, passes heat to its neighbours, and
stores heat according to what is under it: the sea's stirred top layer
stores some fifty times what land does. This is the model of North,
Mengel & Short (1983), stepped through the year (48 steps) until the
years repeat. Snow and sea ice reflect more, which feeds back.

Numbers set from the Earth, not derived:

| Number                                | Value                                  | From                                                                                        |
| ------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------- |
| Heat lost to space                    | 203.3 + 2.09 T W/m²                    | satellite fit (North, Cahalan & Coakley 1981); folds in Earth's greenhouse gases and clouds |
| Heat carried sideways                 | 0.649 W/m²/K                           | the same                                                                                    |
| Sunlight the air and clouds send back | 0.5 less 0.4 × the sun's height        | tuned here so that Earth's mean comes out at 15 °C; stands in for clouds                    |
| Land's heat store                     | 5.5 MJ/m²/K                            | the month's lag of midsummer heat inland                                                    |
| Sea's stirred layer                   | 70 m                                   | observed                                                                                    |
| Ground albedos                        | sea 0.07, land 0.17, snow and ice 0.55 | measured values, rounded                                                                    |

So this climate is Earth's air on another geography. A planet with a
different atmosphere needs the first three rows redone.

### The sea's stirred layer

The sea warms and cools as deep as it is stirred, and that changes
through the year (Kraus & Turner 1967). While the sea gains heat the
warmed top is light and hard to stir down, so only a thin layer is
stirred: as deep as the month's wind can mix that heat, 20 to 50 m in
a middle-latitude summer. What it leaves below keeps the warmth it
had. When the sea loses heat the top grows heavy, and the layer deepens
until it has taken all of that back in, down to its winter depth (120
m, set from Earth). So the sea warms far more in summer than a fixed
70 m would let it and gives the heat back all winter. This brought
July from 5 °C too cold to within 1 to 3 °C between 30° and 50° N.

## Pressure and winds (`winds.ts`)

Read off each month's temperatures; nothing is stepped through time.

- **Pressure from warmth.** Warm air near the ground is light, so
  pressure is low over what is warm and high over what is cold (Lindzen
  & Nigam 1987, with their 3 km depth). From one latitude to the next
  this holds only in the tropics, where it makes the trough the trade
  winds blow into; along a latitude it holds everywhere, and makes the
  highs over winter continents and lows over summer ones.
- **Westerlies from storms.** Storms grow where temperature falls away
  fastest and carry the air's turning into that belt. Where the belt is
  comes from the temperatures; how hard it blows is not a free number:
  over each hemisphere the ground can give the air no turning in all, so
  the westerlies blow as hard as hands back what the trades took, land
  dragging three times as hard as sea. Pressure stands high on the
  belt's warm side and low on its cold side to match.
- **Wind near the ground** is the balance of pressure, the planet's
  turning and drag: along the pressure lines, leaking towards the low.
- **Wind aloft** runs along the pressure lines there. Warm air is thick,
  so pressure aloft slopes from warm to cold: that slope is the jets.

- **Where winds meet.** Near the equator nothing turns the wind aside,
  so it runs straight down the pressure's slope and would meet along a
  line. Air piling up where it meets raises the pressure there and
  pushes back (Lindzen & Nigam's "back pressure"); the pressure the
  ground feels is solved for with that included, which spreads the
  meeting over a belt. The trades' easterly wind is also carried on to
  the equator, where nothing else would make one.

Set from the Earth or put in by hand: the width of that belt (10°), the trades' reach (the ground's
warmth sets pressure fully only within about 20° of the equator), how
far the storms draw their turning from (25°), how much the deep air
smooths the ground's temperatures (8°), how much more the ground's own
heat counts for pressure (half as much again, from the Sahara's summer
low), the drag (0.0012 over sea and
three times that over land, at 8 m/s through a 1 km layer), and a taper
of the wind aloft within 8° of the equator, where its balance fails.

The wind views draw moving lines (`views/flow.ts`): seeds fixed on the
planet each send a bright head down the wind again and again, worked
out afresh for every pixel, with nothing kept between frames.

## Moisture (`moisture.ts`)

The water held in each column of air is carried by the wind near the
ground, mixed sideways by storms, fed by evaporation and drained by
rain, an hour at a time until each month settles.

- **Evaporation** from the sea goes as the wind and as how far the air
  is from full (the measured exchange coefficient). From land it is the
  same, less as the soil dries.
- **Soil** holds up to 150 mm of water (Manabe's 1969 "bucket"): rain
  fills it, what it cannot hold runs off, and it gives water freely
  until it is three quarters empty. So a wet season carries into the
  dry one, month by month.
- **Rain** has two sources. Showers: rain grows steeply as the air
  fills, with no threshold (Bretherton, Peters & Back 2004, fitted to
  rain over tropical seas). Storms: along the storm tracks fronts wring
  water from air that is nowhere near full, faster where storms grow
  faster (the same measure that places the westerlies).
- **Dry ground heats the air, and that makes monsoons.** Where the
  soil has no water to evaporate, the sun's heat goes into the air over
  it instead. That lowers the pressure (by half as much again as the
  same warmth in the air at large, because it fills its layer evenly),
  the low draws sea air in, its rain wets the soil, and the soil's
  evaporation cools the ground again: a monsoon, and its own brake.
  The winds are worked out again about once a day of each month from
  the soil as it then is, and the year is gone round twice.
- **Cloud** is read off how full the air is.

Set from the Earth or put in by hand: the rain relation above; how fast
storms wring the air (its water replaced every six days under a storm
track); the soil's 150 mm; that water thins out upward over 2.5 km; how
full the air at the sea's face is against the column above (70% to
85%); sideways mixing of 1.5 million m² a second; gusts of 3 m/s; and
how much dry ground heats the air (set so that the Sahara's July comes
out 10 °C hotter than the balance of heat alone gives). The month's rain
is also smoothed over about 4°, which stands in for showers wandering.

### Mountains (`views/rain.ts`)

All of the above is for flat ground two degrees across. The rain view
adds the mountains cell by cell, on the GPU:

- **Windward.** Wind blowing up a slope lifts the air; once lifted to
  its cloud base (lower the damper the air) its water falls, in
  proportion to the water held and how fast it climbs. A third of what
  condenses is taken to fall on the slope (set from Earth).
- **Lee.** The wind's path is traced back about 500 km. Air that has
  come over ground higher than where it now is has left water there and
  is sinking: its rain is cut by how far it has come down.

This is a picture laid over the coarse answer, not part of it: what the
mountains take is not yet taken out of the air downwind in the coarse
model, so a range does not dry the country far behind it.

## Ocean currents (`ocean.ts`)

The winds near the ground drag on the sea, and three things follow.

- **Gyres.** Wind that twists the water sets whole basins turning.
  Because the planet's turning is felt more towards the poles, the slow
  return flow fills the basin and the fast one is squeezed against its
  western shore (Stommel 1948). This is solved for the year's mean wind
  on the grid, each land mass a wall the water must go round; where no
  land bars the way it goes round the planet.
- **Drift.** The top 50 m is pushed by each month's wind and turned
  aside by the planet's turning: to the right of the wind in the north,
  to the left in the south (Ekman 1905).
- **Upwelling.** Where the drift parts, along the equator and where it
  runs off a shore, water comes up from below.

What comes up is surface water that went under somewhere else: the sea
as it was at winter's end where the winds push water down, carried
along beneath the surface by the gyres (Stommel 1979).

**The sea's temperature.** With a still sea the sea is as warm as the
air over it. The currents carry the surface layer's warmth along, and
upwelling replaces it with the water from below; the difference this
makes is always giving itself up to the air, at the measured 20 W per
square metre for each degree. That is how a cold current cools the
coast beside it.

Only differences from east to west are made. How much heat goes from
the tropics to the poles, by air and sea together, is already set from
Earth's in the temperature model, so each ring of latitude's sea is
left on the whole as warm as it was. This is a choice, not physics: a
planet whose oceans carry a different share of the heat than Earth's
would be wrong here.

Set from Earth: the depths of the three layers (50 m of drift, 70 m
stirred through the year, 300 m of warm water in the gyres, 800 m of
gyre in all), and the drag on the gyres, which is the least that keeps
a western current one square wide.

## Climate zones (`koppen.ts`, `views/koppen.ts`)

Köppen and Geiger's zones, by the rules of Peel, Finlayson & McMahon
(2007): thirty kinds of climate told apart by the coldest and warmest
month, how many months are over 10 °C, the year's rain against what the
heat would take up, and which season is the dry one. The lines were
drawn where the world's vegetation changes, so a zone is also, near
enough, what grows there. None of the thresholds is set from this model.

The climate hands over eleven figures for the year on its coarse grid
(`Climate.year`); the view works the rules for every pixel, with the
ground's own height taken off the temperatures, so a range carries its
own tundra and ice above the forest. The rain is the flat-ground rain:
the rain mountains wring from the wind is not counted yet.

### Surface (`views/climate.ts`)

The planet as it would look from above in a given month. Each zone has
a ground colour, for its soil and what grows on it; the land takes its
zone's, blended across the four squares of the climate's grid round
each place so that zones shade into one another as vegetation does,
while a mountain's zones stay as sharp as its slopes. Snow lies on the
land and ice on the sea where the month is cold enough. The colours
are by eye from satellite pictures of Earth: they are the one part of
this that is a picture and not a sum. The ground's colour does not yet
change how much sunlight the land takes up.

## How it does on today's Earth

`desktop/src/lib/climate/earth.test.ts` runs it on the PALEOMAP map of
today. Earth's figures are from memory of the standard climatologies.

|                                       | Model       | Earth    |
| ------------------------------------- | ----------- | -------- |
| Mean                                  | 14.4 °C     | about 15 |
| Equator                               | 27.2        | 26.5     |
| 40° N / 40° S                         | 10.3 / 12.9 | 14 / 13  |
| 60° N / 60° S                         | -4.8 / -0.6 | -1 / 1   |
| 80° N                                 | -14.3       | -17      |
| North pole, January / July            | -31 / -3    | -32 / 0  |
| Eastern Siberia, January / July       | -25 / 11    | -39 / 19 |
| North American plains, January / July | -2 / 26     | -15 / 19 |
| Sahara, January / July                | 15 / 30     | 13 / 33  |
| North Pacific at 40°, winter / summer | 9 / 17      | 12 / 22  |
| 30° N, all round, January / July      | 11 / 26     | 14 / 27  |
| 40° N, all round, January / July      | 3 / 21      | 5 / 23   |
| 50° N, all round, January / July      | -6 / 14     | -7 / 17  |
| 60° N, all round, January / July      | -18 / 8     | -16 / 13 |

The pattern by latitude is right to a few degrees. The seasons are too
mild: the middle of a continent swings about half as far as it should.
Heat is passed sideways too freely between land and sea, and nothing
here makes a winter's still cold pool. Ground the sun heats warms the
air over it by what is not spent drying it: all of it where the soil is
dry, which brings desert summers most of the way, and a share that
grows as it gets colder where the soil is wet (Priestley & Taylor
1972). Ground that loses heat cools the air over it, wet or dry. Western Europe is
still several degrees too cold (see the currents, below). Arctic sea
ice melts back too far in summer.

The northern seas are the worst of it. North of 50° the sea is 3 to 6
°C too cold all year and frozen in winter at 60° N, where most of
Earth's is open water, so every land beside it (north-west Europe,
Alaska, Scandinavia) has summers 8 to 12 °C too cool. Two things are
missing: the overturning that carries warm water into the north
Atlantic, and salt, whose layering is what keeps a thin warm layer on
top of cold seas in summer. The middle latitudes' winters are 2 to 3
°C too cold for want of the same warm water.

Winds and pressure, averaged round each latitude, against Earth's (from
memory, as above):

|                                       | Model                      | Earth                  |
| ------------------------------------- | -------------------------- | ---------------------- |
| Trades at 10°, January, north / south | -5.3 / -4.5 m/s            | about -6               |
| Wind on the equator                   | -2.3 m/s                   | about -4               |
| Westerlies at 50° N, January / July   | 8 / 5 m/s                  | about 5 / 3            |
| Westerlies at 50° S, January / July   | 12 / 11 m/s                | about 9                |
| Pressure at 30°                       | 1021 to 1023 hPa           | 1018 to 1020           |
| Pressure at the equator               | 1016                       | 1011                   |
| Pressure at 60° N / 60° S, January    | 996 / 981                  | about 1008 / 985       |
| Jet at 250 hPa, winter                | about 40 m/s at 45° to 60° | about 40 at 30° to 35° |

The belts are all there and the right way round, but everything sits
about 10° too near the poles (the temperature model is too cold at 60°,
which is where its steepest fall is), the westerlies blow about half
as hard again as they should, and the lows on their cold side are too
deep. Pressure near the poles is not to be trusted at all.

The sea, against Earth's (from memory, as above):

|                                         | Model        | Earth      |
| --------------------------------------- | ------------ | ---------- |
| North Atlantic gyre                     | 15 Sv        | about 30   |
| Round Antarctica, through Drake Passage | about 190 Sv | about 140  |
| Current along the equator, Pacific      | -5 cm/s      | -20 to -50 |
| Upwelling on the equator                | 0.2 m/day    | about 1    |
| Sea off Peru / mid Pacific, 14° S       | 22 / 27 °C   | 19 / 27    |
| Sea off California / mid Pacific, 34° N | 15.6 / 16.2  | 15 / 18    |
| Sea off Namibia, 22° S                  | 22           | 17         |
| Equator, east Pacific / west Pacific    | 28.6 / 28.7  | 24 / 29    |
| Norwegian Sea, 66° N                    | -6           | 7          |

(1 Sv is a million cubic metres a second.) The gyres turn the right way
and their fast side is in the west; cold water comes up where it
should. But the sea's temperature answers at about a third of Earth's
strength, and two things are missing outright:

- **No cold tongue.** The east Pacific's equator is cold because the
  trades pile warm water up in the west and the cold water lies shallow
  in the east. Here the water below is the same depth everywhere.
- **No overturning.** The north-east Atlantic is warm because water
  sinks there to the bottom of the ocean and draws the Gulf Stream's
  water north to replace it. Only wind-driven currents are here, so the
  Norwegian Sea freezes and western Europe stays too cold.

Climate zones, at 36 well-known places: 7 are in the right zone. The
broad picture is right: rainforest in the Amazon, the Congo and
Indonesia with savanna round it, dry belts through the Sahara, Arabia,
central Asia and Australia, boreal forest across Siberia and Canada,
tundra beyond, ice on Greenland, Antarctica and the high ranges. What
is wrong follows from the faults above and below:

| Share of land  | Model | Earth |
| -------------- | ----- | ----- |
| A, tropical    | 17 %  | 19 %  |
| B, dry         | 22 %  | 30 %  |
| C, temperate   | 17 %  | 14 %  |
| D, continental | 21 %  | 25 %  |
| E, polar       | 24 %  | 12 %  |

- **Tundra reaches too far south** wherever land lies beside the
  northern seas, which are too cold (see above): London's warmest month
  is 10 °C, not 18. Away from them the warmest month is now right to a
  degree or two (Chicago 24, Beijing 27, Novosibirsk 20). This is the
  worst fault.
- **The Sahel is savanna, not steppe**: it gets about 940 mm, not 500.
- **Deserts come out as steppe**: the Sahara gets 300 mm, not 30.
- **India and northern Australia are steppe**, not monsoon forest and
  savanna: the monsoons are at half strength.
- **The west coast of South America is wet.**

Making heat pass less freely towards the poles, as North, Mengel &
Short's fuller model does, deepens the continents' seasons and gets more
places right, but it steepens the fall of temperature in the middle
latitudes, and with it the westerlies and the current round Antarctica
beyond what the tests here allow. It was tried and taken out.

Rain, against Earth's (from memory, as above):

|                                  | Model       | Earth          |
| -------------------------------- | ----------- | -------------- |
| Whole planet, rain = evaporation | 2.4 mm/day  | 2.7            |
| Round the equator                | 10.3 mm/day | about 5.5      |
| Round 14° N / 14° S              | 1.1 / 1.5   | about 4 / 3    |
| Round 30° N / 30° S              | 1.3 / 1.6   | about 2 / 2    |
| Round 46° N / 46° S              | 1.6 / 3.1   | about 2.5 / 3  |
| Amazon basin, a year             | 2,200 mm    | 2,300          |
| Congo basin                      | 1,100       | 1,700          |
| Sahel                            | 760         | 500            |
| Sahara                           | 290         | under 50       |
| India (centre)                   | 430         | 1,100          |
| Thailand                         | 780         | 1,500          |
| Northern Australia               | 640         | 1,500          |
| Pacific North-West coast         | 1,300       | 1,000 to 2,500 |
| London                           | 640         | 600            |
| North American plains            | 330         | 500            |
| Beijing                          | 350         | 570            |
| Gobi                             | 130         | 100 to 200     |

What is right: the wet equatorial forests with their two rainy
seasons, the dry belts under the subtropical highs, wet west coasts
under the westerlies, drier continental interiors with their rain in
summer, and monsoons in the right months (India and Thailand in
August, northern Australia in January, the Sahel in July and August).
As much rains as evaporates.

What is wrong:

- **The monsoons bring about half their rain.** The low over the hot
  land is a few hPa deep where Earth's is ten, and the wind over the
  Arabian Sea still blows from the north-east in July. A real
  monsoon's low is deepened by the heat its own rain releases; that
  was tried (rain drawing air in under it, after Neelin & Held) and
  made the scores a little worse, so it is not in.
- **The Sahara is far too wet**: its heat low draws damp air in, and
  nothing here is the sinking air that keeps the real one dry.
- **Over the sea the tropical rain is squeezed onto the equator**,
  twice as heavy as it should be there and too light at 10° to 20°.
  The sea is warmest on the equator here; on Earth currents put the
  warmest water north of it.
- The interiors of the northern continents get about two thirds of
  their rain.

A planet can also settle frozen from pole to pole, and stays so. The
model starts warm, so it finds the thawed state where there is one.
