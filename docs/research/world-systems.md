# World systems: a cheap, living backdrop

**Snapshot: 2026-10-19.** Research, nothing built. Three.js facts were checked against the r186.1 source in `node_modules/three` (Baker and Churn both pin `three@0.186.1`). Library sizes and versions are from the npm registry and unpkg on this date. Like every research doc here, this is dated: when the code or a library disagrees with it, trust the code and fix the doc.

**The brief:** a stylized Central Park around Churn's chess board, with a pond and ducks, walkers, dog walkers, two people throwing a frisbee, a plane towing a banner, billboards, and a hopping rabbit. It is seen through the orthographic iso camera that orbits the board, with an optional perspective "look around" view from the board's center. It has to run on low-end laptops and phones, inside a game that renders on demand (0 frames while idle).

## Summary

1. **Author every motion as a loop, and make it a closed-form function of time evaluated in the vertex shader.** Walkers, dogs on leashes, ducks, the rabbit, the frisbee, and the plane and its banner all fit. The CPU does no work per frame; it writes attributes once, at load. Variety comes from hashing the loop's cycle index, not from simulation.
2. **Give ambient motion its own clock.** It advances only while ambient motion is on, so the backdrop never teleports when a piece animation wakes the stage. A "Backdrop" setting chooses Still (0 frames idle, as today), Calm (15 fps), or Living (30 fps). A frame policy pauses it when the tab is hidden, steps down when the window loses focus or input stops, and respects `prefers-reduced-motion`.
3. **Render crowds with `InstancedLayer`, one draw call per family.** Animate limbs procedurally in the vertex shader (body parts with baked pivots). Skip `BatchedMesh` for animated figures: it culls on the CPU against bounds that never see shader motion, and Firefox has no `WEBGL_multi_draw`, so there it falls back to one draw per instance. VAT and skinning are both worse fits (see section 2).
4. **No pathfinding library and no physics engine.** Walkers follow a hand-authored graph of park paths, turned into arc-length route tables at load. Reynolds steering is held in reserve for a CPU simulation that isn't needed yet. Rapier is 1.17 MB gzipped and Jolt 742 KB; both break Churn's 300 KB initial JS budget for motion that analytic curves already do.
5. **Measure ad viewability analytically on the CPU, at 5 Hz, with no extra rendering.** A TypeScript mirror of the same closed-form functions gives the area of the projected quad clipped to the screen, the facing angle, ray tests against a few occluder proxies, and the HUD rectangles subtracted. The thresholds follow the IAB/MRC intrinsic in-game guidelines: 50% of pixels for 1 s, at least 1.5% of the screen, and at most 55 degrees.
6. **Budget for a mid phone:** at most 16 draw calls for the backdrop, 50k triangles, and 8 MB of textures. Blob shadows, no shadow maps. Hemisphere light plus one toon-stepped directional, computed in the backdrop's own shader. A world-radial haze plus a CSS vignette hide the world's edge for free.
7. **Architecture:** build it in Churn first (extract, don't design). Write its pure parts (paths, routes, schedules, hashes, viewability geometry) with no Three.js and time passed in, so that extracting them later is a file move. Changes to the engine now are small and have a user today: an ambient clock and a frame policy on `Stage`. A new pure `world` layer is proposed for when a second game needs it (Spellbox's overworld "NPC wander" in ROADMAP.md).

---

## 0. Constraints this design must satisfy

| Constraint | Source | Consequence |
|---|---|---|
| Render on demand, 0 frames idle | Baker ARCHITECTURE.md "Frames"; Churn "Idle GPU" budget | A living backdrop deliberately breaks this. It must be a setting, with a Still mode that keeps the 0-frame idle. |
| One `FrameClock`, `uTime` on the GPU | `src/runtime/clock.ts`, `Stage.uniforms` | Motion is `f(time)`. Freezing the clock pins it, which gives deterministic captures. |
| Pure layers take no time or randomness from the environment | Baker ARCHITECTURE.md "Layers" | Path and schedule math takes `t` and a seed as arguments, using the kernel's `sfc32`. |
| Orthographic camera at 35 to 89.9 degrees of pitch, zoom 0.5 to 6 | Churn `scene/stage.ts` (`ZOOM`, `LOW_PITCH`) | The ortho view never sees the horizon. LOD follows zoom, not distance (section 2). |
| Churn: initial JS ≤ 300 KB gzipped, runtime deps `three` and `lit` only | Churn ARCHITECTURE.md, CLAUDE.md | Rules out WASM physics and navmesh libraries by size alone. |
| Churn: ≤ 30 draw calls for one board, ≤ 20k triangles for pieces | Churn "Performance budgets" | The backdrop gets its own budget on top of these (section 8). |
| No third-party asset without a `SOURCE.md` and a verified license | Churn CLAUDE.md | Figures, trees and animals are built in code like the pieces, so they need no license ledger. Ad creatives are a business input with their own terms. |
| Readability is a fairness issue | Churn "Rendering plan" | The backdrop is lower in contrast and saturation than the pieces, and fades out in the top-down view. |

---

## 1. Ambient versus simulated motion

### Classification

The question for each actor is whether its motion can be a pure function `pose = f(t, instance constants)`. If it can, the vertex shader evaluates it, the CPU never touches it after load, and a frozen frame at any `t` is a valid tableau.

| Actor | Motion | Closed form? | How |
|---|---|---|---|
| Walkers, joggers | Follow park paths, walk cycle | **Yes** | Route table (arc-length polyline in a data texture). `s = fract((t + phase) / period) * length`. Stride phase is `s / strideLength`, so feet never slide. |
| Dog walkers | Owner on a route; dog wanders near the owner on a leash | **Yes** | Dog = owner position + offset from a sum of 2 or 3 sines, clamped to the leash length. The leash is a quad strip from hand to collar with a sag in the shader. Sniff stops come from a cycle-hashed pause window. |
| Ducks | Paddle on the pond, bob, ducklings in a line | **Yes** | Lissajous or ellipse loops inside the pond, with `y = a·sin(ωt + φ)`. Ducklings use the same loop at `s - k·spacing` (trailing followers). |
| Rabbit | Hop, sit, nibble, hop | **Yes** | A piecewise schedule over a loop: `u = fract(s / hopLength)`, `y = h·4u(1 - u)` during hops, then rest windows. |
| Frisbee pair | Throw A to B, catch, throw back | **Yes** | One throw per period. Even cycles go A to B, odd ones B to A. A Bezier arc whose sideways curve and height come from a hash of the cycle. The throwers' arm poses key off the same phase. |
| Plane and banner | Fly a big loop, banner trailing | **Yes** | The plane is on a loop at altitude. Each banner vertex sits on the same loop at `s - gap - u·length`, so the banner follows the curve like a train, plus a wave that grows toward the tail. |
| Trees, grass, water | Sway, ripple | **Yes** | Classic vertex wind and scrolling normals, gated on `uAmbient`. |
| Billboards | Static, or rotating creatives | **Yes** | The texture-array layer index changes on a schedule, either `floor(t / dwell)` or set by the CPU when the creative rotates. |
| A duck startled by a click | Darts away, returns | **Additive event** | Base loop + a time-stamped impulse: a per-instance `aSpan` like ring mode, with an offset curve that decays to 0. Still evaluated on the GPU. |
| Agents that must avoid each other in open space, chase the cursor, or react with lasting consequences | Emergent | **No: CPU simulation** | Fixed-step simulation (`FixedStep` already exists) at 10 Hz with interpolation, Reynolds steering, a sync-mode layer. **Nothing in the brief needs this.** |

