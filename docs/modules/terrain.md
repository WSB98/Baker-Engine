# terrain: heightfield land from a map of classes

`baker-engine/terrain` · pure · `src/terrain/` · tests: `test/terrain.test.ts`

Seeded heightfield land fitted to a map of terrain classes, built like an editor's landscape tools: the
game says which class covers each point and gives a recipe per class; `generateTerrain` builds one
continuous height grid in which every class keeps its own character and the classes blend without
seams. Then stamps shape particular places, erosion settles the slopes, and the coast is held where
the map draws it. Pure and deterministic: no clock, no ambient randomness, its own noise; the same
spec gives the same heights in a browser, a worker or Node.

Built for Ensonya RTS (its 80 by 60 hex map of a painted continent) and moved here unchanged on
2026-12-13, when the owner asked for the land's systems to grow in the engine: Ensonya's canon land
was hashed before and after the move and is the same sample for sample. Ensonya remains its one user.

## The spec

```ts
const land = generateTerrain({
  width: 140, depth: 92, spacing: 0.3, seed: 7,
  recipes: [WATER, PLAINS, HILLS, MOUNTAINS],          // one per class
  classAt: (x, z) => classOfHexAt(x, z),               // the game's map
  edgeWarp: { amplitude: 0.55, wavelength: 5 },        // coasts off the grid
  blend: 1.6,                                          // how far a class blends into the next
  sea: { level: -0.15, classes: [0], beach: 0.06, shallow: 0.2 },
  stamps: [{ kind: 'flatten', x: 3, z: -2, radius: 2.4, falloff: 1.5, to: { mode: 'mean' } }],
  erosion: { passes: 10, talus: 1.6, rate: 0.25 },
  rain: RAIN,                                          // hydraulic erosion, optional
})
heightAt(land, x, z)                                   // bilinear height at a world point
slopeAt(land, x, z)                                    // rise over run
```

- **Recipe:** a `base` height, noise `layers` (`fbm`, `ridged`, `billow`, each with an amplitude,
  wavelength, octaves and optional domain warp), an optional `rise` (height gained per unit into the
  class's own area, so a range climbs to a massif in its middle), `terrace` (benches and cliffs, as
  layered rock weathers), `talus` (the steepest slope its ground holds before slumping) and `rain`
  (its share of the rain).
- **Stamps,** in world units, applied after the noise: `flatten` (to an absolute height, the local
  mean, or a `shelf` partway up a slope), `crater`, `plateau`, and `carve` (a channel along a path,
  its bed below sea level: the one stamp that makes water inland).
- **Digging stamps** (added 2026-12-13): `pit` (a hole whose floor lies `depth` below the land's
  mean, its outline ragged by `rough`, no rim), `scar` (a gouge along a path, below the land's own
  surface rather than below the sea) and `rim` (spoil heaped along a path; `closed` rings a pit). A
  pit or scar may set `hard`, the slope its walls hold through thermal erosion, so they stand as
  cliffs; and either may sink below the sea and stay dry.
- **Order:** classes (bent by `edgeWarp`), blended weights, relief and rise, terraces, rain (on the
  raw relief, so stamps keep their exact shapes), stamps, thermal erosion (talus blended per class,
  raised to a stamp's `hard` on its walls), then the coast rule.
- **Ramps** (added 2026-12-17): `ramp`, a way cut and built along a path at an even grade, level
  across, `width` across its floor and easing into the land over `bank`. It climbs from the land's
  height at its first point to the land's at its last, as the stamps before it left them (`ends`
  sets them), by distance along the path, so a road wound round a plateau or up switchbacks climbs
  evenly. The nearer leg holds a sample where two pass close. Ensonya's first user: the climbs to
  its plateaus and hill places.
- **Road beds** (added 2026-12-17): `grade`, a road's bed cut and filled along a path, level across
  `width` and easing into the land over `bank`. Unlike a ramp it keeps the land's own profile along
  the path wherever that is no steeper than `most` (rise over run); where it is steeper, earth moves
  from the higher point to the lower, half each, as thermal erosion does, until no step is too
  steep. So a spur is cut and the neck beside it filled with what came out, and on a test road over a
  spur 1 high and a neck 0.6 deep the earth moved nets out to under a tenth of what moved. Its ends
  stay at the land's height; where they are further apart in height than `most` allows, it runs at
  an even grade between them. Ensonya's first user: the neck on the road from the Temple of the
  Dawn to the Mire.
- **Rain in squares:** `Rain.tile` (samples a side) lets the rain fall square by square, each
  square's droplets started from its own samples and run on their own copy of the land before the
  rain, their cuts and fans then added together. An edit to the land then changes the rain's work
  only near it: on Ensonya at 16 a one-hex coast edit changed 2,754 of 172,710 samples, none past
  12.4 units, where the one order over the whole land changes 71,025 across all of it. Squares do
  not see each other's gullies, so they cut a little more (7% more in all on Ensonya, 23% more
  samples cut over 0.3). Left out, the rain is exactly as before the option.
- **The coast rule:** water classes are held below the sea and land above it, carved channels stay
  water; samples a pit or scar dug below the sea are flooded only if the open sea reaches them
  through other such samples (a flood fill from every water sample), and otherwise stay dry
  hollows at the depth they were dug to.
- **Wetlands** (`sea.wetlands`, 2026-12-18, for Ensonya's central marsh): classes neither held under
  the water nor lifted out of it. A sample of one keeps its own height within its `deepest` under the
  water line and `highest` over it, so its hollows are shallow pools and its swells hummocks breaking
  the surface; its pools count as water for flooding a dig beside them. Land beside a wetland is
  lifted to the beach height only as far as it is not wetland itself (`beach` times one less its
  wetland weight), so a marsh meets its shore with no step. Without the coast rule's lift a marsh
  could not exist: every land sample stood at least `beach` over the water and every water sample
  `shallow` under it. Left out or empty, the land is built exactly as before:
  `test/terrain.test.ts` pins four lands' hashes taken before the field existed, plain, rained, dug
  and ramped, and Ensonya's canon land hash was unchanged until it named a marsh.
  - **Causeways.** Where a `ramp` stamp's way runs over a wetland, the band's top rises to the way
    there (the highest way, where two cross): a level bank built across a marsh stands at its own
    height, whether the ramp built the wetland up or cut its hummocks down, and its banks rise no
    higher than its top. A way under the band's floor is held to the floor as any sample. Ensonya's
    two causeways across its central marsh are ramps 0.05 over the water.
- **Output:** `Terrain` holds the height grid, its origin and spacing, each class's blend weight per
  sample (colouring and scatter read these) and the sea level; `hollows`, the dry samples below the
  sea (null when none: whatever draws water must leave these dry); and `wear`, what rain and
  slumping `cut` and `laid` per sample, world units (null without rain or erosion): shading reads it
  to show old ground, gullies and fans. A land without digging stamps is built exactly as before
  they existed (Ensonya's canon land, hashed, is unchanged).

## Helpers

`noise.ts`: `hash`, `hash01`, `gradient`, `fbm`, `ridged`, `billow`, all seeded and pure. `field.ts`:
`blur`, `distanceInside` (distance to the nearest sample outside a mask), `bilinear`, `smoothstep`.
These are the terrain's own, kept apart from `math` so the land's numbers never change when `math`
does.
