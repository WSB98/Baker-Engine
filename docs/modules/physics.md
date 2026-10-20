# physics: baked flights

`baker-engine/physics` · pure · `src/physics/` · tests: `test/physics.test.ts`

A small, deterministic simulation run once when something is thrown, and played back from samples. It costs a lookup a frame however many things are in the air, and it freezes, rewinds and replays with whatever clock reads it, exactly like a closed-form motion.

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