Collisions between scripted walkers are avoided by construction rather than simulated. Two-way traffic on a path uses two lanes, offset by ±0.4 m along the path normal. Phases are spaced so walkers in the same lane never overlap. Crossings at intersections are allowed: at iso distance, two figures passing through each other for 200 ms reads as passing.

### Why loop-authored, closed-form motion is the right default here

- **Zero CPU per frame.** After load, the backdrop's whole per-frame CPU cost is updating one uniform. This matters because ambient frames run alongside the game's own work: the Worker host, bots, Lit.
- **It fits render on demand.** A frozen clock gives a valid picture. Capture tools (`freeze(t)`, `tools/shot.ts`) reproduce any moment exactly. Resuming after a hidden tab needs no catch-up simulation and has no spiral of death.
- **Determinism for free.** The same seed and time give the same frame. Screenshots, the spectate page, and bug reports reproduce. No state to save.
- **One formula, two evaluators.** The same data tables drive the GLSL (drawing) and a pure TypeScript mirror (picking a duck, viewability of a shirt print, placing a speech bubble). The CPU evaluates only the few instances it asks about, only when it asks.
- **It matches the house style.** Churn's pieces animate through one `onBeforeCompile` patch written "as plain math so a later TSL/WebGPU port is mechanical" (Churn CLAUDE.md). Closed-form backdrop motion is the same idea.

What it costs: authoring discipline (everything is a loop with a period), and no emergent behavior. In a backdrop the player glances at between moves, that is the right trade.

### Techniques that make closed-form motion rich enough

**Arc-length route tables.** Every route is resampled at even arc-length steps into one row of an `RGBA32F` `DataTexture`: xz position plus a unit tangent. The shader reads two texels with `texelFetch` and interpolates them itself. That avoids needing `OES_texture_float_linear` to filter 32-bit floats; three checks for that extension in `WebGLTextures.js`, and many mobile GPUs lack it. Vertex texture fetch is core in WebGL2.

```ts
// Pure (world layer candidate): resample a closed polyline at even arc length.
export function resampleLoop(points: readonly [number, number][], samples: number): Float32Array {
  const seg: number[] = [0]
  for (let i = 1; i <= points.length; i++) {
    const [ax, az] = points[i - 1]!, [bx, bz] = points[i % points.length]!
    seg.push(seg[i - 1]! + Math.hypot(bx - ax, bz - az))
  }
  const total = seg[points.length]!
  const out = new Float32Array(samples * 4)
  let j = 0
  for (let k = 0; k < samples; k++) {
    const d = (k / (samples - 1)) * total            // last sample repeats the first: seamless wrap
    while (j < points.length - 1 && seg[j + 1]! < d) j++
    const [ax, az] = points[j]!, [bx, bz] = points[(j + 1) % points.length]!
    const len = seg[j + 1]! - seg[j]!, f = len > 0 ? (d - seg[j]!) / len : 0
    out.set([ax + (bx - ax) * f, az + (bz - az) * f, (bx - ax) / len, (bz - az) / len], k * 4)
  }
  return out
}
```

```glsl
uniform highp sampler2D uRoutes;   // row = route, x = sample: xz position, xz tangent
uniform float uRouteSamples;

vec4 routeAt(float row, float u) {             // u in [0, 1): fraction of the loop
  float x = u * (uRouteSamples - 1.0);
  float i = floor(x);
  vec4 a = texelFetch(uRoutes, ivec2(int(i), int(row)), 0);
  vec4 b = texelFetch(uRoutes, ivec2(int(i) + 1, int(row)), 0);
  return mix(a, b, x - i);
}
```

**Trailing followers.** Anything that follows something else along the same loop (ducklings, banner segments, a group of friends) evaluates the loop at `s - offset`. No state, perfect spacing.

**Cycle-hashed variety.** The integer `k = floor((t + phase) / period)` names the current cycle. Hashing `k` with the instance's seed gives that cycle its own route choice, throw curve, pause length, or "miss and the dog chases it" variant, all still closed form. GLSL ES 3.0 has `uint`, so the PCG hash recommended by Jarzynski and Olano (JCGT 2020) is exact on the GPU and reproducible in TypeScript with `Math.imul`:

```glsl
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float hash01(uint v) { return float(pcg(v)) / 4294967295.0; }
```

**Additive events.** For reactions (startle a duck, a pigeon flock taking off when a piece is captured nearby), add a decaying offset that starts at a stamped time. That is ring mode's `aSpan` used inside a sync layer: `offset = escapeCurve(clamp((t - span.x) / span.y, 0, 1))`. The CPU writes one attribute per event, and the stage wakes until the event ends, which `InstancedLayer.emit` already does.

**Float precision and an epoch.** Vertex shaders run at `highp` (fp32). At `t` = 36,000 s (10 hours) the fp32 step is about 4 ms; past a day it is about 8 ms. That is usable but drifts toward visible stepping in `sin(t·ω)`. Fix: choose every authored period from the divisors of one **epoch** (3,600 s: 10, 12, 15, 20, 24, 30, 36, 40, 45, 60, 72, 90, 120 ... s) and upload `uAmbientTime = ambientSeconds % 3600`. The wrap is then invisible, because every loop is at its start at the same instant.

### The ambient clock

`Stage` today drives every shader from `uTime` and sets `uAmbient` to 1 while ambient motion is on. With closed-form motion driven by `uTime`, there is a trap: when ambient motion is off (the Still setting, a hidden tab), a piece animation still wakes the stage and `uTime` has advanced. Walkers then jump to new positions, move at full speed for the 0.6 s animation, and freeze again.

The fix is a second clock that runs only while ambient motion is on:

