# physics: baked flights, swept boxes, cloth, wakes and vehicles

`baker-engine/physics` · pure · `src/physics/` · tests: `test/physics.test.ts`, `test/collision.test.ts`, `test/cloth.test.ts`, `test/wake.test.ts`, `test/racing.test.ts`

Five kinds of motion, all deterministic and all pure, so a server, a bot and a test run them exactly as the client does.

- **Baked flights** (`flight.ts`): a throw simulated once and played back from samples. It costs a lookup a frame however many things are in the air, and it freezes, rewinds and replays with whatever clock reads it, exactly like a closed-form motion.
- **Swept boxes** (`brush.ts`, `trace.ts`, `move.ts`): a box moved through a world of convex solids, sliding along what it hits. This is a kinematic character controller in the Quake lineage, for games whose movement is the product. Wave Dash is the first user.
- **Cloth** (`cloth.ts`): capes as small lattices of points stepped on a fixed step. Ensonya RTS is the first user.
- **Wakes** (`wake.ts`): the water a hull leaves behind, from the path it sailed, so a turn bends the wake. Ensonya RTS is the first user.
- **Vehicles** (`vehicle.ts`): an arcade vehicle with grip, drift, a boost on stamina and walls, stepped on a fixed step. Ensonya RTS's cart race is the first user.

## flight.ts

```ts
bakeFlight({ from, to, apex, gravity, drag?, boost?, lean?, spin?, bounce?, rate? }): Flight
sampleFlight(flight, t, out)   // out[0..2] position, out[3..6] orientation (x, y, z, w)
```

- **Forces:** gravity in the game's own units, drag, and an optional rocket `boost` (extra acceleration along the launch for its first moments).
- **Solved to land on the mark:** the airless throw is the first guess, then the horizontal speed is corrected (a few shooting passes) until drag and the kick bring it down on `to`. A sub-millimeter remainder is spread over the flight. At the instant of touchdown the samples are within one sample's travel of the mark (120 a second by default); at rest, exact.
- **Bounces** in place, each `bounce` times the last, until one is too low to see. `contacts` lists each touchdown and how hard it hit, for sounds and squash.
- **Orientation:** the body's up axis rides a damped spring toward its velocity (`lean`, 0 stays upright, 1 points along the path), rights itself in the last fifth of a second so it lands on its base, and wobbles still afterward. `spin` turns it about its own up axis in the air and runs down once it lands.
- **Pure:** plain numbers in, a `Float32Array` out (seven numbers a sample); no Three, no clock. Churn bakes one per piece fired out of its table's silos.

## brush.ts: the world as convex solids

```ts
interface Plane { nx, ny, nz, d }            // inside is n . p <= d
interface Brush { planes, faces, min, max, surface }
brushFromPlanes(planes, surface?)            // normalizes, finds the corners, adds axial bevels
boxBrush(min, max, surface?)
prismBrush(axis: 'x' | 'z', profile: [u, y][], from, to, surface?)   // a 2D outline swept along x or z: ramps, wedges
brushContains(brush, p)   brushVertices(planes)   brushFaces(brush)  // faces for a renderer to triangulate
```

- **Axial bevels:** every brush gets the six axis-aligned planes of its bounds if it lacks them. Without them, a box swept past a sloped brush's edge catches on a corner that isn't there. Quake adds bevel planes for the same reason.
- **`surface`** is the game's own number (concrete, metal, surf ramp), handed back on a hit.
- **Winding:** a prism's profile may wind either way; the code detects it.

## trace.ts: sweep a box

```ts
const TRACE_EPSILON = 0.001
class CollisionWorld(brushes, cell = 4)
  trace(start, end, hull, out?): Trace       // fraction, end, normal, brush, surface, startSolid, allSolid
  overlapping(min, max): number[]            // brush indices whose bounds overlap a box
```

- **Exact for boxes:**
  - Each plane is pushed out by the box's support along its normal (a Minkowski sum).
  - The segment is then clipped against the brush: the latest entering plane before the earliest leaving one.
- **Stopping distance:** the box stops `TRACE_EPSILON` short of what it hits, so it rests just off a surface, never in it.
  - A box can still end up closer than that. The grid gathers a brush only once the swept box overlaps it, so a box can creep up to a face it hasn't been tested against yet. A move into a face from closer than the epsilon stops at fraction 0. The search for the entering plane starts at -Infinity, not Quake's -1, because the fraction for that case falls below -1.
  - Wave Dash found this the hard way too. A bot crept into the end face of a surf ramp 0.2 mm at a time, passed through it and stayed sealed inside for the rest of the race.
