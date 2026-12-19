# world: living backdrops, land, and in-world ad screens

**Three.js and the DOM** (imports `art`, `nav`, `physics`, `render`, `runtime`, `math`, `kernel`). Added 2026-10-19. Seen on `dev/park.html`; tested in `test/world.test.ts`. Background: `docs/research/world-systems.md` here and Churn's `docs/research/in-world-ads.md`.

| File | What |
|---|---|
| `backdrop.ts` | `BackdropClock`: the backdrop's own time, advancing only while `living`, so a still world doesn't lurch when something else wakes the stage; `settle(seconds)` lets it run on that long once still (`settling`), so what was in motion finishes. `Liveliness` is `still` (zero idle frames once settled) or `living` (the stage's ambient rate) |
| `crowd.ts` | `Crowd`: one instanced species; `member()`; `sync()` writes a matrix and a pose per member per frame |
| `spawner.ts` | `Spawner`: a fixed pool on a seeded schedule, pre-warmed so a world opens populated, capped after long gaps. `pedestrians()`: gate to gate by A*, each walker offset from the path's center line. `walk()`, which also grows a walker in over the first 2 m of its route and shrinks it out over the last (its `size`), so nobody pops in at a gate; the `chance`/`between`/`pick` roll helpers |
| `hopper.ts` | `Hopper`: a rabbit's life (sit and look about for under two seconds, then a run of 1 to 5 chained hops somewhere allowed, blinking as it goes), each run closed-form from its start. With `seen`, a rabbit in sight stays in sight, and one out of sight hops back into view or heads for `home`. It turns to a new heading during the crouch, the short way, and idle life fades into a run (0.08 s) and back out of the landing (0.25 s), so a look about or an ear flick never snaps. `sit(on)` holds it seated (a run under way finishes); `restsIn(now)` says how long until it's still |
| `ads.ts` | `AdAtlas` (one canvas of 2:1 cells, one texture; the park uses 4 x 5; `refresh()` repaints the cells whose creative's `revision` moved), `AdSource` and `fillFrom` (a chain of sources), `Viewability` and the `IAB` thresholds (`onSample` gets every surface's measure at every sample, for an ad network's SDK that counts from what the game reports), `ScreenRect` (what a HUD covers, as canvas fractions) |
| `house.ts` | Creatives painted in code: `HOUSE` (Spellbox, Baker Games, Churn; labelled "Ad") and `BRANDS` (invented park brands; unlabelled set dressing). `houseAds(links, exclude)` leaves out the game it's shown in |
| `heightmesh.ts` | `createHeightMesh`: land as tiles in a quadtree whose vertices slide between detail levels (CDLOD), skirted, cut where the sea is deep and kept wherever any sample is dry; `HEIGHT_MORPH`, the vertex stage's slide for the game's own material; `LandField`. Below, "Height mesh" |
| `capes.ts` | `Capes`: the capes a game simulates as cloth (below, "Capes") |
| `wake-field.ts` | `WakeField`: hulls' wakes drawn into a texture over the water near the camera, for the water's shader to sample (below, "Wake field") |
| `screens.ts` | `Billboards` (every flat screen in one instanced draw, each also `Measured`; a board has a yaw and an optional back-lean, `tilt`; a face stands proud of its frame by 2% of its height, up to 30 cm, and the frame material it's given is pushed back in depth with `polygonOffset`, so distant boards never flicker; `frameBack(board)` is where the frame's back stands, for legs and posts), a two-sided screen reads the right way round from behind, `aim(at, eye)` (the yaw and tilt that face a board head-on to an eye), `brandedBoxes`, `screenMaterial` (self-lit, fogged, an optional banner ripple), `withRects` |

## Capes

`Capes` (`capes.ts`, 2026-12-15, for Ensonya RTS's street level): the glue between a cast's capes (`art/cape.ts`) and the lattices that simulate the nearest of them (`physics/cloth.ts`).

```ts
const capes = new Capes(48)
const cast = new Cast(look, { ..., vertex: CAPE_VERTEX, uniforms: { uCapeWind, ...capes.uniforms } })
capes.add(actor, build, { rings, arc }, stageTime, wind)   // as a figure comes near
cast.remove(actor); capes.remove(actor, fade)              // as it goes (0 as it leaves the level)
capes.advance(stageTime, wind)                             // once a frame, after placing figures
```

- **`add`** takes a slot (false if none is free: the cape keeps the closed form) and seeds the lattice where the closed form has the cape now, less the gait's sway, so it does not jump: under 2 cm at the hem walking, 5 cm at a run across a full wind. It writes the slot to `actor.cloth[0]`; `remove` writes -1 and holds the slot still and unused for `hold` seconds (1 by default): a cast's copy of a figure fading out keeps the slot it had (`Cast.remove`), so a figure leaving the cast is removed from it first, with a `hold` as long as the cast's fade, and one changing level, which fades on its own actor, with 0.
- **`advance`** reads how each figure moved since the last frame (its velocity and turn in its own frame, divided by its scale into the reference body's metres; a move past 15 metres or 20 radians a second is a placing, not a move), then steps every lattice on `CAPE_STEP` (1/30 s) up to the clock, at most 4 a frame, as a `FixedStep` loop does: a faster screen steps them no faster, and a slower one (7 frames a second, a stall) runs the 4 and lets the rest of the time go, so the capes still move and settle. A held clock steps nothing; a clock gone back starts afresh. A wind change on an idle stage moves nothing by itself: render on demand, the game requests a frame when it changes the wind (`restless` keeps a stage drawing only while a cape moves). The wind is `uCapeWind`'s, `CAPE_AIR` (4.2) metres a second a unit of the closed form's push (`capePush`, with its gusts), scaled and shifted by the wearer's own stiffness and gust lag (`capeSeeds`): a lattice in it hangs about as far downwind as the closed form. The gusts are read in metres: `new Capes(n, { metre })` takes the world units a metre and gives the cast `uWindMetre` with `uCapeLattice` in `uniforms`. Each frame draws a cape between its last two steps by how far the clock is past the last ("Fix Your Timestep!"), a step behind, so a screen faster than 30 frames a second never repeats a pose and then jumps (written to the texture each frame a cape moves; a still one is written once).
- **`restless`**: whether any lattice is awake, for a game that draws on demand.

## Wake field

`WakeField` (`wake-field.ts`, 2026-12-17, for Ensonya RTS's ships; tested through Ensonya's `test/water-near.test.ts`): the glue between `physics/wake.ts`'s strips and a water shader.

```ts
const field = new WakeField(renderer, { size: 1024, rows: 8, most: 18, style, head, shade, uniforms })
water.uniforms.uWakeField = { value: field.texture }
water.uniforms.uWakeRect = { value: field.rect }      // corner x, z, then the side twice; side 0 when nothing is drawn
field.draw(renderer, rows, stageTime, centre, side)   // once a frame, before the stage renders
```

- **Why a texture.** Walking every trail's segments for every water pixel cost 0.2 to 0.6 ms of GPU at 2252 by 1689 on the owner's desktop, most of it the walk itself. Drawn once as strips into a `size` square half-float target, added together (blending one plus one, so crossing wakes sum), the water reads it in one texture sample a pixel: the pass measured 0.034 ms and the water no more than noise.
- **The game's part.** `shade` is GLSL that writes the field's `vec4` from each vertex's strip kind, `vA` and `vB` (`WakeBuffers.a` and `b`) and `uTexel`; `head` and `uniforms` are its own. Ensonya writes the slope of the arms' ridges in `xy`, their foam in `z` and the churn in `w`, so the water bends its normals, reflections and foam with it.
- **`draw`** centres the square on `centre`, `side` world units across, snapped to the field's texels so it does not shimmer as the camera moves; it sets `rect`, uploads only the vertices laid, keeps and restores the renderer's target and clear colour, and returns the rows laid. With nothing to lay it draws nothing and sets `rect`'s side to 0, which the shader reads as no wakes.
- **`ok`** is false where the browser can't draw into a float texture (no `EXT_color_buffer_float` or `_half_float`): `draw` then always draws nothing, and the game shows no wakes.

## The ad model

1. **Sources are a chain.** A surface asks each `AdSource` in order and shows the first creative: an ad network or direct-sold sponsors, then house ads, then park brands. A thrown error or a null is the same as "nothing here", so a blocked request and an unfilled one take the same path. A creative that changes after it's painted (a network's canvas that loads, then rotates) gives a `revision`; the game calls `AdAtlas.refresh()` when it might have moved, and wakes the stage if it returns true. Churn's Anzu source (`src/client/ads/anzu.ts` there) is the first user.
2. **No ad-blocker detection, on purpose.** The fallback already does what detection would: when nothing fills, the Spellbox house ad shows. Not detecting means nothing to fool, no false positives (Brave, DNS blockers, Firefox's strict mode), no nagging, and nothing to justify under ePrivacy Art. 5(3).
3. **Google ads never go on these surfaces.** AdSense, H5 Games, Ad Manager and AdMob creatives render in cross-origin iframes that WebGL can't sample, and their policies forbid altering or re-rendering them. Google placements belong around the canvas and at breaks (Churn's `docs/research/distribution-seo.md`).
4. **Portals ban cross-promotion.** For CrazyGames, Poki and GameDistribution builds, the chain is park brands only.
5. **Viewability is IAB/MRC Intrinsic In-Game 2.0**: at least 50% of the creative on screen, covering at least 1.5% of the screen, within 55 degrees of head-on, for one continuous second, sampled every 200 ms; backward-facing never counts. Measured on the CPU from the corners: no extra render pass. Time counts only between two viewable samples in a row. The UI is taken away: `Viewability` takes an `occluders()` callback, read at each sample, of `ScreenRect`s (a game's HUD panels), and clips each surface's on-screen polygon against them (overlapping occluders are taken away twice, so it errs low). Scenery is taken away too: a `blockers()` callback, read at each sample, of balls in world space (`Blocker`: a tree's crown, a stretch of trunk, a passer-by). A 5 by 3 grid of points over the part of the surface on screen, clear of the UI, is tested along each point's line to the eye, and the visible area is scaled by the share no ball stands in front of. Balls near the line from the eye to the surface's center are picked out first, so a few hundred cost little. **Not yet modelled:** other boards and buildings as blockers (towers are boxes, not balls), and idle-time exclusion. Both come before any number is reported to a buyer.

## Height mesh

`world/heightmesh.ts`, from Ensonya RTS's `world/heightmesh.ts` (2026-12-14), tested in
`test/heightmesh.test.ts`. A heightfield drawn as tiles in a quadtree, after Strugar's CDLOD (2010):

- **Tiles.** `tilesX` by `tilesZ` roots, each a grid of `cells` by `cells` quads (`cells` even: a
  slide targets every other vertex, and a child starts at its parent's middle). Inside `ranges[k]`
  of the camera (measured to the tile's box) a tile of level k + 1 splits into four of level k, the
  same grid over a quarter of the area. Tiles are built when first needed and kept. `budget` caps the
  tiles built in one `update`: a split it can't afford draws the coarser tile, at its own full
  detail, until a later update (`stats.pending`).
- **No pop.** Each vertex carries where the coarser grid has it (`aMorph`, `aMorphNormal`,
  `aMorphColor`: an odd vertex the mean of its two even neighbours) and slides there with its
  distance from the camera, from 62% to 97% of its level's range, and never before the finer range
  plus a tile's diagonal, so none is mid-slide when a tile splits. A fully slid tile lies on its
  parent's triangles, so a switch moves nothing on screen. Ranges too close for that are refused.
  Skirts (`skirt`, 0.6 by default) hang under every edge for any rounding left.
- **Water.** A triangle whose corners all lie 0.3 under `seaLevel` at both their own and their slid
  heights is not built; a quad with any dry sample (or dry hollow, `LandField.hollows`) is always
  built whole, so a game that cuts its water by the full-detail shoreline never shows a hole.
- **The game's part.** The field is `nav`'s `HeightField` with hollows (Baker terrain's `Terrain` is
  one); the game passes its own `heightAt` (vertices, and normals across a sample either way) and
  `colorAt` (the vertex colour), and makes each level's material: `material(level, morph)`, whose
  vertex stage runs `HEIGHT_MORPH` (a toon vertex hook; it leaves `placed`, the vertex before it
  slides, for the game's own code after it) and whose uniforms take `morph`'s `uMorph`. The mesh
  disposes those materials with its tiles.
- **`finest`**: the finest quads (x and z of the grid's corner, a quad's width and depth). Each
  quad's two triangles are cut on its (x0, z0) to (x1, z1) diagonal and part from the bilinear field
  between samples; water or walkers that must meet the ground as drawn follow them.

Ensonya draws its board, roads, layered stone, shore and snow through `material`; none of that is
here. Not here yet: geomorphing across the skirts of tiles two levels apart (the ranges keep
neighbours within a level), and building tiles in a worker.

## Materials and building kits

`materials.ts` and `kits.ts` (2026-12-17, from Ensonya RTS's cog, `kit/cog.ts`, which is now built from them): what a wooden ship (a boat, a barge, a cart's bed) is made of and the parts it is built from, drawn into an `art` `Solid`.

```ts
const p = { deck: paint(MATERIALS.deck), rope: paint(MATERIALS.rope), iron: paint(MATERIALS.iron) }
const hull = new Hull(lines)                       // HullLines: half length, sheer, keel, beam, profile, bulwark
hull.plank(out, stations(19), rows, strakes, transom)
hull.deck(out, ts, p.deck, { inside, rail })
hull.wale(out, ts, 4.5, wale, 0.0045, [-0.5, 0, 0.5])
hull.castle(out, -1, -0.64, 0.065, 0.95, walls, rail)
shrouds(out, masthead, feet, p.rope, { ratlines: [0.2, 0.4], chainPlate: p.iron })
cask(out, foot, wood, hoop); anchor(out, top, p.iron, stock); lantern(out, at, glass, { paint, length })
```

- **Materials.** A `BuildMaterial` is an Oklch colour and a `render` surface (planks, timber, none), `across` for timber lying level. `paint` makes it ready for a vertex: linear RGB and the surface code. `tinted` keeps the surface in another colour. `MATERIALS` holds a wooden ship's: tar, strakes, wale, topside, deck, spar, rope, iron, cask, crate, glass, low in chroma; a game wanting other colours keeps its own table.
- **Hull planking.** `Hull` lofts a hull from its lines: `at(t, k, s)` is a point at station `t` (-1 stern to 1 bow), profile row `k` (fractional between rows), side `s`. `plank` sheets the stations over the chosen rows, each strake its own colour, and closes the stern with a transom; `keel`, `deck` (with the bulwark's inside and rail cap), `wale` (with the deck beams' ends through the hull), `castle` (with a rail on posts) and `rudder` are built along it. `stations(n)` packs stations toward the ends, where a hull curves most.
- **Rigging.** `rope` is a three-sided rod; `shrouds` runs from a masthead to each foot, with ratline rungs between neighbouring shrouds at given shares of the way up and a chain plate outside each foot.
- **Deck fittings.** `cask` (two hoops), `crate`, `hatch`, `anchor` (catted: its shank down, its stock across, its arms up), `lantern` (its glass, on a post if given). A game marks glass that glows in its own way before painting it in.
- **Sizes.** World units; each default is the cog's, 0.78 units long (about 14 m). A bigger ship passes its own sizes.
- **Levels of detail** are the caller's: a far level calls fewer kits with fewer stations and rows.
- **Building kit** (2026-12-18, from Ensonya RTS's street level, `kit/street.ts`, its first user): the near pieces of a house, each into a `Solid`, placed on a wall by an `OnFace` (`onFace(f, x, y, z)`: a point on the face in its own across, up and out). Each piece is closed toward the eye and leaves its back out, which a wall hides.
  - `proud(out, f, x, y, w, h, d, p)`: a block standing out of a wall (a jamb, a lintel, a bracket), 10 triangles.
  - `casement(out, f, w, h, frame, { bar, depth, lights, sill })`: a window's frame, mullions and transom (at 0.62 of the height when there are two lights up), and its sill ledge, 60 triangles at the default `[2, 2]`.
  - `shutters(out, f, w, h, leaf, { open, gap, thick, ledge })`: a pair of leaves hung at the jambs and swung `open` radians, ledged on the outer side if `ledge` is given: 24 triangles, 72 with ledges.
  - `doorIron(out, f, w, h, iron, side)`: two strap hinges at a fifth and four fifths of the door's height, a boss and a ring, 60 triangles.
  - `pentRoof(out, f, w, reach, drop, cover, timber)`: a lean-to hood over a door or window on two brackets, 26 triangles.
  - `dormer(out, f, s, pitch, { walls, roof, glass, frame })`: a gabled dormer whose back runs into a roof of that `pitch`, 17 triangles, or 67 with its casement.
  - `roofCourses(out, slope, rgb, c)`: a `RoofSlope`'s tile or slate courses as stepped wedges, each course's butt lifted by `c.butt`. With `c.piece` the course is cut into pieces laid in a running bond, and `ragged` varies each piece's butt (0.8 to 1.25 of it) and drop (a tenth of a course). The butts are darker and the heads lighter, baked into the colour, since a course's pattern can't follow instanced geometry. A piece is 4 triangles, plus one at each end of a course.
  - `ridgeRoll(out, a, b, r, p, piece)`: a ridge of round tiles, each a five-sided roll capped at its ends, 20 triangles a tile.
  - `stackTop(out, top, w, d, yaw, stone, pot, pots)`: a chimney's two oversailing courses and its pots, 24 triangles plus 36 a pot.
  - The sizes are world units and the caller's; nothing here knows a culture. The street level of a game picks which pieces a building gets, and in what colours.
- **Tests.** `test/kits.test.ts`: materials paint to their codes; the hull runs keel to sheer and fractional rows interpolate; a planked cog's faces agree with their normals and look outward (but a sliver at the stem, where sections close to a line); the deck lies inside the bulwark; ratlines and chain plates count right; fittings face out. The building kit: `onFace` maps a face's axes; each piece's triangle count and outward winding; shutters stand out of the wall with their ledges further out; roof courses count strips and pieces, stay within a butt of the slope, and repeat by seed.
- **Not yet.** A cart's kits; the building kit has no gable, wall or roof plane of its own, which a game's buildings still make.

## Rowing

`rowing.ts` (2026-12-18, from Ensonya RTS's marsh skiffs, `kit/skiff.ts` and `life/skiffs.ts`, its first user): an oar's build and how oars move, pulled by hand or turned by a crank. Closed forms of a phase or an angle, nothing stepped. A boat's frame is x across (starboard +), y up from the waterline, z toward the bow; sizes are the caller's units. It sits apart from `kits.ts` for now and may move in beside the hull later.

```ts
oar(out, sizes, wood, blade)                      // handle at the origin, blade out along +z, broad across y
const s = strokeAt(phase)                          // { sweep, lift, pull }: STROKE, a sculler's easy stroke
const o = crankOar(rig, angle, 1)                  // { pin, tip, along }: the starboard oar, pinned to the crank, through its thole
crank(out, rig, wood, iron)                        // the turning part at angle 0, to be turned about x by `angle`
```

- **The oar.** `oar(out, s, wood, blade)`: a thinner handle, the loom tapering into a flat blade; `OarSizes` gives its length, the loom's radius and the handle's and blade's shares. A matrix turning +z along the oar and +y up stands the blade square to the water. 42 triangles at 5 sides.
- **The stroke.** `strokeAt(phase, s)`: one stroke a turn, 0 the catch. Through the drive (`drive`, 0.42 of the turn) the blade swings from `reach` toward the bow to `finish` toward the stern, dipped `dip` into the water; it lifts `lift` clear at the finish and comes forward over the recovery. `pull` is 1 through the drive, easing in and out over 0.06 of a turn straddling the catch and the finish, so nothing jumps at the turn's wrap.
- **The crank.** `CrankSizes`: a shaft across the boat at a height and station, an end crank `throw` long at x = +-`span`, each carrying an oar's inboard end, the oar passing through a swivelling sleeve on a thole at `thole` (mirrored to port), and the rower's grip `grip` from the shaft, a bar `bar` either side of the middle. `crankPin` and `crankGrip` give the pin and the grip at an angle (0 under the shaft, going forward over the top); `crankOar` the oar from its pin through its thole to its full length. The blade traces the pin's circle turned over and scaled by its length outboard of the thole over its length inboard: in the water and going aft while the pin is over the shaft, clear and coming forward under it. `crank` draws the shaft, its webs, pins and grip bar.
- **Tests.** `test/rowing.test.ts` (6): the stroke runs catch to finish and back with no jump, the turn's wrap included; dipped and pulling, the blade going aft, through the drive's middle, clear and coming forward through the recovery's; each crank oar on its pin, through its thole and at its full length, mirrored port and starboard; with a skiff's rig the blade digs in and goes only aft in the water, wet for 30 to 55 percent of the turn and only while the pin is over the shaft; the crank drawn where `crankPin` puts its pins once turned; the oar's extent.
- **The rower's hands.** A game puts them on the grips with the cast's posed arms (`Actor.posed` from `reachTo`, `art/limbs.ts`), each frame, on world points from `crankGrip` or an oar's handle. A seated rower pulls with the arms alone, so a stroke whose handles stay in their reach is shorter than `STROKE`: Ensonya's skiffs take 0.4 rad to the catch and 0.3 to the finish.

## Measured (2026-10-19, `dev/park.html`, mid quality)

33 draw calls and 93k triangles for the whole park, ink included (low quality drops ink: about half of both). In look-around from the board, the edge billboards (14 x 7 at 44 units) cover 2.2-2.5% of a 1280 x 760 screen; at the first size tried (10 x 5 at 47) they managed 1%, under the bar. Rooftop boards across the skyline cover about 0.4%: scenery, not inventory.