```ts
// runtime: a clock that only runs while ambient motion is on, so pausing never teleports anything.
export class PausableClock {
  private banked = 0
  private since: number | null = null
  constructor(private readonly base: FrameClock) {}
  run(on: boolean): void {
    const now = this.base.now()
    if (on && this.since === null) this.since = now
    if (!on && this.since !== null) { this.banked += now - this.since; this.since = null }
  }
  now(): number {
    return this.banked + (this.since === null ? 0 : this.base.now() - this.since)
  }
}
```

`Stage.setAmbient(on)` calls `run(on)`, and `render()` writes `uniforms.uAmbientTime = ambient.now() % epoch`. Because it reads the stage clock, `freeze(t)` pins it too, so captures still work.

### Frame policy

| Condition | Ambient rate | Mechanism |
|---|---|---|
| Setting: Still, `prefers-reduced-motion: reduce`, or `Save-Data` | 0 (a tableau; one frame when the scene changes) | `setAmbient(false)`; the ambient clock stops. |
| Setting: Calm (default on phones) | 15 fps | `ambientFps = 15` |
| Setting: Living (default on laptops) | 30 fps | `ambientFps = 30` (the current default) |
| Tab hidden | 0 | rAF is already paused in background tabs (MDN). Also stop the ambient clock on `visibilitychange`, so it resumes where it left off. |
| Window unfocused but visible | 10 to 15 fps | Same idea as `FixedLoop`'s `UNFOCUSED_FPS` |
| No input for 60 s | Halve the rate | The player is reading or away. |
| A full-screen menu covers the canvas | 0 | The game calls `setAmbient(false)`. |
| Skirmish animating | Unchanged | The stage is busy anyway; ambient frames ride along. |

Today `Stage.tick` keeps rAF running at the display rate while ambient is on and skips frames below `ambientFps`. That costs nothing on the GPU and almost nothing on the CPU. The policy above is a small `runtime` module that calls `setAmbient` and sets the ambient rate; it needs no new loop.

Be honest in the settings copy: with the backdrop on, the game renders the whole scene, board included, 15 to 30 times a second. On a phone that is the single biggest battery cost in the game.

---

## 2. Crowds: batching and animation

### Batching options in r186