- **Touching counts as inside.** A box whose face lies exactly on a brush's plane is `startSolid`. This is Quake's rule: the test is "strictly outside".
  - Place a new body a hair above the floor and let it drop, never exactly on it.
  - Wave Dash learned this the hard way. Its spawns sat exactly on the floor, so every runner stuck at the start line. Its tests missed it because they lifted every test player by hand.
- **Broadphase:**
  - A uniform grid of `cell` meters. Keys pack 17 bits per axis, so a world can be up to about 260 km a side at 4 m cells.
  - A brush seen through several cells is tested once (a stamp, not a set).
  - No allocation per trace.
- **Deterministic ties:** when two brushes are hit at the same fraction, the lower index wins, whatever order the grid visits them in.

## move.ts: slide along the world

```ts
interface Body { x, y, z, vx, vy, vz }
clipVelocity(v, nx, ny, nz, overbounce = 1.001)       // remove the part into a plane, and a hair more
slideMove(world, body, hull, dt, contacts?)            // up to 4 bumps; creases between two planes; stops if turned back on itself
stepSlideMove(world, body, hull, dt, stepHeight, minGroundNy, contacts?, needGround = true)   // stairs: try the move stepped up, keep the better
groundTrace(world, at, hull, distance, out?)           // what is under the box
fits(world, at, hull)                                  // a placement test
```

- **The slide move, as in Quake and Source:**
  - Each bump traces the rest of the move.
  - The velocity is clipped against every plane touched during the move.
  - When two planes fight, the body follows the crease between them.
  - The 1.001 overbounce keeps a body from re-touching the plane it just left, as both engines do.
