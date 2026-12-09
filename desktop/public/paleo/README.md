# Maps of the real Earth

What the app lays a planet out from when it is not started from a seed.

## Paleo-elevation: `pangaea-200ma.i16`, `earth-0ma.i16`

Elevation in metres for every whole degree of the globe, 200 million years
ago and today, from:

> Scotese, C. R. & Wright, N. (2018). PALEOMAP Paleodigital Elevation Models
> (PaleoDEMS) for the Phanerozoic. https://zenodo.org/records/5460860

Licensed CC BY 4.0. Made from the published csv files by
`packages/sim/scripts/import-paleodem.mjs`, which says how they are laid out.

## Relief today: `earth-etopo2.i16`

Elevation in metres every fifth of a degree (1800 x 901), averaged from:

> National Geophysical Data Center (2006). 2-minute Gridded Global Relief
> Data (ETOPO2) v2. NOAA. https://doi.org/10.7289/V5J1012Q

A work of the US government, in the public domain. Made by
`packages/sim/scripts/import-etopo2.mjs`.

## Plates today: `earth-plates.u8`

Which plate holds each point, every half a degree (720 x 361), from:

> Bird, P. (2003). An updated digital model of plate boundaries.
> Geochemistry Geophysics Geosystems, 4(3), 1027.
> https://doi.org/10.1029/2001GC000252

as converted to GeoJSON by Hugo Ahlenius, Nordpil
(https://github.com/fraxen/tectonicplates), under the Open Data Commons
Attribution License 1.0. Made by `packages/sim/scripts/import-plates.mjs`:
the 20 plates larger than 0.3% of the surface are kept, largest first, and
the smaller ones are counted with the plate they border most.