| | `InstancedMesh` (Baker's `InstancedLayer`) | `BatchedMesh` | Merged geometry |
|---|---|---|---|
| Draw calls | 1 per family | 1 multi-draw per material when `WEBGL_multi_draw` exists. **Without it, one draw per visible instance** (r186 `WebGLRenderer.js` loops `renderer.render(starts[i], counts[i])` and sets `_gl_DrawID`). | 1 per material |
| Geometries | One | Many (each instance picks one) | Many, frozen together |
| Culling | Whole mesh against one bounding sphere (`InstancedMesh.computeBoundingSphere`). Baker turns it off, since shader motion is invisible to it. | `perObjectFrustumCulled = true` by default: per-instance sphere test **on the CPU in `onBeforeRender`, every frame, over every instance** | Whole mesh |
| Sorting | None | `sortObjects = true`: front to back when opaque, back to front when transparent; on the CPU each frame | None |
| Per-instance data | Any attributes you name | A matrix texture and a color texture (`batchingIdTexture`, `batchingColorTexture`); custom per-instance data means patching shaders | Baked into vertices |
| Motion in the shader | Natural | It works, but CPU culling then tests stale positions | Only for static props |
| Best for | Many copies of one animated thing | Many different static meshes, especially in perspective with real culling wins | Static scenery |

`WEBGL_multi_draw` is supported in Chrome, Edge, and Safari 15+ (desktop and iOS), and **not in Firefox** on desktop or Android (caniuse). web3dsurvey puts overall support at about 92.5%.

**Recommendation:**
- Use `InstancedLayer` for every animated family: walkers, dogs, leashes, ducks, rabbits, the frisbee pair, the plane, the banner, blob shadows.
- Merge static scenery (paths, pond rim, benches, lamps, fences, the skyline ring) with `BufferGeometryUtils.mergeGeometries`, using vertex colors so one material covers it.
- Draw trees as one more `InstancedLayer` with wind sway.
- Revisit `BatchedMesh` only if the perspective look-around ends up with many unique static props behind the camera. That is a measured decision for later, not now.

### Animating limbs: four options

| Approach | Status in three r186 (WebGLRenderer) | Per-frame CPU | Memory | Authoring | Fit |
|---|---|---|---|---|---|
| **Procedural rig in the vertex shader**: each vertex carries a body-part id and pivot; the shader rotates parts by gait phase | Plain `ShaderMaterial` or `onBeforeCompile` | 0 | 0 textures | Code, like Churn's pieces | **Best.** Matches the code-built art and needs no license ledger. Cycles: walk, jog, stand, throw, crouch. |
| Vertex animation textures (VAT): baked vertex positions per frame, indexed by time per instance | Not in core. `manthrax/three-vat` exists, with **no license stated**, so it can't be used under the asset rule. | 0 | Small. Example: 300 verts × 32 frames × RGBA16F ≈ 77 KB per clip. | Needs a DCC tool (Blender or Houdini) plus a license ledger for any third-party source mesh | Good for complex organic motion; overkill for stylized figures |
| Skinned + instanced | **Not supported by WebGLRenderer.** `SkinnedMesh` can't be instanced. Community patches of PR #22667 exist and break other skinned meshes. Only the WebGPU renderer has examples (`webgpu_skinning_instancing`). | Bone matrices per instance (CPU) | A bone texture | glTF rigs | No |
| Morph targets per instance (`InstancedMesh.setMorphAt`) | Supported (`morphTexture`) | **The CPU writes weights every frame** to animate | A morph texture | glTF morph targets | Static variety only, such as body shapes |

A procedural figure, about 150 to 250 triangles: a torso box, a head, and four limb boxes or tapered capsules, built in code. Each vertex carries `aPart` (part id and side) and `aPivot` (joint position).

```glsl
// Walk cycle tied to distance, so stride length and speed can vary per walker without foot slide.
float stride = 6.2831853 * metresWalked / aGait.x;          // aGait.x: stride length, m
float swing = (aPart.x == LEG ? 0.45 : aPart.x == ARM ? -0.35 : 0.0) * sin(stride + aPart.y * 3.1415927);
vec3 local = rotateX(position - aPivot, swing) + aPivot;
local.y += abs(sin(stride)) * 0.035;                         // bob twice per stride
// Face along the route: rotate by the tangent directly, no atan/sin/cos.
vec2 f = normalize(route.zw);
vec3 world = vec3(route.x, 0.0, route.y) + vec3(local.x * f.y + local.z * f.x, local.y, local.z * f.y - local.x * f.x) * aLook.z;
```

### Culling and LOD: orthographic changes the rules

- **In ortho, screen size depends on zoom, not distance.** A walker at the park edge is as many pixels tall as one beside the board. Distance-based LOD therefore doesn't apply. LOD is one global choice by zoom (and quality tier): below zoom 0.8, swap walkers to a 40-triangle version. The swap is two `InstancedLayer`s sharing their attribute buffers, with one count set to 0.
- **Per-instance culling saves little here.** Off-screen instances cost vertex shading only (clipping discards them before rasterizing). At 100 figures × 250 triangles that is a few hundred thousand vertex invocations at most. Leave `frustumCulled = false`, as `InstancedLayer` already does.
- **Hide instances in the shader.** Slots that are off duty (time of day, density setting) write `gl_Position = vec4(0.0, 0.0, 2.0, 1.0)`, which is outside the clip volume, so they produce no fragments.
- **Perspective look-around is different.** Half the park is behind the camera and far figures are small. Impostors (one camera-facing quad textured from an 8-direction atlas rendered at load) would help far crowds there. At these instance counts, a low-poly body everywhere plus fog is enough. Measure before adding impostors.

---

## 3. Locomotion and pathfinding

| Option | What it is | License, size (measured 2026-10-19) | Verdict |
|---|---|---|---|
| **Hand-authored path graph + route tables** | Nodes and edges with polylines, drawn to match the park's paths. At load, a seeded random walk over the graph (no immediate backtracking) builds each route; routes start and end at "exit" nodes in the fog ring, or close into loops. | ~150 lines, 0 KB of dependencies | **Recommended.** Walkers stay on paths because routes are paths. |
| Graph A* / Dijkstra on the same graph | For "go from bench 3 to the fountain" choices | ~50 lines | Add only when a destination is chosen at run time. Random-walk routes don't need it. |
| Grid A* | Cost grid over the park | ~100 lines | No. Grid paths look robotic and need smoothing, and the park already has a path network. |
| `three-pathfinding` (navmesh, funnel algorithm) | Path queries on a navmesh asset | MIT, 1.3.0 (May 2024), ~11 KB minified | Works, but needs an authored navmesh. Walkers belong on paths, not anywhere on the lawn. |
| `recast-navigation-js` (Recast/Detour in WASM, with a `Crowd` class) | Navmesh generation, crowd simulation | MIT, 0.43.1 (Apr 2026). WASM 339 KB raw / **131 KB gzipped**, plus about 60 KB gzipped of JS glue | Overkill. It would take two-thirds of Churn's remaining JS budget for a backdrop. |
| `yuka` (game AI: steering, navmesh, FSM) | A steering library | MIT, 0.7.8, last published Sep 2022 | Stale. The steering math is small enough to own. |

**Steering, kept for later.** If a CPU simulation is ever needed (an off-path dog chasing a ball, a pigeon flock), Reynolds's behaviors (1999) are the right vocabulary: seek, arrive, wander, separation, path following, plus flocking as separation, alignment and cohesion. At ≤ 32 agents, O(n²) separation is about 1,000 pair checks per 10 Hz tick, which is nothing. Run it on `FixedStep` and write positions into a sync layer with interpolation. Each tick uploads 32 × 4 floats, also nothing. It would live in the game until a second game wants it. Spellbox's planned overworld "NPC wander and sight lines" (ROADMAP.md) is the likely second user.

---

## 4. Physics

| Engine | License | Size (measured from unpkg, gzip -9) | Notes |
|---|---|---|---|
| Rapier (`@dimforge/rapier3d` 0.21.0) | Apache-2.0 | WASM 3.08 MB raw / **1.17 MB gzipped**, plus 34 KB of JS glue. `-compat` inlines the WASM as base64 (15 MB unpacked). | Excellent. Has a separate `rapier3d-deterministic` build. |
| Jolt (`jolt-physics` 1.1.0) | MIT | WASM 2.02 MB raw / **742 KB gzipped** (single-threaded build) | Excellent and heavy |
| cannon-es 0.20.0 | MIT | 347 KB unminified / 75 KB gzipped (unminified) | Pure JS, last published Aug 2022 |

**Recommendation: no physics engine.** Every motion in the brief is analytic or scripted.
- **Frisbee:** a closed-form arc (below). A disc's real flight (lift `CL ≈ CL0 + CLα·α`, drag `CD ≈ CD0 + CDα·α²`; frispy's defaults are 0.33, 1.9, 0.18, 0.69) gives a rise, a hover, and a fade. If the curve should look physical, integrate that 2D model **offline or at load** (pure TypeScript, ~40 lines, explicit Euler at 240 Hz), fit the result to a spline, and play the spline in the shader. That is physics-informed authoring, not a runtime engine.
- **Ball** (a dog's fetch, kids kicking): a parabola with a few hand-tuned damped bounces, `h_n = h_0·e^n`. Closed form per bounce.
- **Ducks:** sine bob and loops. Ripples are a ring-mode decal or a term in the water shader.
- **Leashes and the banner:** vertex-shader sag and waves, not cloth simulation.

```glsl
// Frisbee: one throw per uThrow seconds; even cycles A->B, odd cycles B->A.
float k = floor(t / uThrow), u = fract(t / uThrow);
float h = hash01(uint(k) ^ uSeed);                         // this throw's personality
float fly = clamp((u - 0.15) / 0.6, 0.0, 1.0);             // wind-up, flight, catch and hold
float s = 1.0 - pow(1.0 - fly, 1.6);                       // drag: fast out, slow arrival
vec3 a = mod(k, 2.0) < 1.0 ? uA : uB, b = mod(k, 2.0) < 1.0 ? uB : uA;
vec3 side = normalize(cross(b - a, vec3(0.0, 1.0, 0.0)));
vec3 mid = mix(a, b, 0.5) + side * (h - 0.5) * 3.0;        // hyzer or anhyzer curve
vec3 p = mix(mix(a, mid, s), mix(mid, b, s), s);           // quadratic Bezier
p.y = 1.3 + sin(fly * 3.1415927) * (0.6 + h) - fly * 0.25; // rise, hover, settle
```

---

## 5. Spawning and pooling

**Fixed pools, sized for the busiest hour.** Each family is one `InstancedLayer` with a fixed `capacity`, and each instance is a **slot**. A slot never spawns or despawns on the CPU. It runs a schedule of **trips**:

```
trip k of slot i:   k = floor((t + phase_i) / period_i)
route             = routes[ hash(seed, i, k) % routeCount ]   // in the shader and in the TS mirror
progress          = fract((t + phase_i) / period_i) / activeFraction_i   // > 1 means off duty: hidden
```

Each route starts and ends at an exit node inside the fog ring. Walkers therefore appear and leave "through the trees", the pool looks larger than it is, and no slot ever pops in visibly.

**Seeded population at load (pure).** `populate(seed, park, tables) → { routes: Float32Array, slots: Float32Array }` uses the kernel's `sfc32` to choose routes, gaits, heights, shirt colors, prints, and which slots are dog walkers. The seed is fixed per build for captures, or derived from the lobby seed so a spectator and a player see the same park. It is cosmetic either way and **never enters game state**. Nothing touches `Math.random`.

**Time of day.** One uniform, `uDay` (0 to 1), from the client's local time. That is allowed in client code, not in pure layers; an override such as `?tod=0.75` keeps captures reproducible. It drives:
- **Density curves per family:** a slot is on duty when its rank `< density(uDay)`, so joggers come out at dawn, dog walkers in the evening, and the frisbee pair at midday.
- **Palette:** sky and hemisphere colors, and the haze color, through the OKLCH palette.
- **Props:** lamp glow turns on at dusk (a uniform). The plane flies only in daylight hours.

All the curves are data tables in the game (`park/tables.ts`), never constants in shaders.

---

## 6. Camera

### How far the world must extend under the orbiting ortho camera

Churn frames the board with `stage.frame(SIZE + 2)` (SIZE = 6), so `extent = 8`. The half-height at zoom 1 is `0.78·extent / min(1, aspect)`. The visible ground footprint is `W = 2·half·aspect / zoom` across and `H / sin(pitch)` deep, where `H = 2·half / zoom`. While the camera orbits, the ground needed is the disc that covers the footprint's half-diagonal:

| Aspect, pitch | Zoom 1 (default) | Zoom 0.5 (min) |
|---|---|---|
| 16:9 landscape, 44° | r ≈ 14.3 | r ≈ 28.6 |
| 16:9 landscape, 35° | r ≈ 15.6 | r ≈ 31.1 |
| 9:16 portrait, 44° | r ≈ 17.2 | r ≈ 34.3 |
| 9:16 portrait, 35° | r ≈ 20.4 | r ≈ 40.7 |

Units are board squares. Tall objects past the far edge also show: a height `h` reaches `h / tan(pitch)` further back.

**Plan in rings:**
- **Detail ring, r ≤ 20:** paths, pond, figures, benches.
- **Sparse ring, 20 to 34:** trees, lamps, a few walkers on their way in or out.
- **Wall ring, 34 to 42:** a dense instanced tree line, plus skyline facades whose tops show over it. This ring carries the billboards (section 7).
- **Ground disc to r = 48,** under haze.

Optionally raise the minimum zoom to about 0.7 while the backdrop is on. That cuts every number in the right-hand column by 30%.

Because the iso pitch never drops below 35 degrees, **the ortho view never sees the horizon**: no sky is needed in ortho, and the "background" is always ground.

### Hiding the edge and faking depth

- **World-radial haze, not camera fog.** three's `Fog` uses view depth (`vFogDepth = -mvPosition.z`). For an ortho camera parked at a fixed distance, that is a slab across the screen that rotates with the orbit. Instead, mix toward a haze color by distance from the board's center: `mix(color, uHaze, smoothstep(r0, r1, length(worldPos.xz)))`. It is one line in the backdrop's shaders, is camera independent, and works unchanged in perspective. Desaturate in the same mix to fake atmospheric depth. Since ortho has no foreshortening, this tint is the only depth cue for the backdrop.
- **Vignette in CSS.** A `radial-gradient` on an element over the canvas, with `pointer-events: none`, is composited by the browser and costs no WebGL fill. It adapts to dark mode through tokens.
- **Readability.** Lower the backdrop's contrast and saturation than the pieces (design-system tokens). Fade the backdrop's figures out as pitch approaches top-down: `uTopFade` from `stage.angles.pitch`, as Churn already does for glyphs.

### Perspective "look around" from the board's center

| Parameter | Recommendation | Why |
|---|---|---|
| Camera | A `PerspectiveCamera` at the board's center, at eye height (see the scale question below) | "Standing in the middle of the room" |
| FOV | Vertical 60° on landscape. On portrait, hold a **horizontal** FOV of about 75°: `vFov = 2·atan(tan(hFov / 2) / aspect)`, clamped ≤ 90°. Pinch or wheel narrows it to 35° to "look closer". | Hor+ framing keeps phones from feeling like a keyhole |
| Near / far | 0.05 / 160 | The board is under your feet; the skyline sits at about 100 |
| Rotation | Free yaw; pitch clamped −60° (looking down at the board) to +40°; drag with inertia; no translation | Translation would need collision and makes some people sick |
| Sky | One gradient dome (shader, one draw call) and the skyline ring | The horizon is visible here, unlike ortho |
| Transition | Animate a perspective camera from a very narrow FOV (~2°) far away, which looks nearly orthographic, to 60° at the eye. Keep the board's apparent size: `d = H / (2·tan(fov / 2))`. | A smooth ortho-to-perspective move, instead of a cut |
| Device orientation | Leave it out | iOS needs a permission prompt; drag is enough |

`Stage` is orthographic only. Its render.md lists "a camera rig for perspective scenes" under "Not here yet". Following extract-don't-design, build the look-around rig in Churn. `Stage` needs only one seam: render with a camera the game supplies (`setCamera(camera | null)`, where null means the stage's ortho camera). Its wake, hooks, clock, and frame policy all keep working.

