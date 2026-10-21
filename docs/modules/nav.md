# nav: where things go, and how they move getting there

**Pure** (imports `math` only; compiled without the DOM by `tsconfig.pure.json`). Added 2026-10-19 for the world backdrop. Tests: `test/nav.test.ts`.

| File | What |
|---|---|
| `graph.ts` | `PathGraph` (nodes on the ground plane, undirected edges), `adjacency`, `nearestNode`, `findPath` (A*, a linear open list, which beats a heap under ~200 nodes) |
| `route.ts` | `Route`: a polyline sampled by distance (`at(d, out?)` gives x, z, heading, into `out` when given so a per-frame mover allocates nothing); open routes clamp, loops wrap. The heading turns across `corner` units either side of each point (default 1, less where a leg is short) rather than snapping at it, so walkers, ducks and a towed banner swing round corners. `ellipseLoop` turns across whole legs, like the curve it stands for |
| `facing.ts` | `headingTo(from, to)`: the heading that turns a body authored facing +z toward a point (the same convention as `Route.at`'s heading). `Facings`: bodies turning to face things at a turn rate, the short way, holding for `hold` seconds, then back to a rest heading the caller owns; a new `look` turns on from wherever the body has got to, at the speed it was turning (a Hermite start), so a retarget bends the turn instead of stopping it dead. `aim(id)` is the heading it's turning toward, for effects that should leave along that line at once. Closed form from the last look; idle bodies cost nothing. Churn: pieces facing what they strike |
| `motion.ts` | `hopPose(phase)`: a cartoon rabbit hop as keyframe tables (squash, pitch, arch, ears, hind, fore; advance and lift ballistic between launch at 0.24 and touchdown at 0.70), from `research/creature-craft.md` 5.2. `hopChain(t, count, seconds)`: a run of hops with each settle crossfaded into the next crouch; `chainSeconds(count, seconds)` is how long a run lasts (the outgoing hop plays on for a tenth of a hop as the next fades in; a plain cut popped the squash 0.2 and the spine 0.4). `flight(a, b, apex, curve, k)`: a thrown object's closed-form arc |

## Rules of use

- **Closed-form over simulated.** A mover is `route.at(speed * t + offset)` and a hop is `hopPose(t / seconds)`: any moment can be drawn without the ones before it, so a frozen or scrubbed clock, a frame-rate cap and a dropped frame never change where things are. Only reach for stepping state when something truly reacts (a dog chasing a ball).
- **Graphs are authored.** A park's paths, a town's streets: a few dozen hand-placed nodes look designed because they are. No navmesh or grid until a game needs open-area movement; `recast-navigation-js` (MIT, about 131 kB gzipped) is the candidate then (`docs/research/world-systems.md`).
- **Keyframes are data.** `HOP` in `motion.ts` is a table of `[phase, value]` rows per channel, eased with smoothstep, except `lift`, which is a true parabola so the arc reads as gravity. A new gait is a new table.
