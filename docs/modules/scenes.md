# scenes: ready-made worlds around a game's play area

**Three.js** (imports `world`, `art`, `nav`, `render`, `runtime`, `math`, `kernel`). Added 2026-10-19. The biggest layer: games load it with a dynamic `import()` (Churn's lazy chunks are 23.5 kB gzipped: `scenes` 8.4, `world` 15.1). Seen on `dev/park.html` and behind Churn's board.

## `CentralPark`

A stylized Central Park around whatever sits at the origin. One unit is about a meter and a board square, so a 6 x 6 board reads as a giant lawn chess set.

- **Layout:** a ring path at radius 11 around the play area (clear to `clearing`, default 6.5), an outer loop at 40, four spokes, six gates at 64; a pond at (17, -17); trees scattered off the paths and thickening into woods past 52; lamps and benches on the ring; Manhattan towers at 104-132 in the haze.
- **Life:** passers-by (`pedestrians`, gate to gate), three dog walkers with leashes, a game of frisbee (a 2.6 s loop of `flight` arcs, arms raised to throw and catch), two friends at a picnic, six ducks, a plane towing a rippling banner on a lap at 30 high, and Bun hopping on the lawn round the play area, in sight.
- **Screens:** the near pair, a two-sided kiosk beside the seat, two 14 x 7 boards at the park's edge, six rooftop boards, the banner, Bun Box meal boxes on the picnic blanket, a Quackers cart, and shirt prints (35% of walkers). Cells 0-10 and 16-17 come from the ad sources; 11-15 are park brands.
- **The seat** (`seat`, the player's eye in park coordinates; default a person standing 6.2 m back on +z): the park is laid out for one viewer.
  - Every board is aimed at the eye, yaw and tilt (`aim`).
  - No tree stands within 3.2 m of the line from the eye to a board.
  - The near pair, 4.4 x 2.2 boards on the lawn, stand 13 m ahead of the seat and 6.6 m either side, just beyond a 6 x 6 board's far corners. They're like a pitch's perimeter boards: from a raised seat they sit in the band between the far edge and the top of the screen, beside a HUD's center column and above its side panels.
  - The edge boards stand at 44 m, 68 and 112 degrees round, either side of the view's center column, where a HUD's timer usually sits.
  - Bun keeps clear of the near pair.
- **Measured from Churn's seat** (1400 x 820, its HUD taken away, 2026-10-19):
  - Each near board covers 2.2-2.4% of the screen, fully visible, 3-4 degrees off head-on. Both count without the player turning, in planning and in a skirmish.
  - Tilting up 20 degrees brings the edge boards to 2.0% each.
  - From a standing eye (the default seat, `dev/park.html?look`), the near pair stands in front of the edge boards: the layout is tuned for a raised seat.

```ts
const { CentralPark } = await import('baker-engine/scenes')
const park = new CentralPark({ quality: 'mid', sky: '#e3eefa', seed: 1, onViewable: (v) => log(v) })
park.object.position.y = -0.13           // the ground just under the board
scene.add(park.object)
await park.fill()                        // paint the atlas from the ad chain
stage.onFrame((now) => park.update(now, stage.activeCamera, aspect))
park.setLiveliness('still')              // zero idle frames; 'living' needs the stage's ambient frames on
```

`scale` draws the park in a game's units, not meters (Churn's squares are 7 cm, so 14.3), fog included. Every other option stays in meters, and nothing costs more to draw. Toon hooks that pattern by place (grass, the pond, tower windows) read `local(vWorld)` through the look's `uLocal`, which the park keeps up to date, so they hold however it's moved, turned or scaled.

**Bun** is a big storybook rabbit, 45 cm sitting. It hops round the play area (round its `table`, if it has one, a hand clear of it; else outside the clearing), off the paths, clear of the near boards' feet and the great tree's trunk. It starts on the lawn ahead of the seat and keeps where it can be seen: the park hands the Hopper a `seen` test against the camera it was last drawn with (feet and ears on screen, clear of the HUD's occluders, not in front of the near pair or the kiosk, not behind the table). In sight, every burst stays in sight; lost from view (a camera turned away), it hops back into view if one burst gets there, else heads for home. Measured from Churn's seat: on screen 100% of 87 s.

`site` puts the play area somewhere other than the park's center: its position (meters) and the way its seat looks. The park is laid out round its own center, then moved and turned so the site sits at `object`'s origin with the seat looking down -z. Everything seat-relative follows the site: `seat`, `tree`, the clearing, the near pair, the edge boards, the kiosk, Bun's lawn. Churn's table stands at (-5.3, 5.3), looking across the lawn to the pond.

`tree` stands a great tree beside the play area (`greatTreeGeometry` in `props.ts`: a leaning trunk on a flare of roots, a bough, a canopy of leaf blobs over the play area from `under` meters up; two rig parts).
- **Seen from a seat.** A seated eye is below the canopy and looks down at the board, so the canopy is out of view unless you look up. `bough` brings one low limb down to hang its leaves where the seat can see them (Churn: the top-left corner, clear of the near sign). The canopy's leaf shade (`dappleMaterial`) lies on the lawn round the play area, and `dapple(geometry)` lays it on whatever the game stands there (Churn: its table top). It's patterned in park meters through `local()`, so the two line up, and it slides as the canopy sways.
- **Seen from above.** A camera above the canopy's underside (a top-down or iso view) cuts the canopy away (its rig part collapses in the vertex shader, outline and all), so the play area always shows; the shade goes faint then, so the squares stay easy to read.
- **Shaken.** `shakeTree(at)` shakes it on the stage clock: a damped sway of the canopy that the upper trunk and the low limb follow (the rig's two-bone blend), and 24 leaves knocked loose. They fall a meter fast, to about a seated eye's height, then flutter down at 0.3 m/s, so they spend a second or two in a seat's view. They come to rest on `table` (a top centered on the play area) or the lawn, lie there 1.2 s, and shrink away. It returns when the last leaf is gone, so a render-on-demand loop knows how long to draw. It's closed form from the shake's start, so a still park shakes too.

The near pair is placed by angle from the seat: 27 degrees either side, 17 below eye level, 15 wide. 17 degrees keeps their tops under the top of a view looking down at a board. They read the same from a raised stand or a stool, and they always stand outside the clearing: from a standing eye the angle alone would put them on the play area, so they step out along their line until they're clear, keeping the angle (lower, not higher).

`sources` replaces the ad chain (default: house ads, then park brands; a game passes `houseAds({}, ['house:<itself>'])` so it never advertises itself to its own players). `fill()` asks for every screen at once and paints each as it arrives, so a network slow to answer holds up only its own screen. A source asks for the shape a slot is seen at with `SLOT_ASPECT` (boards 2:1, the banner 14:3; its 2:1 cell is stretched along it). `onSample` gets every screen's measure at every viewability sample, and `cells` maps a screen's id to its atlas cell. `occluders` is read at each viewability sample: what the game's HUD covers. The park also hands its viewability the scenery as balls (`Blocker`s): every tree's crown and trunk, the great tree (its canopy only while it isn't cut away), and the passers-by, so a board behind a tree or a walker loses what they hide. `quality` picks tree count, walker count and whether anything has ink. `dispose()` frees everything.

## Known gaps

- Each scene instance builds its own geometry; two stages showing parks would build two.
- No time of day or weather yet; `toonLook` is the hook (light, shade, fog).
- Walkers don't avoid each other or the rabbit; they keep to their own lanes.
- From the 2026-10-20 audit (Churn's `docs/research/visual-performance-pass.md`, Phase 3), fixed the same day:
  - **Boards and their frames:** every framed board stands on a rig of two legs against the back of its frame, leaning with the board. Rooftop boards stand on their roofs with a catwalk, and none hangs in the air past a roof's edge. The boards' flicker is fixed too.
  - **The plane and banner:** the plane banks into its turn at 22 m/s, and the banner reads the right way round from behind.
  - **Walkers:** their feet stay planted, with the hips sinking as the legs spread and the swinging foot lifting. They grow in and out over 2 m at the gates, and dogs face along their own stretch of path.
  - **Blob shadows** lie on the paths without cutting feet, fade with the fog, and scale with their member.
  - **The bench** has a backrest on uprights that rise from its legs. **Leaves** ease from 2.2 m/s to a 0.3 m/s flutter.
  - **Going still,** the park finishes a throw and a run of hops first (`setLiveliness` returns how long that takes).
  - **Ink outlines** on props stay closed round hard edges (`smoothInk`).
  - **The great tree** showed only its root flare until something shook it (a NaN in the crown's pose); now it stands whole.
  - **The seams** (the hop chain, Bun's turn and idle, route corners, the frisbee) are fixed.
  - Tests are in `test/loops.test.ts` and `test/render.test.ts`.
- Still open:
  - Ink is a fixed width in object units, so it thins under a pixel on distant trees and shimmers. Constant-pixel ink, or none past a distance, would fix it.
  - The crowd's shirt, frisbee, plane and picnic colors sit in Churn's team hue bands.
  - Leaves rest at the table's top or the lawn, not on what's actually under them. Nothing shakes the tree today (Churn dropped the shake on 2026-10-19), so they never fall.