---

## 7. Ad surfaces as 3D screens

### Drawing the creative

| Surface | Geometry | Texture | Shader |
|---|---|---|---|
| Billboard on a facade or frame | A quad, part of a billboard `InstancedLayer` | One layer of a `DataArrayTexture` (WebGL2 texture array) per creative, same size for all (1024×512) | Unlit, so the creative's colors are what the advertiser made; optional subtle scanline or glow |
| Banner behind the plane | A strip of 32 segments × 2 triangles | The same array, its own layer | Trails the plane along its loop (section 1), with a wave that grows toward the tail |
| Shirt print | The walker's torso front has UVs 0 to 1 | A smaller array (256×256 layers) | `aLook.x` = layer index; −1 = plain shirt |

A texture array beats a 2D atlas because mipmaps can't bleed between creatives, so no gutters are needed. Memory: 8 billboard creatives at 1024×512 RGBA8 with mips ≈ 22 MB. That is over the phone budget, so phones use 512×256 (≈ 5.6 MB). KTX2/Basis compression would quarter that, but it adds a transcoder (~200 KB), so defer it.

```glsl
// Banner: aU 0 at the tow line .. 1 at the tail; aV -0.5 .. 0.5 across.
float s = uPlaneS - uTowGap - aU * uBannerLength;            // metres along the flight loop
vec4 r = flightAt(s);                                          // xz position, xz tangent
float wave = sin(aU * 9.0 - uAmbientTime * 7.0) * 0.35 * aU;   // still at the rope, loose at the tail
vec3 normal = vec3(-r.w, 0.0, r.z);                            // horizontal, perpendicular to flight
vec3 world = vec3(r.x, uAltitude + aV * uBannerHeight, r.y) + normal * wave;
```