- **No launch off stairs:** the step move keeps the vertical speed from before the step, so stepping up a stair never launches a jump. This is Source's choice.
- **Stepping in the air** (`needGround` false, added 2026-11-18 for Wave Dash): on the ground the step is kept only if it lands on ground and went further (Source). In the air it needn't land (Quake 3 steps there too), so a low obstacle is cleared and a ledge's lip met at the very end of a move costs no speed; a tie goes to whichever move kept more speed, so a wall both met keeps the flat move and its contact. It never keeps a step that ends on a slope too steep to stand on, which would climb a surf ramp a little every tick. Tests in `test/collision.test.ts`: a rail stepped over in mid-air (stopped on the ground's rule), and a surf ramp moved along identically with and without the step.
- **`contacts`** collects every plane touched (up to `MAX_CONTACTS`). A game can find walls to run along or ramps to surf without tracing again.
- **What the game decides:** gravity, friction, acceleration, what counts as ground (`minGroundNy`), and modes. The engine moves a box; the game decides how it wants to move. Wave Dash's `src/sim/move/` is the reference.

## cloth.ts: capes as lattices

Added 2026-12-15 for the capes nearest the camera (`modules/art.md`, Capes; `modules/world.md`, Capes). `Lattice` holds many capes in flat arrays, a slot a cape: 4 strands of 4 points, the top row pinned at the shoulders, in each figure's own frame.

- **A step** (`step(slot, dt, forces, body)`, on the game's fixed step): two substeps, each a Verlet move, one pass over the links (down each strand, across each row, and skipping one down each strand against bending), collisions, and tethers. Forces on the free points: a pull back to the hanging shape (`CLOTH.pull`, 30 per second squared, so it swings at 0.9 a second as the closed form does), drag toward the air moving past the figure (the wind less its own velocity, more toward the hem), and the figure's own acceleration and turn, which the cape lags.
- **Tethers** (long-range attachments, Kim, Chentanez and Mueller, SCA 2012): each point is drawn back within its strand's rest length of the strand's pinned top. With them one link pass keeps each strand within 1.1% of its length through a hard stop and a gale; without them it took three passes for 1.7%.
- **Collisions**: an upright elliptic cylinder for the back and capsules for the legs (`ClothBody`), each point pushed straight out from the body's middle, with a 2 cm margin (the shader adds the rest).
- **Sleep**: a cape whose points all moved under 0.5 mm a step for 15 steps, and that nothing new has stirred (`stirred`: the figure speeding, slowing, turning, or the air past it changing), is left alone until something does.
- **Cost** (Node 24 on the owner's desktop, every cape awake, walking, turning in gusts, with the glue in `world/capes.ts`): 48 capes 0.18 ms a step, 16 capes 0.07 ms. Doubles, not floats: a `Float32Array` read converts, and the step is all reads.

## wake.ts: wakes that bend with the course

Added 2026-12-17 for Ensonya RTS's ships, whose wakes were three straight lines turned about the hull.

```ts
const trail = new WakeTrail({ every: 0.5, life: 8, jump: 2 })   // a moment kept every 0.5 s for 8 s
trail.record(t, bowX, bowZ, heading, speed)                     // once a frame
cuspOf(moment, side, beam, t, out)                              // where that moment's cusp has got to
const out = wakeBuffers(rows, most)                             // sized once
wakeStrips([{ trail, beam, hull: [halfLength, halfBeam] }], t, style, out, most)
```

- **The physics.** A hull at speed `U` in deep water makes Kelvin's pattern: two arms at 19.47 degrees to its course (`KELVIN`, asin 1/3), with cusp waves along them. A cusp is water the hull disturbed at one place and moment, and it keeps moving at its group velocity after the hull has gone: 1/3 of `U` forward along the course it had then, and sqrt(2)/6 of `U` (0.236) sideways (`CUSP`). Laid out over a straight course that is the 19.47-degree V; over a turn each cusp keeps the heading it was made at, so the arms bend, and after a stop they keep spreading and fading.
- **`WakeTrail`** is a ring of moments (time, bow x and z, heading, speed), one kept every `every` seconds while the hull moves faster than `still`, for `life` seconds, plus the moment now. A clock gone back, or a move past `jump` in one record (a placing, not a sail), starts it again; a frozen clock only updates the moment now. A hull at rest keeps nothing, so a moored ship has no wake once its old moments age out. `alive(t)` says whether any of it still shows.
- **`wakeStrips`** lays each trail as four strips into `WakeBuffers`, eight vertices a moment: each arm along its line of cusps, the fill across the V between them, and the churned water along the bow's path. Each vertex carries its strip (`STRIP`), its place across the strip, the moment's age, speed and distance along the path, a direction and the hull's size, for the game's own shader to shade. A strip's sides lie along the line's normal averaged across each joint; on the inside of a bend a side is held narrower than the bend's radius, and where the line kinks past 60 degrees (the inner arm where a turn began) both are, so the strip pinches rather than folds over. `stride` takes every nth moment, for a cheaper tier.
- **Cost** (Node 24 on the owner's desktop): 8 trails of 18 moments, 0.026 ms a frame. Doubles in a scratch array; no allocation a frame.
- **Drawing it** is `world/wake-field.ts` (`modules/world.md`, Wake field): the strips drawn into a texture the water samples.

## contact.ts: bodies with mass on the ground plane

```ts
interface Planar { x, z, vx, vz, heading, spin, invMass, invInertia }   // mutated in place; invMass 0 is a wall
interface PlanarShape { radius, half, ahead? }                          // a capsule along the heading; half 0 is a disc
contactOf(a, shapeA, b, shapeB, out): boolean     resolve(a, b, contact, { restitution, friction }, out?): ContactImpulse
capsuleInertia(mass, shape)
```

One contact at a time, solved with one impulse at the point where two bodies touch, so a hit off a body's centre line turns it as well as shoving it, and friction along the touch (Coulomb, at most `friction` times the push) drags it. `contactOf` finds the closest points of two capsules' segments, the normal and the depth; `resolve` parts them by their inverse masses and applies the impulse, doing nothing to bodies already parting. It is not rigid-body physics: no stacking and no resting contact, which arcade bodies on the ground don't need. Added 2026-12-17 for the owner's play-through of Ensonya's cart race (`docs/research/2026-12-17-interaction-foundation.md`); a cart, a bale, a soldier shoving in a line and a villager stepping aside are all one of these.

## vehicle.ts: an arcade vehicle on the ground

```ts
interface Vehicle { x, y, z, heading, speed, slip, stamina, burst, winded, drifting, boostHeld, spin, rally }   // mutated in place
interface VehicleControls { throttle, steer, boost, drift }
interface VehicleGround { height?(x, z), contact?(x, z, radius, out): boolean }                   // nav's RaceTrack.contact is one
vehicleAt(x, z, heading, y?)   stepVehicle(v, controls, tuning, dt, ground?, out?): VehicleStep   collideVehicles(vs, tuning | tunings, hits?)
worldVelocity(v)   vehicleBody(v, tuning, out): Planar   setVehicleBody(v, body)                   // for a game's own contacts with a vehicle
```

A kart racer's controller, on a game's fixed step: it drives on the plane and sits on the ground's height; it is not rigid-body physics. Added 2026-12-17 for Ensonya RTS's cart race. Every number is the game's (`VehicleTuning`).

- **Grip and drift:** the velocity is held in the vehicle's frame, forward `speed` and sideways `slip`. Turning turns the frame and leaves the velocity, so a turn puts the old forward motion into slip, and `grip` bleeds it away a second (an exponential). Drifting uses `driftGrip` and turns `driftTurn` times as hard.
- **Turning** needs speed, full at `turnSpeed`, and eases off toward top speed by `understeer`.
- **Boost on stamina:** a press spends `boostCost` for `boostSeconds` at `boostSpeed` and `boostAccel` times the plain ones; held, it bursts again as each ends. Stamina comes back at `staminaRecover` a second between bursts. Short of a burst's cost the vehicle is `winded`: no bursts and `windedSpeed` of its top speed until stamina is back to `rested`. A press that finds no stamina says so (`balked`).
- **Slopes:** the ground's height pulls along the grade by `slope`. Throttle from rolling back brakes and carries on forward in the same step: stopping at 0 there left a vehicle on any rise stuck for good, the slope pulling it below 0 every step (found in Ensonya's race lab, fixed before it shipped).
- **Walls and each other** go through `contact.ts`. The body is a capsule (`half` each way along the heading from a middle `ahead` of the point, `radius` round) of `mass`. The ground's `contact` is asked at both ends of it, and each end over an edge gets one impulse from a wall of infinite mass: `bounce` of the closing speed back, `friction` along the touch. A glance pushes little, so it costs little speed, and its lever turns the vehicle along the wall; a head-on hit stops it. `collideVehicles` is capsule against capsule with each vehicle's own mass (one tuning for all or one each): a heavier one shoves a lighter one, a hit at the tail spins it, one at the middle shoves it; each pair once in index order, every meeting that closed written to `hits` for the game's reactions and sounds. `spin` (from hits) turns the frame as steering does and dies away by `spinDamp`.
- **Recovery:** a hit closing faster than `recoverAt` gives `recoverAccel` times the acceleration, fading over `recoverSeconds`, and lets the vehicle turn with no speed meanwhile (a horse swings its cart round on the spot), so a crash costs a second or two. Ensonya's cart: a 15 degree graze keeps 95% of its speed, a 60 degree hit is back to 80% of top speed in 0.5 s, a dead-straight one in 1.2 s.
- **Changed 2026-12-17** (the owner's leave to change Baker's racing pieces): until then a wall took `scrape` of the speed on every step of contact, so a cart leaning on a rail kept 0.88 to the power of the steps, 8% after a third of a second, and the owner found a touch of the rail stopped a cart dead; and vehicles were equal discs that traded speed along the line between them, with no spin. `scrape` is gone; `half`, `ahead`, `mass`, `friction`, `spinDamp` and the three `recover` numbers are new.
- Directions as `nav` has them: heading 0 faces +z, turning toward +x; + `steer` and + `slip` are left.

Wave Dash's runners are a different body (a box through brushes, `move.ts`); a vehicle mode there (a cart, a sled) would take this one.

## Lineage

The swept-box code is new. It was written from the published design of the Quake III collision model and player movement, as players and modders have long described it:
- brushes as plane sets, with bevels;
- box traces with an epsilon;
- clip velocity;
- the step slide move.

No id Software or Valve source was copied. Quake III's source is GPL-2.0, and nothing GPL may ship here.

## Tests

- **`physics.test.ts`:** flights land on the mark, bounce, settle and lean.
- **`cloth.test.ts`:** a cape is the same to the bit from the same inputs; its strands hold within 2%; it trails a walker, swings forward at a stop and sleeps within 3 s; it keeps off the back and a leg; with `world/capes.ts`, it starts where the closed form has it, hangs as far downwind, ignores a figure placed across the map, is the same at any scale and at 30 or 144 frames a second (through the swing, at the instants both draw), still moves and sleeps at 7, and keeps a row let go still while a fading copy may draw it. `test/cape-wind.test.ts` adds the wind: a lattice in a storm drawn between its steps at 60 and 144 frames a second, its movement never changing by over 5 mm a frame.
- **`wake.test.ts`:** the Kelvin numbers; moments kept a spacing apart for a life; cusps on the Kelvin lines on a straight course; a turn bends the arms; a stop ages the wake out and a hull at rest makes none; a frozen clock, a clock gone back and a jump; strip counts, arms straddling their cusps at the style's widths, the fill spanning them, the churn straddling the path; a hard turn stays finite, and a sea turn and a berth turn fold under 2% and 3% of their area; stride, short trails and full buffers; the same buffers to the bit from the same inputs.
- **`collision.test.ts`:**
  - box and prism brushes, bevels and winding;
  - traces against faces and slopes;
  - touching counts as inside;
  - a box closer than the epsilon, creeping into a face, stops;
  - the grid at large coordinates;
  - sliding along walls and surfing ramps;
  - stepping up curbs but not walls;
  - ground traces;
  - bit-identical reruns.