**Cross-origin creatives.** If creatives come from an ad server, the image must be served with CORS headers and loaded with `crossOrigin = "anonymous"`. Otherwise WebGL refuses to upload it, because a cross-origin image without CORS would taint the canvas (MDN). Fetching from any external ad service is a deploy-side decision that needs the user's go-ahead (Churn CLAUDE.md). Until then, creatives are local placeholder art.

**Design note:** Central Park itself has no billboards. Put them on the facades of the skyline ring (Central Park South and Fifth Avenue style), where they read as the city looking in. The plane's banner and the shirt prints carry the "in the park" ad moments.

### Measuring viewability

The industry yardstick is the IAB/MRC *Intrinsic In-Game Advertising Measurement Guidelines* 2.0 (August 2022):

| Criterion | IIG 2.0 recommendation |
|---|---|
| Pixels in view | ≥ 50% of the ad's pixels |
| Duration | 1 continuous second for display, 2 for video |
| Screen share | ≥ 1.5% of the screen, counting only the visible portion |
| Angle | ≤ 55° from facing on any measured axis (legibility already suffers at 50° on two axes at once) |
| Occlusion | Report obstructed impressions separately, including UI overlays; under 50% visible never counts; mirrored or reflected views are excluded |
| Sampling | Poll every 200 ms; 5 consecutive positives for display (or 3 of 5 within a second, disclosed) |

**Cheap analytic measurement.** Evaluate on the CPU every 200 ms, only for surfaces that could be on screen. Moving surfaces (banner, shirts) get their position from the TypeScript mirror of the closed-form function at the ambient time. No extra rendering is needed, so the measurement works even while the stage is idle and drawing 0 frames. A GPU method would force frames.

1. **Screen fraction.** Project the quad's 4 corners to NDC, clip the polygon to the screen square (Sutherland–Hodgman), and take the area with the shoelace formula, divided by 4 (the NDC square's area). For a perspective camera, clip against the near plane in clip space first, since corners behind the camera have `w < 0`.
2. **Facing.** `cosθ = n · toCamera`. In ortho, `toCamera` is the camera's backward axis, the same for every surface. A back-facing surface (`cosθ < 0`) counts as mirrored: excluded.
3. **Occlusion.** Sample a 4×4 grid of points on the visible part of the face.
   - **Scene:** ray-test each point toward the camera against a few occluder proxies: spheres for tree canopies, boxes for buildings and the plane. This is pure math, with no three `Raycaster` over meshes.
   - **HUD:** project each point to CSS pixels and test it against the HUD's rectangles, cached from `getBoundingClientRect` and refreshed on layout changes.
   - Visible fraction = unoccluded samples / 16.
4. **Time on screen.** A per-surface counter of consecutive passing polls. A viewable display impression is 5 in a row, and it requires `document.visibilityState === 'visible'` and a focused window.

```ts
// Pure geometry (world layer candidate). NDC in, fraction of the screen out.
export function screenFraction(ndc: readonly (readonly [number, number])[]): number {
  let poly = ndc.slice()
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]] as const) {
    const inside = (p: readonly [number, number]) => sign * p[axis] <= 1
    const out: (readonly [number, number])[] = []
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!
      if (inside(a)) out.push(a)
      if (inside(a) !== inside(b)) {
        const f = (sign - a[axis]) / (b[axis] - a[axis])
        out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])
      }
    }
    poly = out
  }
  let area = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!
    area += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(area) / 2 / 4
}
```

**Occlusion methods compared:**

| Method | Gives | Cost | Available | Verdict |
|---|---|---|---|---|
| **Proxy ray tests + HUD rectangles** | A visible fraction (16 samples) | ~microseconds per surface per poll | Everywhere | **Default** |
| Low-resolution ID buffer: render the scene at 128×72 with each ad in a unique flat color, read it back with `WebGLRenderer.readRenderTargetPixelsAsync` (r186: a PBO plus `fenceSync`, no stall) | Exact pixel coverage | One extra small pass per poll, and it **forces a frame** | WebGL2 | A dev and verification tool, used to check the analytic numbers on a dev page |
| Occlusion queries (`ANY_SAMPLES_PASSED[_CONSERVATIVE]`) | A boolean, one frame or more late | Low | WebGL2 raw GL only. **`WebGLRenderer` has no API for them**; in r186 `occlusionTest` exists only in the common (WebGPU) renderer. | No: a boolean can't give "50% of pixels" |

**Caveat:** self-measured numbers are not MRC-accredited. Selling these surfaces would go through an intrinsic in-game ad vendor and its measurement SDK, a business decision outside this doc. Building analytic measurement first is still worthwhile: it lets the game place and tune surfaces so they *can* meet the thresholds, and it costs almost nothing.

---

## 8. Culling, budgets, shadows, lighting

### Budget table (targets for the backdrop alone; verify on a dev page)

| Budget | Mid phone (2023 mid-range class, DPR cap 1.5) | Laptop iGPU (Intel UHD 620 / Iris Xe class, DPR cap 1.5 to 2) |
|---|---|---|
| Backdrop draw calls | ≤ 16 | ≤ 24 |
| Whole frame (board ≤ 30 + backdrop + FX) | ≤ 60 | ≤ 80 |
| Backdrop triangles | ≤ 50k | ≤ 120k |
| Animated instances | ≤ 96 | ≤ 256 |
| Backdrop texture memory | ≤ 8 MB | ≤ 24 MB |
| Transparent layers covering large areas | ≤ 2 (blob shadows, water) | ≤ 3 |
| Ambient frame rate | 15 (Calm) | 30 (Living) |
| CPU per ambient frame, JS outside the render call | ≤ 0.3 ms | ≤ 0.2 ms |
| GPU per frame, backdrop share | ≤ 6 ms | ≤ 4 ms |
| Viewability poll (5 Hz) | ≤ 0.1 ms | ≤ 0.1 ms |
| Added JS, gzipped | ≤ 15 KB | ≤ 15 KB |
| Still mode, idle | 0 frames | 0 frames |

Published guidance on mobile WebGL draw calls clusters at 150 to 200 for budget phones and 200 to 500 for mid to flagship. These targets sit far below that on purpose: the backdrop shares the frame with the game, and on phones **fill rate and overdraw, not draw calls, are the real limit**. The pixel ratio cap is the biggest lever (Churn's quality tiers already set it to 1, 1.5, or 2).

`Stage.renderMs` measures CPU submit time, not GPU time. GPU timing (`EXT_disjoint_timer_query_webgl2`) is missing or disabled on many mobile browsers, so measure the GPU by frame pacing at a forced rate on real devices.

**One way to spend the phone budget:**

| Draw | Tris | Draw | Tris |
|---|---|---|---|
| Ground disc + paths (vertex colors) | 3k | Walkers (48 × 220) | 10.6k |
| Pond water (shader) | 0.5k | Dogs (8 × 150) + leashes | 1.4k |
| Static props, merged (benches, lamps, rim) | 6k | Ducks (10 × 80) | 0.8k |
| Trees, instanced (90 × 120) | 10.8k | Rabbit, frisbee pair, plane | 1.2k |
| Skyline ring, merged | 2k | Banner (32 segments) | 0.1k |
| Billboards (texture array) | < 0.1k | Blob shadows (one quad each) | 0.2k |
| **13 to 15 draw calls** | | **≈ 37k triangles** | |

### Shadows

| Strategy | Cost | Verdict |
|---|---|---|
| Shadow maps (`DirectionalLight.castShadow`) | Re-renders casters from the light (≈ doubles their draw calls). PCF taps on every receiving fragment. A 2048² depth map, with a frustum stretched to cover r = 48 while the camera orbits, gives coarse texels. | No. Churn uses none today. |
| **Blob shadows**: an instanced soft disc under each figure, multiply-blended, depth writes off | 1 draw call. Positions come from the **same closed-form functions** (they share the route attributes). | **Yes**, for everything that moves |
| Baked into vertex colors or a small ground lightmap | 0 at run time | **Yes**, for trees, benches, buildings |
| `ShadowMesh` (planar projected, three addon) | One draw per caster | No: blobs are cheaper and softer |

### Lighting

Compute it inside the backdrop's own `ShaderMaterial`s rather than through three's light uniforms (`lights: false`, which is how `InstancedLayer` materials already work). The colors come from the same palette as Churn's `HemisphereLight` and `DirectionalLight`, so the backdrop matches the pieces:

```glsl
vec3 hemi = mix(uGround, uSky, normal.y * 0.5 + 0.5);              // the hemisphere term
float lambert = max(dot(normal, uSunDir), 0.0);
float toon = smoothstep(0.30, 0.34, lambert) * 0.6 + smoothstep(0.70, 0.74, lambert) * 0.4;  // 3 bands
vec3 color = albedo * (hemi + uSun * toon);
color = mix(color, uHaze, smoothstep(uHazeNear, uHazeFar, length(vWorld.xz)));  // world-radial haze
```

A three-step toon ramp in a few lines needs no `gradientMap` texture. The haze line doubles as the edge fade and the fake depth of field.

---

## 9. Recommended architecture for Baker

### The principle

"Extract, don't design": nothing enters the engine until a working game uses it. Churn is the first user of everything here, and Spellbox's planned overworld (NPC wander, ROADMAP.md) is the likely second. So: **build it in Churn, shaped for extraction.** Pure parts take time and a seed as arguments and import no Three.js. GLSL lives in string chunks next to the TypeScript mirror it must agree with.

### What goes where

| Module | Contents | Purity | Lives in now | Engine home when extracted |
|---|---|---|---|---|
| Ambient clock | `PausableClock` (section 1); `uAmbientTime` on `Stage.uniforms`; an epoch wrap | Browser | **Engine now** (`runtime/clock.ts` + `render/stage.ts`) | Already there. It fixes a real trap for any closed-form ambient motion, and Churn's existing idle sways are its first user. |
| Frame policy | Visibility, focus, idle and reduced-motion handling, which calls `setAmbient` and sets the ambient rate; Still / Calm / Living | Browser | **Engine now** (`runtime/frame-policy.ts`) | Already there. A small module beside `FixedLoop`'s unfocused throttle, which solves the same problem. |
| Camera seam | `Stage.setCamera(camera \| null)` | Browser | **Engine now** (one method) | Already there. The look-around rig itself stays in Churn. |
| Paths and routes | `resampleLoop`, the path graph, seeded random-walk routes, `routeAt(row, u)` (the TypeScript mirror of the GLSL) | Pure | Churn `src/client/park/paths.ts` | New `world` layer |
| Schedules and hashing | Loop periods on an epoch, trips per slot, `pcg` in TypeScript and GLSL, density by time of day | Pure | Churn `park/schedule.ts` | `world` (the hash could go to `math`) |
| Population | `populate(seed, park, tables)`, using the kernel's `sfc32` | Pure | Churn `park/populate.ts` | `world` |
| Viewability geometry | `screenFraction`, facing, proxy ray tests, sample grids, the consecutive-poll counter | Pure | Churn `park/viewability.ts` | `world` or `math` |
| Viewability probe | Reads the camera and HUD rectangles at 5 Hz and feeds the pure functions | Browser + three | Churn | `render` |
| GLSL chunk library | `routeAt`, `pcg`, the limb rig, toon + haze, hide-instance | GLSL strings | Churn `park/glsl.ts` | `render` (shader chunks consumed by `InstancedLayer` specs) |
| Data-texture helper | Pack `Float32Array` rows into an `RGBA32F` `DataTexture` | three | Churn | `render` |
| Steering (only if needed) | Seek, arrive, wander, separation, path following on `FixedStep` | Pure | Churn, only when a CPU simulation is required | `world` |
| **Game content** | Park layout, the path graph, families and their tables, figure geometry, ad slots and creatives, palette, time-of-day curves, settings copy | Game | **Churn, permanently** | Never: this is content |

### The proposed `world` layer

Add it when the second user arrives, not before. Its row would be:

| Layer | Pure? | May import layers | May import packages |
|---|---|---|---|
| `world` | yes | kernel (rng), math | (none) |

`render` would gain `world` in its import column so shader-chunk helpers can share constants with their TypeScript mirrors. The architecture test's `ALLOWED` and `PACKAGES` tables get the same row, decided in ARCHITECTURE.md first.

### Order of work (for Churn, when the backdrop is scheduled)

1. **Engine:** ambient clock + `uAmbientTime`, frame policy, `setCamera`. Verify in `dev/stage.html`: no teleport when ambient toggles during a burst; 0 frames idle in Still; 15 fps under Calm.
2. **Churn:** the ground disc, haze, CSS vignette, tree wall and skyline. Measure draw calls and triangles with `stage.drawn`.
3. Walkers on routes (route texture, limb rig, blob shadows), then ducks, the rabbit, dogs and leashes, the frisbee, the plane and banner.
4. Billboards and shirt prints with placeholder creatives, then the viewability probe, checked against an ID-buffer render on a dev page.
5. The look-around rig and the ortho-to-perspective transition.
6. Device pass: a mid phone and an iGPU laptop at each quality tier; record the measured numbers in the budget table.

### Open questions for the user

1. **Scale.** Is the board a giant lawn chess set (1 square ≈ 1 m, so people are about 1.7 squares tall and stand around it), or a table-top board on a park table with tiny pieces and giant passers-by? This changes every number in section 6 and the look-around eye height.
2. **Shared park or per-seat sides?** Churn's plan has a per-seat `SideEnvironment` (your half of the arena as a customizable backdrop). Is the park the default for both halves, a lobby-wide scene, or one theme among several?
3. **Ads.** Are real creatives and an ad vendor in scope, or is this placeholder art for now? Any external ad service is a deploy-time decision that needs your explicit go-ahead.
4. **Defaults.** Living on laptops, Calm on phones, Still under reduced motion: acceptable, or should the backdrop default to Still everywhere to keep the 0-frames-idle promise?

---

## Sources

- three.js r186.1 source, read locally in `node_modules/three` and on GitHub:
  - `src/objects/BatchedMesh.js` (`perObjectFrustumCulled`, `sortObjects`, per-instance culling in `onBeforeRender`): https://github.com/mrdoob/three.js/blob/r186/src/objects/BatchedMesh.js
  - `src/renderers/WebGLRenderer.js` (fallback loop without `WEBGL_multi_draw`; `readRenderTargetPixelsAsync` with `fenceSync`): https://github.com/mrdoob/three.js/blob/r186/src/renderers/WebGLRenderer.js
  - `src/objects/InstancedMesh.js` (`computeBoundingSphere`, `setMorphAt`): https://github.com/mrdoob/three.js/blob/r186/src/objects/InstancedMesh.js
  - `src/renderers/common/RenderList.js` (`occlusionTest`, WebGPU and common renderer only): https://github.com/mrdoob/three.js/blob/r186/src/renderers/common/RenderList.js
  - `src/renderers/shaders/ShaderChunk/fog_vertex.glsl.js` (`vFogDepth = -mvPosition.z`)
  - `src/renderers/webgl/WebGLTextures.js` (the `OES_texture_float_linear` check)
- three.js examples index (`webgl_instancing_morph`, `webgl_mesh_batch`, `webgl_shadowmesh`, `webgl_gpgpu_birds`, `webgpu_skinning_instancing`): https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/files.json
- three.js manual, shadows (fake blob shadows): https://threejs.org/manual/#en/shadows
- Instanced skinning in three.js:
  - https://discourse.threejs.org/t/animated-instanced-skinned-meshes-gltf/41958?page=2
  - https://dev.to/sagacheng/using-instancedskinnedmesh-in-threejs-enabling-the-rendering-of-hundreds-of-3d-characters-on-screen-simultaneously-15gm
- three-vat (no license stated): https://github.com/manthrax/three-vat
- SideFX, Vertex Animation Textures for crowds: https://www.sidefx.com/learn/talks/vertex-animation-textures-for-crowds/
- WEBGL_multi_draw support:
  - https://caniuse.com/mdn-api_webgl_multi_draw
  - https://web3dsurvey.com/webgl/extensions/WEBGL_multi_draw
- MDN:
  - `requestAnimationFrame` (paused in background tabs): https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame
  - `WebGLQuery`: https://developer.mozilla.org/en-US/docs/Web/API/WebGLQuery
  - Page Visibility API: https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API
  - Cross-domain textures in WebGL: https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/Tutorial/Using_textures_in_WebGL#cross-domain_textures
- recast-navigation-js (MIT; packages; Crowd): https://github.com/isaac-mason/recast-navigation-js. npm: https://www.npmjs.com/package/@recast-navigation/core. Measured: https://unpkg.com/@recast-navigation/wasm@0.43.1/dist/
- three-pathfinding (MIT): https://github.com/donmccurdy/three-pathfinding, https://www.npmjs.com/package/three-pathfinding
- yuka: https://www.npmjs.com/package/yuka
- Rapier: https://www.npmjs.com/package/@dimforge/rapier3d. Measured: https://unpkg.com/@dimforge/rapier3d@0.21.0/
- Jolt: https://www.npmjs.com/package/jolt-physics. Measured: https://unpkg.com/jolt-physics@1.1.0/dist/
- cannon-es: https://www.npmjs.com/package/cannon-es
- Craig Reynolds, *Steering Behaviors for Autonomous Characters* (GDC 1999):
  - https://www.red3d.com/cwr/steer/
  - https://ics-websites.science.uu.nl/docs/vakken/mcrws/papers_new/Reynolds%20-%201999%20-%20Steering%20behaviors%20for%20autonomous%20characters.pdf
- Red Blob Games, introduction to A*: https://www.redblobgames.com/pathfinding/a-star/introduction.html
- Jarzynski and Olano, *Hash Functions for GPU Rendering*, JCGT 2020 (PCG hash): https://jcgt.org/published/0009/03/02/
- Frisbee aerodynamics:
  - Hummel's group at UC Davis: https://research.engineering.ucdavis.edu/biosport/?p=87
  - frispy model defaults: https://frispy.readthedocs.io/en/latest/autoapi/frispy/index.html
- IAB/MRC Intrinsic In-Game Advertising Measurement Guidelines 2.0 (Aug 2022): https://www.iab.com/wp-content/uploads/2022/08/In-Game-Advertising-Measurment-Guidelines_08.31.2022.pdf. Summary of thresholds and polling: https://ppc.land/field-of-view/
- Mobile WebGL draw-call guidance:
  - https://abratabia.com/mobile-browser-performance/reducing-draw-calls.php
  - Arm GPU Best Practices Developer Guide: https://developer.arm.com/community/arm-community-blogs/b/mobile-graphics-and-gaming-blog/posts/arm-mali-best-practices
- Local: Baker `docs/ARCHITECTURE.md`, `docs/modules/render.md`, `docs/ROADMAP.md`, `src/render/stage.ts`, `src/render/instanced-layer.ts`, `src/runtime/loop.ts`, `src/runtime/clock.ts`, `src/kernel/rng.ts`. Churn `docs/ARCHITECTURE.md` ("Rendering plan", "Performance budgets"), `src/client/scene/stage.ts`, `src/client/graphics.ts`, `src/client/main.ts`.
