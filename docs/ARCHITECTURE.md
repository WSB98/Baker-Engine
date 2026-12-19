# Baker Engine Architecture

Baker Engine is a web game engine in TypeScript. Games are built on it, and it is built out of those games: every module here was extracted from a working game (Churn, Spellbox) rather than designed ahead of one. It runs in the browser on the open web stack (TypeScript, Three.js, Lit, Web Audio), deploys anywhere static files go, and can be wrapped for desktop (Electron) later.

This doc is the source of truth for how the engine is shaped: locked decisions, layers and their rules, the contracts between them, budgets, verification gates, and status. Keep it true: update it when a milestone lands or a decision changes. Plans and milestones are in [`ROADMAP.md`](./ROADMAP.md); where each file came from is in [`PROVENANCE.md`](./PROVENANCE.md); each layer's full reference is in [`modules/`](./modules/).

## Status (2026-11-18)

- **Wave Dash, the second consumer: growing the engine overnight, 2026-11-18.** New, all additive:
  - deterministic trig (`math/dtrig.ts`);
  - swept-box collision and the character slide move (`physics/brush.ts`, `trace.ts`, `move.ts`);
  - the `input` layer;
  - the render layer's post pass (`render/post.ts`, and `Stage.setPipeline`).
  - One fix, at 03:50: a box closer than the trace epsilon to a face could creep through it (`modules/physics.md`, Stopping distance). Churn uses only `physics/flight`, which the fix doesn't touch.
  - Details are in the decisions log. Gates after all four, and after the fix: Baker typecheck clean and 148 tests; Churn typecheck clean and 481 tests. The post pass was seen in headless Chrome and on a real GPU (RTX 3080, 144 fps, about 1.5 to 1.9 ms of render either way).


- **Pacing and frame attribution: done, 2026-10-20** (Churn's visual and performance pass, Phase 0 steps 1 to 3 and Phase 1).
  - The Stage paces every rate as a whole divisor of the display's measured refresh (`runtime/pacing.ts`).
  - Its clock holds each frame's timestamp, every frame carries a reason (`wake(until, why)`, `stage.why`), and the camera moves before the frame hooks.
  - `warm(object)` compiles shaders off the frame. It renders through any `CameraRig`, so Churn's `SeatRig` runs on it.
  - The Profiler gained `mark` and `report`, and the park reports per-system scopes and event marks.
  - A new suite, `test/loops.test.ts`, checks animation cycles for seams and pops by bisection. Five known defects are recorded as expected failures, to flip when fixed: the hop chain's cut, route corners, the frisbee's handover, Bun's heading snap and the idle-to-hop pop.
  - **Phase 3, the same day: the seams and the boards' flicker are fixed.**
    - The hop chain crossfades its cuts, `Route` headings turn through corners, and the frisbee is caught and thrown at one height. Bun turns in the crouch, and its idle life fades in and out of a run. The five expected failures are now plain tests.
    - Billboard frames stand back from their faces and are pushed back in depth. Measured in Churn: the rooftop boards had their frames showing through 7 to 11% of the ad on average across 40 jittered views, up to 99% of it in the worst frame (the blinking). Now none, even at a near plane of 0.25.
    - The profiler reports marks as events a second.
  - **Phase 3's second part, the same day: the park's construction and motion.**
    - **The great tree:** it had shown only its root flare. Never shaken, its sway was `0 * sin(Infinity)`, a NaN that emptied the crown's pose; now it stands whole.
    - **Boards and the plane:** board rigs (legs leaning with each board, rooftop catwalks), the plane's bank and speed, and the banner read right from behind.
    - **Walkers:** a planted gait, and growing in at the gates.
    - **Smaller fixes:** shadows on the paths and in the fog, the bench's backrest, eased leaf falls, and settling before Still.
    - **Ink:** closed round hard edges (`aInk`, `smoothInk`).
    - Measured in Churn at 144 Hz: frames steady at 6.9 to 7.3 ms, about 1 to 1.5 ms of CPU. The whole park costs about 0.3 ms of submit time, and no one group more than 0.1 ms.
    - **The uncapped drop, pinned the same evening (`runtime/pacing.ts`, `due`).**
      - **Measured:** each state of the day was rebuilt from git into scratch copies and run side by side, uncapped (vsync off), on the real GPU, the same way. The morning's code ran at about 1,100 to 1,230 fps (the morning's "2,000" was a different setup). After Phase 1 it ran at about 610 to 950. Phase 3 changed nothing measurable.
      - **The cause:** the Stage checked "has half a refresh passed?" even when its target was every refresh. That only ever skipped a frame whose callback came early after a late one: it dropped real frames, and with vsync off, about a third of them.
      - **Fixed:** every refresh is always due. Uncapped, about 1,720 to 1,840 fps, faster than the morning's. Pacing at 144 Hz is unchanged: High 143.7 fps at 6.9 to 7.3 ms, Mid an even 72, Low an even 28.8.
  - **Churn now runs on this Stage.** Measured in Churn on a real GPU at 144 Hz: the idle living park went from 28.7 fps to 143.8 at High (72 even at Mid, 28.8 even at Low), and the park's first frame went from 0.7 s to under 0.1 s.

- **The world layers: a baseline.** Four new layers built at the user's direction for living backdrops with in-world ads: `nav` (pure: path graphs, A*, routes, the hop cycle, flights), `art` (the toon look, rigs, Bun the Dutch rabbit, crowd folk), `world` (crowds, spawning, the backdrop clock, the ad atlas, ad sources, viewability, 3D screens) and `scenes` (Central Park). `Stage.setLook` adds a perspective look-around camera. 51 tests, two new dev pages (`dev/park.html`, `dev/rabbit.html`), all seen in a real browser.
- **First consumer: Churn.** Churn links the engine (`file:../Baker-Engine`) and loads `scenes` on demand behind its board, with a Backdrop setting (Off, Still, Living) and look-around (the L key). Churn's typecheck, 431 tests and sim stayed green. The rest of M1 (Churn's own copies replaced by engine imports) hasn't started. Packaging and deploy: `guides/using-baker-in-a-game.md`.

- **M0, the repo and the basics: done.** Six layers, 1,870 lines of source, 37 tests, three typecheck projects, an architecture test, one dev page.
  - Extracted from Churn (commit `f379a80`): the kernel (RNG, hash, draft, the game contract and replay), the OKLCH color math, the Stage, the instanced-layer primitive (new, distilled from five Churn layers), picking, the store, settings persistence, the audio synth, and the screenshot tool.
  - Extracted from Spellbox (commit `ece72ad`): the fixed-step loop, the profiler, and the pixel-art authoring format (now decoding to palette indices).
  - New: easing and the tween primitive, the frame clock, the generic `Mixer`.
  - Verified in a real browser (`dev/stage.html`): three layers in 3 draw calls, picking a click onto the floor, a ring-mode burst frozen mid-animation, the top-down view, and the idle budget (0 frames while idle, 0 while the clock is frozen).
- **Not yet a consumer.** No game imports Baker Engine yet; Churn and Spellbox still run on their own copies. Switching Churn over is milestone M1 (ROADMAP.md).
- **Git:** a public repository at https://github.com/WSB98/Baker-Engine, MIT-licensed. No tags yet, so Churn still links the folder.

## Locked decisions

| Area | Decision | Why |
|---|---|---|
| Origin | **Extract, don't design.** A module enters the engine from a working game, keeps its tests, and the game moves onto it. An abstraction with one user stays in its game. | Engines designed ahead of their games guess the wrong seams. Every Baker module has already shipped in something. |
| Rules | Game rules are a pure, deterministic reducer: `apply(state, actor, intent) -> { state, events } | refusal`, with a per-viewer `view(state, viewer)`. Randomness is a seeded RNG stored in the state. | The same rules run in a Web Worker, a server Durable Object, Vitest, and a headless sim. Replays, saves, desync checks and server-side verification come free. Proven in Churn. |
| Saves | The intent log is the save: `{ version, init, log }`. | One format for saves, replays, bug repros and determinism tests. |
| Rendering | **Three.js only**, `WebGLRenderer`, orthographic camera. 2D is a fixed top-down camera; pixel art will be a preset on the same renderer, not a second renderer. | One GPU stack to learn and optimize. A renderer interface over Canvas 2D and WebGL would keep two backends equal forever, which is where small engines stall. Three is affordable: the full stage dev page is 141 KB gzipped. |
| Frames | **Render on demand.** The stage renders while something animates and sleeps otherwise; a fixed-step loop is opt-in for continuously simulated games. | A turn-based or menu screen should cost zero GPU at rest. Measured: 0 frames while idle. |
| Batching | `InstancedLayer` is the batching primitive: one draw call per family of similar things, animated on the GPU from attributes. | Churn wrote this five times by hand (markers, bars, shots, effects, auras). It is the future sprite batcher too. |
| Color | Authored in OKLCH, converted at the edge to linear RGB (shaders) and CSS (UI) from one palette object. | Perceptually even palettes; the canvas and the HTML never drift (Spellbox's two hand-synced token files did). |
| UI | Lit 3 web components over the canvas (no UI kit extracted yet). | No virtual DOM fighting the render loop; CSS custom properties theme through shadow DOM. |
| Sound | Synthesized live from recipes; no audio files for effects. | Zero asset bytes, infinite variation, no license risk. Music is separate and licensed per track. |
| Package | **One package**, `baker-engine`, layered folders with subpath exports (`baker-engine/kernel`, `/render`, ...) and enforced import rules. Games consume TypeScript source through Vite; there is no build step for the engine. | Splitting into npm packages earns its keep when an outside consumer needs versioned builds. Until then it is ceremony, and a folder move later. |
| Dependencies | Runtime peers: `three`, `lit`. Nothing else without a recorded reason here. | Every dependency is a liability to update, audit and ship. |
| License | **MIT**, open source, public at https://github.com/WSB98/Baker-Engine. | The owner's call (2026-10-20). Every vendored source is permissive and credited in PROVENANCE.md. |

## Layers

```mermaid
flowchart BT
  kernel[kernel<br/>pure: rules contract, rng, replay]
  math[math<br/>pure: easing, tweens, color]
  pixel[pixel<br/>pure: pixel-art format]
  runtime[runtime<br/>browser: clock, loop, store, settings, profiler]
  render[render<br/>Three.js: stage, instanced layers, picking]
  audio[audio<br/>Web Audio: synth, recipes, mixer]
  input[input<br/>browser: keys, mouse, gamepad to actions]
  math --> pixel
  runtime --> input
  math --> input
  input --> game
  math --> runtime
  runtime --> render
  math --> render
  runtime --> audio
  math --> audio
  kernel --> game[a game]
  render --> game
  audio --> game
  pixel --> game
```

Arrows point from a layer to the layers that may use it. Each layer may import exactly the layers in its "May import layers" column (and itself), and only the packages listed:

| Layer | Pure? | May import layers | May import packages | Reference |
|---|---|---|---|---|
| `kernel` | yes | (none) | (none) | [modules/kernel.md](./modules/kernel.md) |
| `math` | yes | (none) | (none) | [modules/math.md](./modules/math.md) |
| `pixel` | yes | math | (none) | [modules/pixel.md](./modules/pixel.md) |
| `runtime` | no (browser) | math | `lit` (types) | [modules/runtime.md](./modules/runtime.md) |
| `render` | no (browser) | runtime, math | `three` | [modules/render.md](./modules/render.md) |
| `audio` | no (browser) | runtime, math | (none) | [modules/audio.md](./modules/audio.md) |
| `input` | no (browser) | runtime, math | (none) | [modules/input.md](./modules/input.md) |
| `nav` | yes | math | (none) | [modules/nav.md](./modules/nav.md) |
| `physics` | yes | math | (none) | [modules/physics.md](./modules/physics.md) |
| `play` | yes | physics, nav, math | (none) | [modules/play.md](./modules/play.md) |
| `art` | no (Three.js) | nav, math | `three` | [modules/art.md](./modules/art.md) |
| `world` | no (browser) | art, nav, physics, render, runtime, math, kernel | `three` | [modules/world.md](./modules/world.md) |
| `scenes` | no (browser) | world, art, nav, physics, render, runtime, math, kernel | `three` | [modules/scenes.md](./modules/scenes.md) |
| `fx` | no (browser) | render, runtime, math | `three` | [modules/fx.md](./modules/fx.md) |
| `terrain` | yes | (none) | (none) | [modules/terrain.md](./modules/terrain.md) |
| `icons` | yes, but `lit.ts` | (none) | `lit` (`lit.ts` only) | [modules/icons.md](./modules/icons.md) |

**Pure** means: no DOM, no timers, no `Math.random`, no `Date`, no `performance`. A pure layer runs unchanged in a Worker, a Durable Object, Node and Vitest.

**How it is enforced**, two ways, both in `npm run typecheck` and `npm test`:
1. `test/architecture.test.ts` parses every import in `src/` (static, re-export, dynamic and side-effect) and fails on an import of a layer outside the importer's column, a package a layer may not use, or ambient time and randomness in a pure layer. (Checked against a planted violation on 2026-10-15: it caught all three.)
2. `tsconfig.pure.json` compiles the pure layers with no DOM library and no ambient types, so `window` or `setTimeout` there is a type error before any test runs.

A new layer is a row in the table above and in the architecture test's `ALLOWED` and `PACKAGES` tables, decided here first.

## Module map

```
src/
  kernel/                PURE. The contract every game's rules implement.
    rng.ts               sfc32 seeded RNG whose state lives in game state; roll, pickWeighted, shuffle
    hash.ts              stateHash: FNV-1a over JSON, the determinism check
    draft.ts             draft(): a private mutable deep copy for one reducer call
    game.ts              GameRules (create, apply, view, version), Applied, SaveFile, LogEntry, replay()
  math/                  PURE. Small numeric helpers anyone may use.
    ease.ts              easing curves (outBack for a chosen overshoot), the Tween primitive (start + seconds on any clock), nearestAngle
    color.ts             OKLCH -> linear RGB and CSS; palette -> CSS custom properties
    dtrig.ts             dsin, dcos, datan, datan2, wrapAngle: bit-identical on every JS engine, for sims a server re-runs
    hex.ts               hex grids: axial coordinates, rings, spirals, odd-r offset rows and grid indices
  pixel/                 PURE. Pixel art as data.
    format.ts            glyph rows <-> IndexedImage (Uint8Array palette indices); Spellbox's geometry form
  runtime/               BROWSER, no renderer.
    clock.ts             FrameClock: the presentation clock, freezable; holds a frame's timestamp while a loop runs
    loop.ts              FixedStep (pure accumulator) and FixedLoop (requestAnimationFrame shell)
    pacing.ts            divisor, cadence, RefreshMeter: frame rates as whole divisors of the measured refresh
    store.ts             Store<S> and StoreController (Lit)
    persisted.ts         Persisted<T>: validated settings in localStorage; pick, defined
    profiler.ts          Profiler: scope timers, counters, percentiles, budgets, DevTools tracks, marks, a compact report
    assets.ts            Assets: a game's files by id, each read once (the desktop seam)
    storage.ts           TextStore, browserStore, memoryStore: text kept between visits (the desktop seam)
    worker.ts            requester, respond: one request, one reply, over a worker (the desktop seam)
    limits.ts            panelLimits, panelHeight: a UI panel's heights from the window and what is docked round it
    clips.ts             IdleClips, idleAllowed, flipStrip: a small picture's idle clips on one timer, played as a flip book
  render/                THREE.JS.
    stage.ts             Stage: renderer, ortho camera, render on demand paced to the refresh, frame reasons (why),
                         warm (shaders off the frame), views, orbit, zoom, shift, camera rigs (CameraRig), hooks, capture,
                         pipelines (setPipeline)
    post.ts              PostPipeline: low internal resolution upscaled crisp, outlines from depth, fog, tone mapping,
                         vignette, grain, posterize with Bayer dither; one extra draw
    screen-reflections.ts ScreenReflections, screenRayGlsl: a frame split so a surface reflects what is on screen; the
                         canvas blitted into textures of its own, no extra draw
    instanced-layer.ts   InstancedLayer: one draw call per family; sync and ring modes
    picking.ts           rayAt, pickGround
    cutaway.ts           cutawayHeight, isCutAway, cutawayGlsl: cut what stands between a close camera and its focus
                         as a section (no dither); clearBoom: a spring-arm boom kept out of buildings
    painter.ts           Painter, offscreenRenderer, webglPainter: one offscreen renderer for pictures in the UI, jobs queued
    look.ts              LookRig: a perspective look-around camera a Stage can render through (setLook)
    seat.ts              SeatRig: a perspective seat at a board (orbit, tilt, lean, eased), framed inside a UI's insets
    surfaces.ts          SURFACE_GLSL: brick, stone, plaster, wood, roofing drawn from world position, fading by screen size
    relief.ts            RELIEF_GLSL: each surface's shape as a normal, and its light over a toon material's bands
    blend.ts             Level blending: dithered fades between detail levels per object (fadeByObject, setFade) and per
                         instance (setInstanceFade, InstanceFades), LevelFade and BlendLOD by size on screen, LEVEL_MORPH_GLSL
    strategy-rig.ts      StrategyRig: a perspective strategy camera, pitch and pace by distance, zoom to cursor, slide and
                         coast, follow on a spring, kept above the land
    strategy-controls.ts attachStrategyControls: wheel, grab or slide, turn, keys at the rig's pace
  nav/                   PURE. Where things go and how they move.
    graph.ts             PathGraph, adjacency, nearestNode, findPath (A*)
    route.ts             Route (a polyline by distance travelled), ellipseLoop
    motion.ts            hopPose (keyframe tables), flight (a thrown arc)
    heap.ts              Heap: a binary min-heap for A* over large grids
    walkgrid.ts          WalkGrid, walkGridOf: where people walk in a place, read from its triangles; walkways;
                         walkGridData and walkGridFrom, a grid as arrays to and from a worker
    walkway.ts           Walkway, sagAt: a deck and its sag, apart so building decks doesn't load the grid
    roads.ts             roadNetwork, roadLinks, roadField: roads between sites over a heightfield, bridges, cart routes
    steer.ts             Crowd, Steerer: walkers stepping aside or waiting for each other, a bounded give over a closed form
    track.ts             RaceTrack: a closed race track from a seed over a game's ground, start grid, checkpoints, edges
    laps.ts              Laps: lap and checkpoint timing and standings from the distance each racer covers round a loop
    racer.ts             Racer, racingLine, speedProfile, racerStyles: computer racers following a racing line
  physics/               PURE. Things that move and hit.
    contact.ts           contactOf, resolve: capsules and discs with mass on the ground plane, one impulse with spin and friction
    vehicle.ts           stepVehicle, collideVehicles: an arcade vehicle with grip, drift, a boost on stamina, a body with weight
    flight.ts            bakeFlight, sampleFlight: a throw simulated once, played back from samples
    brush.ts             Plane, Brush (convex, axial bevels), boxBrush, prismBrush, brushFaces for rendering
    trace.ts             CollisionWorld: box traces through brushes on a uniform grid; TRACE_EPSILON; touching is inside
    move.ts              clipVelocity, slideMove, stepSlideMove, groundTrace, fits: the Quake-lineage character slide
    cloth.ts             Lattice, CLOTH: capes as 4 by 4 lattices, Verlet with tethers, stepped on a fixed step
    wake.ts              WakeTrail, cuspOf, wakeStrips: Kelvin wakes laid along the path a hull sailed
  play/                  PURE. How actors touch, hit and affect each other.
    react.ts             Reaction: a hit's shake, hop, sway, stagger with a recovery curve, flinch
    effects.ts           Effects: timed status effects as modifiers on an actor's stats, stacking and capped
    items.ts             Held, Pickups, dealItem: items as rows behind one use interface, held, dealt, picked up
    throws.ts            Throws, aimThrow: things thrown on arcs, led onto moving targets, swept between steps
    strike.ts            strikeTargets: a reach strike's arc to one side, who it lands on and which way it pushes
    spawners.ts          Spawners: places that act now and then on whoever comes near (a crowd that throws)
    events.ts            EventStream: a ring of interaction events the sim writes and sound, dust and the HUD read
    dice.ts              rollD20, check, contest, chanceOf, band: dice and checks from a game's rand, with exact odds
    turns.ts             rollInitiative, Economy, Rounds: an order, a turn's action, bonus, reaction and movement
    carry.ts             Carry, crossing: a thing held, loose or flying, and who can reach for it as it passes
    field.ts             Field: zones by who may enter and whom they keep; moves stopped at their edge
    utility.ts           decide, utilityOf: an NPC's choice by weighted considerations, a little seeded noise
    beats.ts             Beats: a ruling decided at once, played back as a timeline of beats
  art/                   THREE.JS. Characters built in code.
    toon.ts              toonLook, toon(): the house toon surface and its ink outline, with GLSL hooks
    rig.ts               assemble, ellipsoid, Rig, hinge: many pieces, one geometry, posed by part
    rabbit.ts            Bun, the Dutch rabbit; idlePose; coats
    crowd.ts             crowdArt: people, dogs, ducks for instanced crowds, animated in the vertex shader
    figure.ts            figures: a plan, a build and colours by role, at four levels of detail; template, bake
    cast.ts              Cast: every figure in view in one BatchedMesh draw, posed in the vertex shader, faded in, out and between levels; Actor
    limbs.ts             limbsOf, frameOf: the pose's arms, legs and upper body on the CPU, as the shader works them out
    cape.ts              capePieces, CAPE_VERTEX, capeMotion, pushCape: capes that swing, blow and keep off the limbs
  world/                 BROWSER. Living backdrops and in-world ads.
    backdrop.ts          BackdropClock, Liveliness
    crowd.ts             Crowd, member
    spawner.ts           Spawner, pedestrians, walk, seeded roll helpers
    hopper.ts            Hopper: a rabbit's sit-and-hop life
    ads.ts               AdAtlas, AdSource, fillFrom, Viewability, IAB thresholds
    house.ts             HOUSE and BRANDS creatives painted in code; houseAds, parkBrands
    screens.ts           Billboards, brandedBoxes, screenMaterial
    capes.ts             Capes: the nearest capes simulated as cloth, stepped up to the clock and handed to the cast
    wake-field.ts        WakeField: hulls' wakes drawn into a texture over the near water, for the water's shader
    heightmesh.ts        createHeightMesh: land as quadtree tiles whose vertices slide between levels (CDLOD), skirted, cut
                         under the sea; HEIGHT_MORPH for the game's own material; LandField
  scenes/                BROWSER. Ready-made worlds around a play area.
    central-park.ts      CentralPark
    props.ts             trees, lamps, benches, the plane, paths, grass, water, windows, blob shadows
  audio/                 WEB AUDIO.
    recipe.ts            the recipe model (tone, noise, FM, strike layers), scale(), materials
    modal.ts             renderStrike: modal synthesis of struck resonators
    engine.ts            AudioEngine: buses, limiter, room reverb, voice cap, layer rendering
    mixer.ts             Mixer<S>: a game's sound table, settings, unlock, lookahead, throttles
    radio.ts             Radio: a game's music over decks (files or synthesis), crossfades, holds, hotkeys
    music/               baker-engine/audio/music: songs as data, played by synthesis (its own subpath)
      notation.ts        Song, Part, Section; arrange: text patterns to timed notes; pure
      kit.ts             createKit: 34 voices and 30 drums from oscillators and noise, no samples
      player.ts          createMix, liveDesk, createDeck: the mix and a radio Deck, scheduled on the audio clock
      analysis.ts        rub, tuneShape, endsOpen: numbers about a song's writing; pure
  input/                 BROWSER. Actions from keys, mouse, wheel and gamepad.
    binding.ts           Binding (key, mouse, wheel, pad, padAxis), ActionMap, bindingLabel
    state.ts             InputState: the DOM-free state machine; held, latched presses, axis, stick, look, rebind
    input.ts             Input: InputState wired to the page; pointer lock, gamepad polling, isTextEntry
  icons/                 PURE but lit.ts. Game icons (game-icons.net, CC BY 3.0) as path data; a game extracts its own.
    icon.ts              IconId, IconSet, iconPath, iconSvg: an icon is one path on the 512 grid
    authors.ts           ICON_AUTHORS (license per author), LEFT_OUT, creditsOf, creditLine
    pack.ts              packIcons, unpackIcons, pathOfSvg, findIcons, idsIn: the packed set's format
    lit.ts               baker-engine/icons/lit: iconTemplate, iconPathTemplate
    game-icons.pack.gz   all 4,168 icons, 2.74 MB; read by tools/icons.ts and dev/icons.html, never by a game
dev/                     dev pages that exercise layers in a real browser (index.html links them)
test/                    Vitest: architecture, kernel (with the tally fixture game), math, dtrig, pixel, runtime, render, post,
                         audio, input, physics, collision, nav, world, loops
tools/shot.ts            headless Chrome driver: steps, evals, screenshots
tools/icons.ts           the icon set: pack and verify from a download, find, extract a game's picks
tools/png.ts             PNG read and write, and image comparison, for visual regression (baker-engine/tools/png)
```

## Contracts

### Game rules (kernel)

```ts
interface GameRules<Init, State, Actor, Intent, Event, Reason, Viewer, View> {
  readonly version: number
  create(init: Init): State
  apply(state: State, actor: Actor, intent: Intent): Applied<State, Event, Reason>
  view(state: State, viewer: Viewer): View
}
type Applied<S, E, R> = { ok: true; state: S; events: readonly E[] } | { ok: false; reason: R }
interface SaveFile<Init, Actor, Intent> { version: number; init: Init; log: readonly [Actor, Intent][] }
replay(rules, save): State   // throws on a version mismatch or a refused entry, naming it
```

Invariants every game keeps (tested for Churn and for the `tally` fixture):
- `apply` never throws on bad input and never mutates its input. A refusal is a value.
- State is plain JSON data: no classes, Maps, functions, or `undefined` holes. It must cross `postMessage` and a database unchanged.
- All randomness is the seeded RNG inside the state. Time enters only as intents from the host (Churn's `tick` and `advance`).
- `view` hides what the viewer may not see, the RNG state always.
- Events are public: anything in an event may be shown to every viewer.

### Presentation

- The client never re-derives rules. It renders the latest view and animates the events the reducer returned (Churn's presenter contract: the view is the truth, animate toward it, events add flourishes).
- Everything that animates reads one `FrameClock`, through `stage.now()` on the CPU and `stage.uniforms.uTime` on the GPU. Freezing the clock pins every animation at once.
- The stage renders on demand. Anything that changes the scene calls `stage.wake(until)`; layers do it for you.

### Rendering (render)

- A `Stage` owns the renderer, scene, camera and loop. Its options take the game's look (background, view, limits); nothing game-specific is built in.
- Draw families of things through `InstancedLayer`: `sync(items)` for things that mirror state, `emit(item, seconds)` for fire-and-forget effects animated on the GPU from the built-in `aSpan` attribute.

### Sound (audio)

- A game defines a sound table `{ name: (rand, ...params) => Recipe }` and plays through one `Mixer`. Parameters are type-checked against each recipe.

## Performance budgets

| Budget | Target | Measured (2026-10-15) |
|---|---|---|
| Idle GPU | 0 frames rendered when nothing changes | 0 frames over 1.5 s idle; 0 while frozen with ambient on |
| Draw calls | one per `InstancedLayer`, whatever its instance count | 3 layers, 3 calls, 1,912 triangles (`dev/stage.html`) |
| Bundle | a Three.js page with the render and audio layers under 160 KB gzipped | 141 KB (`dev/stage.html`, Vite build) |
| Pure layers | no allocation-heavy work per frame; `draft` is a JSON round trip, so measure before using it at 60 Hz on large state | not yet measured outside Churn |

## Verification gates

Done is decided by these, not by judgment:
1. `npm run typecheck`: three projects clean (browser, pure layers with no DOM, Node-side tests and tools).
2. `npm test`: every suite green, including the architecture test.
3. **Seen in a real browser** for anything visual or audible: the dev page that exercises it, checked by a person or by an agent through the preview browser or `tools/shot.ts`. If that wasn't possible, say so.
4. **A consumer still passes its own gates** when an engine change affects it (M1 onward): Churn's typecheck, tests and `npm run sim`.

## Decisions log

- **2026-12-18 (`art`: arms a game poses; the cast's row is ten texels).** Ensonya's marsh session
  seats skiff rowers in `ride` with both hands on a pair of oar handles or a crank's grips, moved each
  frame. Nothing could keep a hand there: a hold is one pose, a clip a fixed motion shared by every
  figure, and `ride` left the arms straight, so a raise alone missed an oar's handle by up to 0.28 m and
  a crank's grip by 0.14 m (the marsh's measure: 33 px at the street band's nearest). Approved by
  Ensonya's lead under the owner's standing leave for animation changes, after the wade's commit.
  Decided:
  - **The arms, not an elbow for `ride` alone.** Raise and elbow keep a hand in a plane through its
    shoulder; a crank across the boat or oar handles wider than the shoulders are off it, and the turn
    in reaches them. So a posed arm is the whole arm (`Actor.posed`, each arm `ArmReach`: raise, turn
    in, elbow), the game's in any act that leaves the arms free, and it serves a cart's reins, a
    windlass or a pump the same way.
  - **`reachTo`, `handAt` undone, works it out** from a world point: the place, heading and scale,
    the hips' sink and the upper body's bend, lean and turn taken off, then `reachFor`, the left hand
    mirrored. A game working the body's frame out itself would miss by the bend and the sink.
  - **The row's tenth texel, read only where the arms are free.** Each arm's elbow plus 1 (0 for an
    arm left to the act, the scheme the hands' state already uses) and its turn in; the raise rides in
    texel 2 where `armR` and `armL` do. The lead and I first had a flag in texel 8's w, but the shader
    reads texel 8 only while walking or fading, so the flag would have cost every figure a fetch; the
    zero elbow is its own flag. A posed arm takes no walk's swing or bend, so the hand stays on the
    point; a thing held in that hand still takes it over.
  - **Tests:** `test/posed.test.ts` (both hands, two builds, seated, walking, turned and scaled: the
    grip within 1 cm of the point over a stroke in reach, against a straight arm's best of 33 cm; out
    of reach reached toward; nothing posed or an act owning the arms leaves the limbs exactly as they
    were; a posed arm keeps no swing); the interpreter holds shader and CPU equal over six posed cases;
    `test/cast.test.ts` reads the tenth texel and the raises.
  - **Cost:** none measured. Ensonya built with the cast as committed and as changed, the same held
    frame walking and seated: byte-identical. A held street view at Taer Torrek, 200 GPU-finished
    frames, three runs, median: desktop 1.3 to 1.7 ms before, 1.2 to 1.4 after, 1.2 to 1.9 with every
    figure in view posed (68); phone 1.5 to 1.7 before, 1.5 after, 1.5 to 1.6 all posed (67). Memory,
    16 bytes a figure: 14.4 KB on Ensonya's desktop tier (899 figures), 5.7 KB on its phone tier (356).
  - **Changed:** the row is ten texels (nine); texel 2's raises are a posed arm's where one is given.
    Added: `Actor.posed`, `Gait.posed`, `PosedArms`, `ArmReach`, `reachTo`.

- **2026-12-18 (`GroundCover` draws only what grows: a change to an export's behaviour, asked
  first).** The owner, through Ensonya RTS's lead: "Yes, with all gates". `GroundCover` drew every
  slot of its windows, an empty one at no size, so Ensonya's desktop cover was 183,528 triangles in
  every street view however little grew. Now each slot's piece is kept on the CPU (16 floats) and,
  after an update that wrote a tile, the live ones are copied in slot order to the front of the
  instance attributes, `instanceCount` the live count, as `TallGrass` does. Its constructor, options,
  hook and `update` are unchanged. What changed: `stats.plants`, `stones` and `triangles` count the
  pieces drawn, not every slot, and `stats.slots` (an addition) counts the slots; a draw with nothing
  live is skipped. Slot order keeps the frame byte-identical: Ensonya's held street views hash the
  same before and after, the cover alone and whole, on both tiers, and `test/ground-cover.test.ts`
  holds the packed pieces to every slot's less those that do not grow, in order. Ensonya's desktop
  street views draw 2,040 to 6,288 cover triangles now (its `docs/ARCHITECTURE.md` decisions log).
  Churn and Wave Dash do not use it; all four repositories' gates were run (`docs/modules/art.md`,
  Ground cover).
- **2026-12-18 (`world/kits.ts` gains a building kit: additions).** Ensonya RTS's owner asked for its
  market streets at the street band to stand up to a reference of timber-framed townhouses up close.
  Added beside the ship's kits: `onFace` (a point on a wall in its own axes), `proud`, `casement`,
  `shutters`, `doorIron`, `pentRoof`, `dormer`, `roofCourses` (stepped, ragged tile and slate courses
  with baked butt shading), `ridgeRoll` and `stackTop`, and their types `OnFace`, `CasementSizes`,
  `DormerSizes`, `RoofSlope` and `Courses`. Each piece leaves its back out, which a wall hides, and
  knows no culture: a game chooses the pieces and colours. Ensonya's street level uses them at two
  levels, a street level and a hero level for the nearest buildings (desktop mean 468 and 2,771
  triangles a house). No export changed; Churn and Wave Dash import none of it, and all four
  repositories' gates were run (`docs/modules/world.md`, Materials and building kits).
- **2026-12-18, the night (wading, and TallGrass drawing only what grows).** For Ensonya RTS's
  central marsh: people on foot wading its roads.
  - **Fords were tried and dropped.** An optional `RoadSpec.shallows` (roads through shallow ground,
    no bridge) took a march in Ensonya across water, against its battle rule; its lead chose to keep
    the rule and the bridge, so `nav/roads.ts` is as committed.
  - **`art`: wading (`Actor.wade`, `gaitLeg`'s optional `wade`; a change to the cast, under the
    owner's standing leave for animation changes, on the animation session's checklist).** Knees
    lifted through each swing, up to 0.35 m at a stroll, scaled by the pace so nothing standing,
    sitting, lying or rising lifts; nothing in the stance, so the planted foot and `gaitDrop` are
    untouched and neither foot is ever lower. It takes the row's last free slots' first (texel 8's
    z), fetched only for a figure on the move; the CPU twins (`gaitLeg`, `limbsOf`) match the shader
    in `test/limbs.test.ts`. With no one wading the frame is byte-identical (Ensonya's animation lab,
    walking and running, against a build serving the committed cast, gait and limbs). Its cost,
    Taer Torrek's street band held, 200 frames each finished by a 1-pixel read, median ms, two
    rounds: desktop 31.1 and 31.0 before, 35.3 and 32.5 after, 39.4 and 32.2 with every figure
    forced to wade; phone 20.7 and 16.3, 16.9 and 17.9, 17.7 and 19.8. Within run-to-run noise (the
    first desktop round ran beside other work).
  - **`art/tall-grass.ts` draws only live clumps (a change, the owner's "Yes, with all gates").**
    Each draw keeps every slot on the CPU and packs the live ones, in slot order, to the front of
    its attributes with `instanceCount` the live count; none live, no draw call. The same clumps in
    the same order, so the same frame: Ensonya's marsh held, desktop and phone, byte-identical, the
    triangles 449,145 to 244,093 and 75,548 to 39,903; at Taer Torrek's market 338,956 to 106,516
    and 35 draws to 33. `stats.clumps` now counts the live, and `stats.slots` is new. No other
    caller.
  - Docs: `docs/modules/art.md` (Gait, Tall grass). Gates: Baker typecheck clean and 638 tests in
    55 files; Churn 481, Wave Dash 173 and Ensonya 1380 pass with them.

- **2026-12-18, the night (`world/rowing.ts`: an addition).** For Ensonya RTS's marsh skiffs, rowed
  with a pair of sculls or turned by the owner's "crank rower": `oar` (a kit), `strokeAt` (a
  sculler's stroke as a closed form of its phase) and the crank (`crankPin`, `crankGrip`,
  `crankOar`, `crank`), where an oar pinned to the crank passes through a swivelling sleeve on its
  thole, so one turn digs the blade in, pulls it aft, lifts it and brings it forward. A file of its
  own, not `kits.ts`, while the building kit's hunks there were in flight (the lead); it may move in
  beside the hull later. No export changed. Docs: `docs/modules/world.md` (Rowing); tests
  `test/rowing.test.ts` (6). Gates: Baker typecheck clean and 646 tests before the animation
  session's posed arms went in alongside; Churn 481, Wave Dash 173 and Ensonya 1387 pass with it.

- **2026-12-18 (`tools/shot.ts` draws on the GPU by default).** The owner: "Yes, GPU by default".
  Every shot ran headless Chrome on SwiftShader, which draws WebGL on the CPU; with several sessions
  taking shots of pages that draw every refresh, one run of Ensonya's map at a near band held its
  GPU process at 9.6 to 14 cores of a 20-thread machine and the machine at 91 to 100% (Ensonya's
  `night.local/2026-12-18/perf.md`). Now Chrome draws on the GPU (`--use-angle=d3d11` on Windows,
  `--enable-gpu`, `--ignore-gpu-blocklist`); `--swiftshader` is the old way, as an opt-in. A run first
  asks which renderer WebGL gets, and with none or a software one starts Chrome again on SwiftShader
  and prints one line saying so. The command line is otherwise unchanged (`docs/modules/tools.md`).
- **2026-12-18 (a ring emit that need not keep the stage awake: an addition).** Ensonya RTS's owner
  capped its idle near-zoom drawing at about 60 frames a second ("Yes, cap at 72", at 144 Hz), Baker's
  ambient rate. Its bow spray emits drops through `Bursts` every frame a ship sails near the view, and
  each `InstancedLayer.emit` woke the stage to the drop's end, so the stage stayed busy and drew at the
  display's full rate whatever the ambient rate. `emit(item, seconds, at, { keepAwake: false })` asks
  for one frame instead (`wake(0)`, which from inside a frame hook asks for none), and the item plays on
  the frames the stage draws anyway; `Bursts.emit` passes the option through. Optional and off by
  default: every existing caller behaves as before (`test/render.test.ts`, `test/fx.test.ts`). Gates:
  Baker, Churn, Wave Dash and Ensonya.
- **2026-12-18 (`render` gains `relief.ts`: an addition).** Ensonya RTS's owner asked for surface
  detail that "interacts with lighting", against a Stolen Realm street (Ensonya's street session,
  step 2). The surfaces drew courses and joints as colour only. `RELIEF_GLSL` gives each surface a
  height and its slope from the same cell the colour finds (`surfaceRelief`), and `reliefLit` lays
  its light over a toon material's bands: brighter where the relief faces the light or sky more
  squarely than the face, darker where less. Why in the shader and not a baked atlas: a tile would
  repeat and could not follow the patterns' per-wall offsets, per-course wander and per-block tones,
  and it would be a second copy of every pattern to keep in step; the atlas stays a phone fallback
  that was not needed. Why over the bands and not a new normal for the terminator: a toon terminator
  is a step, so a tilt well inside it changes nothing, and moving the bands would move silhouettes.
  `toon()`, `SURFACE_GLSL` and `SURFACES` are unchanged; a test holds the relief's course cells to the
  colour's. Measured in Ensonya with GPU timer queries at 1280 by 800 on an RTX 3080: +0.02 to +0.10
  ms a frame on its desktop tier, +0.01 to +0.05 on its phone tier, no draw call, no triangle.

- **2026-12-18 (wetlands and tall grass: additions).** Ensonya RTS's owner asked for the middle of
  its map to be marsh: tall grass and shallow water, the grass rolling under gusts as stalks rather
  than moving like water.
  - **`terrain`: `sea.wetlands`, optional.** A `Wetland` names a class and a band, `deepest` below
    and `highest` above the water line; a sample of that class keeps its height within the band
    instead of being held under water or lifted to a beach, and land beside it is lifted only by
    the share of beach its wetland weight leaves. Unset or empty, every height is as it was: a test
    pins four specs' hashes taken before the change (plain, rained and slumped, dug and carved,
    ramped). Later the same day, for Ensonya's causeways: where a `ramp`'s way runs over a wetland
    the band's top rises to the way, so a level bank across a marsh stands; only when wetlands are
    named.
  - **`art/tall-grass.ts`, new.** `TallGrass` is ground cover's tile rings with clumps of narrow
    blades, reeds carrying a plume, and optional far rings of simpler clumps in a second draw. Each
    stalk bends as a spring in closed form under the travelling gust field (`GUST_GLSL`): it lags
    the gust at its root by its stiffness, overshoots as it passes, and recovers, with no state
    kept, so any frame rate shows the same field (`leanOf` is the CPU twin of `LEAN_GLSL`).
  - No export changed; Churn and Wave Dash import neither. Gates: Baker typecheck clean and 621
    tests in 53 files; Churn 481, Wave Dash 173 and Ensonya 1372 pass with them
    (`docs/modules/terrain.md`, Wetlands; `art.md`, Tall grass).

- **2026-12-17 (`fx`: fading lights and sleeping houses; additions).** Ensonya RTS's owner asked for
  lights that fade in and out at their own pace rather than snap, and for a town's homes to go dark
  through the night, at no real cost in frame time.
  - **Additions to `fx/switching.ts`, the same in TypeScript and GLSL.** `lightLevel` is `lightOn`
    with each change a fade of the light's own length (`Fading`, `FADING`: in over 0.5 to 3 s, out
    over 1 to 6 s); a share that moves fades the lights it passes, from its rate, with no state kept.
    `houseSeedAt` and `houseDice` give a seed whose first die is its house's. `lightAwake` puts a
    house to bed when the share of houses up falls below its die, its rooms one after another.
    `shareByHour` is a curve by the hour round midnight, with its slope. `fadeGlsl` carries the same
    sums for a shader.
  - **On the existing `DistantLights`: optional `fading` and `sleeping`, `setKinds`' optional
    `rates`, and `setAwake(share, rate)`.** They let the points fade and sleep as the glass they
    stand for does. Passed by Ensonya's lead as an addition, with no owner ruling, because they are
    off by default and every current caller is unchanged. A test holds that: with neither option set,
    the sha-256 of the vertex shader (plain and with a game's dimming) and the fragment shader, and
    the uniform names, equal those recorded before the change. `sleeping` without `fading` throws.
  - **Cost.** Measured in Ensonya at Taer Torrek at midnight (RTX 3080, 1280 by 800), the same page
    with the shaders swapped against the old switching, alternating: no difference above the noise
    (strategic 4.4 against 4.2 ms a frame, street 7.27 against 7.33; GPU timer medians 1.0 against
    2.2 ms and 3.05 against 3.17). Draw calls unchanged. About 30 more shader operations on each
    glowing vertex and point.
  - **Scope and gates.** Additions to `fx/switching.ts` and `fx/index.ts`; the options above on
    `fx/lights.ts`. 8 new tests in `test/fx.test.ts` (21 in the file). Docs:
    `docs/modules/fx.md`. Gates on the shared tree: Baker's typecheck clean and 593 of 594 tests (the
    icons tool test timed out under load, 10 of 10 alone); Churn's typecheck clean and 477 of 481
    (four timed out under load, each file passing alone); Wave Dash's typecheck clean and 173 of
    173. Neither imports `fx`.

- **2026-12-17 (`render/cutaway.ts`: a section cut and a camera boom; additions).** The owner asked
  how Ensonya hides what stands in a close camera's view. Its street band cut a dithered hole: a cone
  round the line to the target, plus everything within 0.85 of the way from the lens. The fixed Bayer
  rim showed on walls as columns of dots, and the hole took whole facades that hid nothing. Panning
  could also carry the camera through walls.
  - **The cut.** The cut is now a height over the ground plan, inside a wedge from the lens to the
    focus. It sits under the line to a figure's head, at most a storey near the focus and a kerb near
    the lens, and rises smoothly at the wedge's sides and as its strength falls. So walls are sliced
    from the roofs down, with no dither and nothing sorted.
  - **Click and frame agree.** The same test runs in JavaScript (`cutawayHeight`, `isCutAway`) and in
    GLSL (`cutawayGlsl`), so a click and the frame agree exactly.
  - **The boom.** `clearBoom` is a spring-arm boom: from the focus out, it stops at the first building
    after leaving the focus's own.
  - **Scope.** Nothing Baker had changed: one new module and its exports in `render/index.ts`. Tests:
    `test/cutaway.test.ts`. Docs: `docs/modules/render.md`.

- **2026-12-17 (`art`: `rise`, act 22, a get-up of its own).** The Sports Ball session asked for a real
  get-up: a tackled player standing again is the most visible change in a match, and `fall` to `none`
  was only the 0.25 s crossfade. Approved by Ensonya's lead under the owner's standing leave for
  animation changes, on the crossfade's terms. Decided:
  - **As a person gets up, worked from the hips over planted feet.** A first cut rocked the whole
    body up about the feet, and the lead's review caught it mid-way as a stiff plank tilting up from
    the heels. Now: knees drawn up, sitting up with the seat down and the hands beside it, the chest
    over the knees, up over the feet into a crouch, standing. The branch places the hips on a path
    seen from the feet and solves the rest: the turn about the feet (`lie`) is the hips' angle from
    them, the sink brings the hips to them, the legs are a two-bone reach to the ankles (`JOINT.ankle`,
    an addition, the 0.1 `frameOf` already used), and the bend at the hips holds the trunk at its own
    angle against the turn. No new texel, no new uniform, one branch of the act chain.
  - **The lead's own check, the seat on the ground while `lie` is past 45 degrees, cannot hold** once
    the feet are planted under the turn's pivot: `lie` is then the hips' angle from the feet, and a
    seat on the ground keeps it near 90 degrees until the hips rise. The test holds what it was for
    instead: the seat on the ground while the trunk leans back past 45 degrees, the body's middle
    within 30 cm of the feet once the seat is up (no plank), the feet planted within 3 cm, and no limb
    under the ground.
  - **It folds further than any act on the feet:** the knees to 2.31 rad and the hips (legs and bend)
    to 2.63, where a body would curl its back too; the joint-range test gives `rise` those limits.
  - **Ends as `none` exactly** from `RISE_SECONDS` (1.2 s, exported), so a game going on to `none` or
    `idle` has nothing to ease; it starts flat on the back, and the change from `fall` eases the
    fallen's variant arms and knees in.
  - **Changed:** `ACTS` gains `rise` (appended; no index moved); `ActPose` gains `lie`, the CPU copy of
    the shader's turn about the feet (`fall` and `rise`), held equal to it by the shader interpreter.
    A hand-built `ActPose` needs it.
  - **Tests:** the interpreter holds CPU and shader equal over `rise` at four points and `fall` to
    `rise` and `rise` to `idle` mid-fade; the body check above, every 0.01 s; joints within range;
    every pair of the 23 acts eases from one to the other.
  - **Cost:** none measured. A held street view at Taer Torrek, two builds (the cast with and without
    the branch), 200 frames each finished on the GPU, three runs, median: desktop 2.1 to 2.5 ms
    without, 1.8 to 2.2 with, 1.9 to 2.0 with every figure forced mid-rise and mid-fade; phone 1.4 to
    1.9 without, 1.3 to 2.3 with, 1.3 all rising. A figure not rising draws the same pixels.
  - **Known:** in the deepest crouch a robe's hem splays to a point by the knees; the hem cloth's, not
    the pose's, left for the cloth.

- **2026-12-17 (`art`: a change of act eases in; the cast's row is nine texels).** Ensonya's Sports
  Ball session saw a change of act snap in one frame (a goalie into its guard, the fallen to idle, a
  throw ending a carry) and proposed a crossfade in the cast. The owner's standing leave for animation
  changes covers it (the entry below), relayed by Ensonya's lead, on the same terms: every consumer's
  gates. The reference is `docs/modules/art.md`, after the act list. Decided:
  - **The cast sees the change, not the game.** `Cast` keeps each actor's act as it writes the row
    and, when it changes, the act before, that act's own beat (so a fallen figure rises from where it
    lay) and the stage time. No game says anything; a held clock (`sync` without a `dt`) snaps.
  - **A ninth texel, not a packed float.** Packing the old act and the time into the spare float lost
    the act to the time's fraction and ran out of exact integers in about 1.5 hours; texel 4's `w`
    holds the time as plain seconds and the ninth texel the act before and its beat.
  - **The act chain is a function** (`actPose`, GLSL `inout` outputs), called a second time only
    within `ACT_FADE` (0.25 s, smoothstep, every pair). Every number it sets mixes, the body's turn and
    the hips' sink included; the walk, the hands and the hook come after the mix.
  - **Changed:** the row is nine texels (eight); `Gait` may give `was` (`ActFade`), which
    `limbsOf`, `actPoseOf` and `handAt` mix the same way; new `Cast.actFadeOf`, `ACT_FADE`. A
    `Limbs` built by hand needs `sink` (the hips' drop, which `handAt` now takes off). Readers of
    `uRows` by the texture's width are unaffected; Ensonya's are.
  - **Cost:** 16 bytes a figure (Ensonya's street cast 112.4 to 126.4 KB on the desktop tier, 44.5 to
    50.1 KB on the phone tier), one compare a vertex, the chain twice for a figure's vertices while it
    fades. Frame time at Ensonya's Taer Torrek street band, two builds in the same minutes: within
    run-to-run noise on both tiers, every figure forced mid-fade too. A figure that keeps its act draws
    the same pixels as before.
  - **Gates:** Baker's typecheck and tests (the shader interpreter holds the CPU copy equal mid-fade;
    every pair of acts eases from one pose to the other, each joint between); Ensonya's typecheck,
    tests and doc-check; Churn's typecheck and tests; Wave Dash's typecheck. Tests that timed out
    under the machine's load passed alone.

- **2026-12-17 (`play`: turns, dice and a carried thing; additions).** For Ensonya RTS's Sports
  Ball, its owner's campaign sport (a 5e encounter played as a match), built general so any NPC can
  interact by turns the same way. The design is `docs/research/2026-12-17-sports-framework.md`; the
  reference is `docs/modules/play.md`, "Turns, dice and the things a rule hands about". Six new files,
  nothing Baker had changed: `dice.ts` (dice, checks, contests, exact odds, outcome bands), `turns.ts`
  (initiative, the action economy, rounds), `carry.ts` (a thing held, loose or flying, and who can
  reach for it along its flight), `field.ts` (zones by who may enter and whom they keep), `utility.ts`
  (an NPC's weighted choice) and `beats.ts` (a ruling played back as a timeline). Decided:
  - **Randomness comes in as `rand`,** not `kernel`'s RNG: `play` may not import `kernel`, and a
    game's rules hand in a function over the RNG they hold, a mini game a `math` `stream`.
  - **No action language.** A sport's action table (ranges, abilities, what a win does) stays a typed
    row in the game, which composes the pieces itself: one user so far. It moves into Baker when a
    second turn-based game wants the same rows.
  - **Exact odds, not sampling,** for a bot: twenty faces and four hundred pairs are cheaper than a
    simulation and the same every run.
  - Tests: `test/play-turns.test.ts` (20 with the architecture test). Churn's and Wave Dash's gates
    pass; neither imports `play`.

- **2026-12-17 (`art`: a gait by pace and a hands layer; the cast's row and pose changed).** The
  owner found Ensonya's fleeing sprint rough, the legs apart, and asked for adaptive animation, a
  spellbook as a thing at the belt, and `equip` that puts away only what it must. Their leave,
  relayed by Ensonya's lead session: Baker's existing exports may change (rig, figure, limbs, crowd)
  provided Baker's, Churn's, Wave Dash's and Ensonya's gates pass. The research is
  `docs/research/2026-12-17-animation-foundation.md`; the reference is `docs/modules/art.md`, "Gait"
  and "Hands". Decided:
  - **The pose stays parametric in the vertex shader.** No skeleton, no skinning, no clip textures:
    thousands of figures in one draw stay free on the CPU frame to frame. Layers sit over it as
    functions of the row and the stage clock.
  - **A stride is pace, not swing** (`gait.ts`): 0.6 a brisk walk, exactly as before, 0.9 a run, 1.4
    a sprint, the run's and sprint's legs fitted to published joint angles. The sprint drew a hip
    swing of 1.4 radians before.
  - **Items twice, swapped on the GPU** (`FigurePiece.item`, `ITEM_SHOW`): a carried thing is baked
    in hand and on its socket, and the shader shows one by the hands' state at the clip's contact.
    The other copy costs its vertices; Ensonya keeps none at its far level.
  - **Two-bone IK per figure's own arm frame** (`Actor.reach`), so motions are authored once on the
    reference body and every build reaches its own hip.
  - **Arm motion is `art`'s; what an item does is `play`'s.** The cart race's `play` layer (items,
    throws, strikes) tells the hands what to play; `art` cannot import `play`, and a game joins the
    two through its own item row.
  - **Changed:** the row is eight texels (six), `Actor` has `hands` and `reach`, `limbsOf` takes the
    clips and a `Gait` may give `hands` and `reach`, the cape and hem hooks rebuild the legs from the
    gait and the arms' swing from each arm's share (`looseR`, `looseL`). Every consumer's gates pass.

- **2026-12-17 (a new pure layer, `play`; contact with mass; the vehicle and racers changed).** The
  owner played Ensonya's cart race and found it "a little rough and rigid": a touch of a rail
  stopped a cart dead, and the rival racers never reacted to being hit. Their leave, relayed by
  Ensonya's lead session: Baker's existing exports may change for racing and interaction, provided
  Baker's, Churn's, Wave Dash's and Ensonya's gates all pass. The design, with a survey of what makes
  arcade contact and items feel good (principles only, nothing copied), is
  `docs/research/2026-12-17-interaction-foundation.md`.
  - **`physics/contact.ts` (new):** planar bodies with mass and inertia, capsules and discs, one
    impulse at the contact point with its angular part and Coulomb friction; a wall is a body of
    infinite mass.
  - **`physics/vehicle.ts` (changed):** the body is a capsule with `mass` and walls and vehicles go
    through `contact.ts`, so a glance costs little speed and turns the vehicle along the wall; `spin`
    from hits; a quick pull-away after a hard hit (`recover*`). `scrape` is gone (it took 12% a step
    of contact). `collideVehicles` takes one tuning or one each and writes its `hits`. `vehicleBody`
    and `setVehicleBody` are exported for a game's own contacts.
  - **`nav/track.ts` (a fix):** `nearest` with a hint searched only near it, so a body moved far
    in one step (a reset, a teleport) got the window's nearest point and `contact` found an edge
    that wasn't there. It now searches the whole loop when the window's best is at its edge or more
    than a road's width away. Test: `racing.test.ts`, a hint left far behind.
  - **`nav/racer.ts` (changed):** a temperament in `RacerStyle` (`nerve`, `temper`, `guard`),
    `bumped` and `after` (a grudge), `RacerCar.half`. `racerStyles` draws three more numbers a racer,
    so a seed deals a different field than before.
  - **`play` (a new layer, pure; may import `physics`, `nav`, `math`):** how actors touch, hit and
    affect each other. Effects, items and strikes are rules about actors, not motion, so not
    `physics`; they need `physics` and `nav`, so not `math` or `kernel`. First `react.ts`
    (`Reaction`: shake, hop, sway, stagger with a recovery curve, flinch) and `events.ts`
    (`EventStream`), then `effects.ts`, `items.ts`, `throws.ts`, `strike.ts` and `spawners.ts`
    (Ensonya's cabbages, lance, oats and throwing crowd are rows and small uses on them). Its row is in the layer
    table above and in `test/architecture.test.ts`; `tsconfig.pure.json` compiles it without the DOM.
  - Measured on Ensonya's cart (Baker's tests hold them): a 15 degree graze keeps 95% of the speed, a
    60 degree hit is back to 80% of top speed in 0.5 s, a dead-straight one in 1.2 s. Churn's and Wave
    Dash's gates pass; neither imports the changed exports.

- **2026-12-17 (racing: `nav` track, laps and racers, `physics` vehicle; additions).** For Ensonya
  RTS's cart race (its `docs/OUTLINE.md` section 21), built general from the start, as `nav` and
  the world layers were, because the owner asked for the race's systems to improve the engine and
  Wave Dash is the second racer in line. New modules only, nothing existing changed: `nav/track.ts`
  (`RaceTrack`), `nav/laps.ts` (`Laps`), `nav/racer.ts` (`Racer`, `racingLine`, `speedProfile`,
  `racerStyles`) and `physics/vehicle.ts` (`stepVehicle`, `collideVehicles`), each pure and
  deterministic (`dtrig`, `stream`), so a server can re-run a race. `nav` may not import `physics`,
  so the racer's controls and the vehicle's match field for field rather than by one type.
  Not a new layer: the pieces sit where their kind already lives. Wave Dash could adopt `Laps` for
  its gates and splits and `Racer`'s pursuit and field spread for its bots (noted in each doc, not
  done). Tests: `test/racing.test.ts`, 21 (a field of five computer racers finishes three laps on
  12 seeds, never more than 5 cm over an edge, the same race twice).

- **2026-12-18 (`audio/music` gains a bagpipe's chanter: an addition).** For Ensonya RTS's Skirl
  (its `docs/research/2026-12-15-code-music.md`, section 23). `pipes` is a voice: a narrow pulse
  through two nasal peaks, one level whatever the note's mark, no vibrato, each note held to its
  end and overlapping the next, three chanters a few cents apart or one with `thin`. Gracenotes
  are the song's to write, as short notes on a fine grid; the drones are the `drone` voice.
  34 voices and 30 drums. Nothing Baker had changed: one name added to `Voice`. Not verified:
  measured in Ensonya's lab, never heard by its author; in equal temperament, where a real
  chanter is tuned to its drones.

- **2026-12-17 (`audio/music` gains a fuzz bass: an addition).** For Ensonya RTS's March of
  Embers, where the owner asked for a grungy high-gain bass line in place of a chant (its
  `docs/research/2026-12-15-code-music.md`, section 22). `grind` is a voice: `pick`'s plucked
  string into a hard clip with the low end kept clean beside it, an accent that barks, a ghost
  that is damped, `1'+5'` power chords, a `1>2` slide and a `sweep` that opens its filter.
  28 voices and 29 drums. Nothing Baker had changed: one name added to `Voice`. Not verified:
  measured in Ensonya's lab (level with `pick` where the two play together), never heard by its
  author.

- **2026-12-17 (a walkway with a width: an addition).** Ensonya's humpback bridge is 4.3 m wide,
  but a `Walkway` was its line, one cell wide, so its walkers went single file and met head on.
  `Walkway` gains an optional `width`: the grid lays every cell whose middle lies within half of it
  of the line as the walkway's too (`walkgrid.ts` `cellsAcross`), at the deck's height square across;
  a route still crosses it end to end. Unset, nothing changes. Churn and Wave Dash use no walkways;
  their gates were run (481 and 173 passed). `docs/modules/nav.md`; test in `test/walkgrid.test.ts`.

- **2026-12-17 (wakes that bend with the course: two additions).** Ensonya RTS's ships drew their
  wakes as three straight lines turned about the hull, so a turning ship swung the whole wake round
  with it. Added: `physics/wake.ts` (`WakeTrail`, a ring of where the bow has been; `cuspOf` and
  `wakeStrips`, Kelvin's arms at 19.47 degrees laid from each moment's cusp waves moving on at their
  group velocity, so a turn bends the arms and a stopped hull's wake spreads and fades; pure, 0.026
  ms a frame for 8 trails of 18 moments in Node) and `world/wake-field.ts` (`WakeField`, the strips
  drawn once a frame, added together, into a half-float texture over the water near the camera; the
  game's shader samples it once a pixel). The texture replaced a first version that walked every
  trail's segments in the water's fragment shader: 0.2 to 0.6 ms of GPU at 2252 by 1689, against
  0.034 ms for the field's pass. No export changed; Churn and Wave Dash do not import either, and
  their gates were run (`docs/modules/physics.md`, wake.ts; `world.md`, Wake field).
- **2026-12-17 (building kits and materials: additions).** Ensonya RTS's owner asked for its ships
  to be built from reusable pieces in the engine, so a warship and a ferry come from the same parts.
  Added: `art/solid.ts` (`Solid`, `vec`: triangles gathered into one geometry with position, normal,
  colour, a surface code and two wind floats, moved from Ensonya's `kit/solid.ts`, which now
  re-exports it), `world/materials.ts` (`BuildMaterial`, `paint`, `tinted`, `MATERIALS`: a wooden
  ship's colours and surfaces) and `world/kits.ts` (hull planking, `Hull` from a ship's lines with
  its deck, wale and beam ends, castles and rudder; rigging, `rope` and `shrouds` with ratlines and
  chain plates; deck fittings, `cask`, `crate`, `hatch`, `anchor`, `lantern`). Ensonya's cog is now
  built from them with the same triangles (2,058 near, 234 far), its vertices within 0.0009 units of
  where they were. No export changed; Churn and Wave Dash import none of it, and all four
  repositories' gates were run (`docs/modules/art.md`, Solid; `world.md`, Materials and building
  kits).

- **2026-12-16 (`audio/music`: a finished note leaves the graph, and the deck watches the audio
  thread; a fix inside the module, no export changed).** Ensonya's owner reported the radio
  turning "really crunchy" after about ten minutes, cleared by a pause. Measured on a live deck
  over five tracks: no clipped, NaN or denormal sample, peaks of -1.5 dBFS at most, notes handed
  over 330 ms ahead until the dropouts began, a steady 64 ms of output latency; and 6,411
  dropouts that lost 128 s of sound, all but three of them in the two guitar pieces, the first
  60 s into the first. The cause: a note
  that had ended was still rendered. Chrome puts a chain to sleep after its source stops only
  where every node has one input (2,000 finished one-oscillator notes cost 0 to 1 ms for 2 s of
  sound; with two oscillators into one gain, 450 to 800 ms), and 16 of the 24 voices probed mix
  several sources into a node. Such notes stayed until the garbage collector took their nodes,
  and a pause cleared it by unplugging the run's wiring. The fix, in `kit.ts`: every note and hit
  is built into a gate of its own, which shuts 0.25 s after its last source stops and is unplugged
  as the next note is made; every source's `stop` goes through `until`, held by a test. The
  fail-safe, in `player.ts`: a deck that sees its audio clock lose 0.1 s against the wall clock
  within 2 s moves its next notes to fresh wiring at the next bar line, at most once in 8 s, and
  the old wiring rings out for 4 s before it is unplugged. After: the same five tracks, 928 s, no
  dropout, the audio clock within 10 ms of the wall clock throughout, the same peaks, and the
  fail-safe never called; every voice's finished notes cost nothing; three laps of one song cost
  the same each lap (193, 197, 199 ms a second of sound); Thaw renders to the levels it had (peak
  -2.13, mean -17.97 dBFS). The fail-safe, forced by loading the audio thread with other work,
  moved the notes at the next bar line with no hole in the level across it (-17.3 dBFS over the
  6.5 s around it, -17.4 over the clean stretch before). `Kit`, `createDeck` and every other
  export are as they were. Gates: typecheck clean, 452 tests in 43 files (15 in
  `test/music.test.ts`); Ensonya 1106, Churn 481 and Wave Dash 173 pass with it. Not verified:
  nobody has heard it, the runs were in Chromium only, and on a bare page with the same deck, not
  over a long game session. Ensonya's `docs/research/2026-12-15-code-music.md`, section 15, has
  the tables.

- **2026-12-16 (`audio/music` gains two places for a meter to listen: additions).** For Ensonya
  RTS's music lab, which now plays a song with live meters on each stem (its
  `docs/research/2026-12-15-code-music.md`, section 14). `Mix.meter` is the mix after the limiter
  and its trim and before the level: what an offline render measures, whatever the volume.
  `DeckOptions.tap` is handed each run's stems by part name, with `drums` for the kit: the dry
  sound as it leaves its strip. Nothing that existed changed: a deck made without `tap` builds
  the same graph, and `createMix` is the only maker of a `Mix`. Found on the way and written
  beside `HEADROOM`: the browser's limiter adds 1.4 dB of its own at these settings, which the
  trim takes back, so the bus passes a quiet sound unchanged (a 1 kHz sine, 0.03 dB down). Gates:
  typecheck clean, 451 tests in 43 files; Churn 481 and Wave Dash 173 pass with it; Ensonya's lab
  rendered Thaw to the levels recorded before (peak -2.1, mean -18.0 dBFS) with the meter on the
  mix agreeing with the buffer to 0.0000 dB.

- **2026-12-16 (`icons`, a new layer: an addition).** game-icons.net's library (4,168 icons, CC BY
  3.0, two authors CC0) packed as one gzipped text file of path data, `src/icons/game-icons.pack.gz`
  (2.74 MB), with a small pure API (`iconPath`, `iconSvg`, credits) and Lit templates on their own
  subpath, `baker-engine/icons/lit`. A game never imports the pack: `tools/icons.ts extract` copies
  the icons quoted in the game's own table into a module of its own, with their credits, so the game
  ships only what it uses (a median icon is 616 bytes gzipped). Extracted from Wave Dash's
  `tools/icons.ts` (the same copy step, its picks in the script) and Spellbox's catalog browser (now
  `dev/icons.html`); its first user is Ensonya RTS. The folder `various-artists` (2 icons) is left
  out: it names no author, so CC BY attribution would be impossible. No dependency added: gzip is
  read by Node's `zlib` and the browser's `DecompressionStream`. Tests: `test/icons.test.ts`; the
  whole set verified against the download byte for byte (`tools/icons.ts verify`).

- **2026-12-16 (`art` a creature's head bends at its neck's end: a change to `art`, under the owner's
  answer for the night, agreed with Ensonya's art stream).** `FigurePiece.bend` may be
  `[height, depth]`, a joint away from the pivot's depth; `Template.bend` and the baked `aBend` are
  three floats a vertex (height, share, depth), the depth a person's limb's pivot's, so every person
  poses as before; `Actor` gained `poll` (row 4's third texel, spare until now), the four-legged
  frame's head bone bending at that joint by it. Capes and hems read the first two floats as before.
  Memory: 88 bytes a vertex, from 84. Its user is Ensonya RTS's grazing animals (its
  `docs/research/2026-12-16-animals.md`, piece 5): a long neck down to the grass with the muzzle
  level. Tests: `test/figure.test.ts` gained a joint's depth (a person's at its pivot, a creature
  head's where its piece puts it). A game that builds an `Actor` without `actor()` must add `poll`.

- **2026-12-16 (`art` livelier idles and work: a change to existing acts' motion, under the owner's
  answer for the night).** The `idle` act breathes at each figure's own rate and, in 7.5 s spells
  picked from its beat, eases into a gesture and out (hands clasped, arms folded, a hand to the chin,
  a look down); `hammer` and `hoe` vary each blow's height by 0.85 to 1.15. No new attribute, no CPU
  work a frame, `ACTS` and the rows unchanged; the spell and blow picks step by the golden ratio
  rather than a `sin` hash, so the limbs' CPU copy (`limbs.ts`) agrees with the shader in 32 bits.
  Its user is Ensonya RTS's townsfolk (its `docs/research/2026-12-16-detail-levels.md`, piece 4).
  Tests: `test/limbs.test.ts` gained standing idles at four beats, one per gesture.

- **2026-12-16 (`nav` gains steering: an addition).** `src/nav/steer.ts`, `Crowd` and `Steerer`:
  walkers who keep out of each other's way with no physics, as a bounded "give" (a step aside, a
  delay along their own timeline) laid over each one's closed form, which the game keeps drawing.
  Stepped at whole multiples of `step` on the game's clock and two steps ahead, read between the two
  steps either side of a frame, so the same clock times give the same crowd at any frame rate; alone,
  the give is exactly zero. Neighbours through a grid of buckets; each threat answered by moving away
  from where the other will be at the closest approach, across the way a step aside and along it a
  slowing, with who gives way by rank. Every number is the game's (`SteerScale`). Its user is Ensonya
  RTS's townsfolk (its `docs/research/2026-12-16-walkers.md`: 91% fewer overlapping walkers at its
  busiest street, 0.1 ms a step for a town's crowd). Pure (no clock or `performance` read; the game
  times it). Nothing Baker had changed: two lines in `nav/index.ts`. Tests: `test/steer.test.ts`
  (13: alone exact, head on, crossing, overtaking, two ways meeting at a slant, someone standing,
  following with no room, a wait at most `delay`, who waits by rank, the same at 60 and 150 frames
  a second, smooth frame to frame, walls held, a stall starting afresh; since, a stall keeps the
  give, below). Gates (2026-12-16 05:38 to 05:41,
  every tree as it stood): Baker typecheck clean, 42 files 435 tests; Ensonya typecheck clean, 80
  files 1068 tests; Churn typecheck clean, 32 files 481 tests; Wave Dash typecheck clean, 22 files
  173 tests. In Ensonya's build the steering sits in the townsfolk's own chunk, not the first
  download.

- **2026-12-16 (`Crowd`: a stall keeps each walker's give).** A review of the night's first build
  found `Crowd.advance` reset every walker's give to 0 after a stall of 8 steps (a shader compiling
  is enough), so someone held back jumped up to 3.6 m, and a walker missing from the list for 4
  steps reset too. Now the crowd skips the missed steps and every walker keeps the give it had,
  which the next steps work off; only a walker new to the crowd (or one given a step after the
  crowd's, the clock gone back) starts at 0. `catchUpTo` writes at most the ring's four steps
  however long the gap. Tests: a stall carries the give over; a walker back after 2 s keeps its
  side. Only Ensonya uses `Crowd`.

- **2026-12-16 (`Route` gains `round`: an option on an existing export, default off).** A route's
  heading turned across `corner` either side of each point while its position kept to the sharp
  polyline, so a walker turned early and slid sideways round every corner (Ensonya's crowd lab: a
  body 12.8 degrees off the way it moved at the 95th percentile at its busiest street). `round` puts
  the position on a quadratic curve over the same span, with the corner's point as its control, and
  the heading on the curve's direction (eased on the spot past a 120 degree turn, where the curve
  turns right back). It may be a check given each corner's curve, so a game rounds only those off its
  walls (Ensonya's street paths are pulled straight past wall ends, and the curve inside one cut 5 cm
  into the wall: its soak test). Off, `at` is unchanged to the bit (`test/nav.test.ts`), so Churn,
  Wave Dash and every other `Route` keep their sharp corners; Ensonya's walkers turn it on (12.8 to
  4.5 degrees). The distance `at` takes still counts along the legs, so a steady mover goes round a
  little slower (0.71 of its pace at a right angle's middle). Asked first by the lead on the night of
  2026-12-16 and listed for the owner's morning.

- **2026-12-16 (`nav` roads: gates and widened roads, two optional fields on existing types):** for
  Ensonya RTS, whose places' streets now meet the trails at their gates (its
  `docs/research/2026-12-16-roads-and-layouts.md`), under the owner's answer for the night ("Yes, if
  every repo's gates pass"). `RoadSite.gates`: a site's roads run from and to its gate facing the
  other site, and the search is shut inside its reach but for that gate's cell, so no road crosses
  it; such a site's roads are not cut at its reach. `Road.widen`: `roadField` stores the distance
  less it, so a wider street is drawn by the same test as a road. A site or road without them is
  routed and drawn as before, bit for bit; no signature changed. Churn and Wave Dash import neither.
  Tests: `test/roads.test.ts` (three more).

- **2026-12-16 (`audio` gains music: an addition, on the owner's word, "Move it to Baker"):**
  `src/audio/music/` (`notation.ts`, `kit.ts`, `player.ts`, `analysis.ts`), from Ensonya RTS, whose
  25 songs are its user (`docs/modules/music.md`, `PROVENANCE.md`). Songs are data in a text
  notation, played by 26 synthesized voices and 28 drums through a deck the `Radio` drives; no
  sample, no package. It is inside the `audio` layer (imports `math` and the radio's `Deck` type)
  and has its own subpath export, `baker-engine/audio/music`, the first below a layer's own: the
  layer's index does not re-export it, so a game's first download holds no music code until a page
  asks for it (Ensonya's play page stayed at 297.41 kB gzipped). Nothing Baker had changed: one
  line in `package.json`'s exports. Code unchanged on the way in but for import paths and five
  comments. The game's lab page and draft checker did not come; they follow when a second game
  writes songs. Gates: typecheck clean, 417 tests in 41 files (14 in `test/music.test.ts`); Ensonya
  914, Churn 481 and Wave Dash 173 pass with it; in a browser, Ensonya's music lab rendered a song
  offline to the same levels as before the move (peak -1.3, mean -14.8 dBFS, no clipped sample)
  and played one live. Not verified: the voices have been measured, never heard by their author.

- **2026-12-16 (`audio/music` gains a marching snare and a trombone: two additions):** for
  Ensonya RTS's marching-band piece (its `docs/research/2026-12-15-code-music.md`, section 18).
  `field` is a drum: a head tuned high, a stick's crack, 90 ms of wires, a ghost 11 dB under an
  accent where the other drums' is 7, each stroke tuned a little off the last, so rolls of
  twelve to the beat read as strokes. `trombone` is a voice: low brass whose filter opens past
  where it settles, and which slides from the first pitch of `5,>1` to the last where `horn`
  plays that as an arpeggio. 27 voices and 29 drums. Nothing Baker had changed: one name added
  to each of `Voice` and `DRUMS`. Gates: typecheck clean, 452 tests in 43 files (one in
  `test/acts.test.ts` ran past its five seconds while two other repositories' suites ran beside
  it, and passes alone); Ensonya 1200, Churn 481 and Wave Dash 173 pass with it. Not verified:
  measured in Ensonya's lab, never heard by their author. The same day another Ensonya session
  began rebuilding the `choir` and `chant` voices on the owner's word; that change is its to log.

- **2026-12-16 (`render/screen-reflections.ts`: an addition):** for Ensonya RTS's water, which now
  reflects what stands over it (its `docs/research/2026-12-16-water-reflections.md` and
  `docs/ARCHITECTURE.md`). `ScreenReflections` draws a frame in two through the stage's pipeline:
  everything but the late objects (moved to layer 31 for the frame only), a `blitFramebuffer` of the
  canvas's colour and depth into two textures and a framebuffer the module makes with
  `renderer.getContext()` and owns, then the late objects over it. three is handed the textures as
  `ExternalTexture`s; after each blit the canvas is bound back to read and draw, as three's state
  cache holds it, and `resetState` runs only when the textures are made. Public three APIs only, on
  the owner's word: a first version that reached a render target's framebuffer through three's
  `properties` was timed beside it and replaced (the same shots to the byte, the same GPU time within
  the noise). `screenRayGlsl` is the march a material adds. No draw call added; under a camera that is
  not perspective, or while the context is lost, the frame is the stage's. Where the first blit is
  refused, or the framebuffer will not complete, the stage's frame comes back for good and
  `onRefused` runs. Nothing Baker had changed: one new export in `render/index.ts`. Gates: typecheck
  clean, 465 tests (13 in `test/screen-reflections.test.ts`); Ensonya 1206, Churn 481 and Wave Dash
  173 pass with it.

- **2026-12-15 (a battle's acts: a change to `art` approved by the owner, and an addition):**
  Ensonya RTS's battles (its `docs/research/2026-12-16-battles.md`, decision 8, approved with "Yes,
  build it"). Changed: `ACTS` gained `thrust`, `shoot`, `cast`, `fall` and `guard` (13 to 17),
  appended so every stored index keeps its act, each a branch of the vertex shader's pose with its
  copy in `limbs.ts`. `fall` adds one thing the pose had not done: the whole figure turned over
  backward about its feet, after the game's hook as the hips' sink is, so a cape goes over with the
  body. Added: `actPoseOf`, an act's joints at a moment, and a test that every act keeps them in
  range. A figure that sets none of the five draws as before; Churn and Wave Dash do not import
  `art` (`docs/modules/art.md`, Acts).

- **2026-12-15 (`Cast` gives its fragment hook the show bits: a change, approved by the owner):**
  the cast's vertex stage passes two flat varyings to the fragment stage: `vFigureShow`, the
  figure's `Actor.show` (row 3's z, already read for the pieces), and `vPieceShow`, the vertex's
  own `aShow` (the bit its piece is shown under, 0 for always). A game's `CastOptions.fragment` can
  then tell what a figure carries and which piece a pixel is on. Ensonya RTS keeps a figure under an
  open umbrella dry while the canopy takes the rain (its
  `docs/research/2026-12-15-weather-and-life.md`, section 3.3); the piece's bit is needed because
  no rest-pose height parts the canopy from the head across builds. No new attribute, texel or
  draw; a hook that leaves them unread compiles them away, so Churn's and Wave Dash's figures draw
  as before.

- **2026-12-15 (`audio` gains the radio: an addition):** `radio.ts` (`Radio`, `fileDeck`, the `Deck`
  and `Track` shapes), from Churn's radio with Spellbox's scripted triggers as `hold`, for Ensonya
  RTS's music (its `docs/research/2026-12-15-code-music.md`). A track opens a `Deck`, so music can
  be a file or a game's own synthesis; the radio imports `runtime` only and no package. Five bugs
  in Churn's were fixed on the way in (`modules/audio.md`). Nothing Baker already had was changed:
  one export line was added to `audio/index.ts`. Churn keeps its own radio until the owner moves
  it. Gates: typecheck clean, 386 tests (18 in `test/radio.test.ts`); Churn 481, Wave Dash 173 and
  Ensonya 638, typechecks clean. `fileDeck` has not played a real file yet.
  Later the same day, on the owner's word, the radio gained modes (`RadioMode`, `setMode`,
  `setPlaylist`): `auto` plays the list the game gives for its state, `own` the player's ticks,
  `scenes` only what a hold plays. The radio was hours old and had one user, so its own shapes
  (`RadioState`, `RadioOptions`) grew a `mode` field; 27 radio tests. Then `RadioState.seen`, when
  Ensonya added two battle songs: without it a reserved track added after a player's first visit
  landed in their own rotation, since their save had never ticked it out. 30 radio tests. Then a
  bug found on Ensonya's music lab with two tabs open: `Persisted` follows another tab's saves, so
  a radio took the other tab's `on`, `track` and `at` for its own without changing what it played.
  Those three are each tab's own while it runs; the settings are still shared, and the level is
  applied when another tab changes it. `Persisted` itself is unchanged. 31 radio tests.
- **2026-12-15 (a ruler's cameo: a change to `art` asked and approved by the owner, and additions):**
  Ensonya RTS's information UI (its `docs/research/2026-12-15-information-ui.md`, decision 2a).
  Changed: `ACTS` gained `scratch` and `sneeze`, appended so every stored index keeps its act, with
  their copies in `limbs.ts`; the portrait's face gained lids that shut under `SHUT_EYES_BIT` (128, a
  `show` bit of Baker's own), 24 triangles at the portrait level only. A figure that sets
  neither draws as before. Added: `runtime/limits.ts`, `runtime/clips.ts` and `render/painter.ts`
  (the shared offscreen renderer and its queue, from Churn's `scene/portrait.ts`; Churn may switch to
  it as its own change). Churn and Wave Dash do not import `art`; their gates were run anyway and pass
  (`docs/modules/art.md`, Acts; `runtime.md`, Panel limits and idle clips; `render.md`, Painter).

- **2026-12-15 (capes, two changes to `art` asked and approved by the owner, and three additions):**
  Ensonya RTS's cloth note (its `docs/research/2026-12-15-cloth-and-customization.md`, decisions 1
  and 2). Changed: `BONE` gained `cape: 9`, whose vertices carry their place on the cape (u, v) in
  `aBend`; `Cast` writes a sixth texel a figure (`Actor.cloth`) and takes a vertex hook
  (`CastOptions.vertex`), spliced after the pose's arms, legs and upper body are worked out, whose
  variables moved out of the block they were declared in for it. A figure without a cape draws as
  before: Ensonya's people lab gave the same pixels before and after at four held clocks. Added:
  `art/limbs.ts` (the pose on the CPU), `art/cape.ts` (the cape piece and lining, the hook's
  collision, the closed form and wind), `physics/cloth.ts` (the lattice), `world/capes.ts` (the
  glue). Three tiers: a lattice for the nearest (Ensonya's street level), the closed form for the
  rest, collision in the shader for both. Churn and Wave Dash do not import `art`; their gates were
  run anyway and pass (`docs/modules/art.md`, Capes; `physics.md`, cloth.ts; `world.md`, Capes).

- **2026-12-14 (knees and elbows, a change to `art`, asked and approved by the user):** Ensonya's
  moving-things track gave a cast's figures knees and elbows. `bake` writes `aBend` (a limb's knee or
  elbow height, built, and the share of its bend a vertex takes); `JOINT` gained `knee` and `elbow`;
  `FigurePiece` gained `bend` (a creature's own joint) and `held` (a tool turns whole with the
  forearm); `Template` gained `bend`; `Actor` gained `nod` (the head lowered, in the fifth texel's
  spare float). The pose shader folds a walking leg at the knee instead of lifting it, bends the
  elbows in the walk and every act, sits with the knees up, turns the shoulders with the arm swing,
  and walks a four-legged frame under a stride of 0.3 (trotting over 0.4). The local level keeps a
  ring at each knee (a human 181 to 193 triangles). Memory: 84 bytes a vertex, from 76. Churn and
  Wave Dash do not import `art`; their gates were run anyway and pass (`docs/modules/art.md`).
- **2026-12-14 (the height mesh, an addition to `world`):** Ensonya's `world/heightmesh.ts` (CDLOD
  tiles whose vertices slide toward the coarser level, skirts, the sea's triangles left out) is
  general; what kept it in the game was its shader, which drew Ensonya's board, roads, layered stone,
  shore and snow inline. Split by a hook: the game makes each level's material
  (`material(level, morph)`), its vertex stage running `HEIGHT_MORPH`, and gives its own `heightAt`
  and `colorAt`. Placed in `world`, not `render`: it needs a toon vertex hook (`art`) and a height
  field, and `world` already imports `art` and `nav`. The field is `nav`'s `HeightField` with dry
  hollows, as `nav/roads.ts` takes the land, so no layer imports `terrain` and no rule changed
  (Baker terrain's `Terrain` fits it as it is). Ensonya's tests of the tiling moved with it
  (`test/heightmesh.test.ts`); Ensonya keeps its shading and checks its tour shots unchanged.
- **2026-12-14 (places as data stay in the game, for now):** Ensonya's step 3 (its OUTLINE section
  19.3) turns every place into one data shape, the place plan (districts, lots, roads, walls,
  bridges, fields and kit pieces), drawn by one builder. Nothing of it enters Baker yet. The plan's
  schema and builder name Ensonya's kit parts, cultures and district kinds, and one game builds
  places: extract, don't design. The general piece under it, the footprint index (turned rectangles,
  their overlap, a grid that answers "is this ground taken", Ensonya's `Lots`), is the same rectangle
  as `nav`'s `Obstacle` and is the candidate to move into `nav` as an addition once Ensonya's
  generator and place editor have used it. A kit-agnostic plan schema waits for a second game that
  lays out towns.
- **2026-12-14 (the cast fades, with the user's OK):** a change to `art/cast.ts` on `main`, for
  Ensonya's people (OUTLINE section 19, step 2), who popped in and swapped levels at once: about 520
  hard swaps on a zoom into Taer Torrek. `CastOptions.fade` (seconds, default 0: as before) fades a
  figure in on `add`, out on `remove` (from a copy of its actor), and across a level change on
  `replace`, the two levels on complementary pixels of `render/blend.ts`'s dither, copied into `art`
  as `FIGURE_FADE_GLSL` because `art` may not import `render` (a test holds the two equal). A fifth
  texel a figure carries the fade; still one draw. `sync(dt)` moves the fades on; `sync()` ends them,
  so a caller without a clock behaves as before. `room` counts figures at a level against its count
  and needs a free range: with a fade each level reserves an eighth more ranges for figures in
  flight (Ensonya's desktop cast 413,504 vertices, 31.4 MB, from 367,200 and 27.9 MB), and past that
  a figure waits rather than cut a fade short. A level change mid-fade changes at most half a
  figure's pixels at once. `fadeOf` added. Only Ensonya uses `Cast`. Checked on Ensonya's zoom lab:
  hard swaps of people from about 520 to 0 at Taer Torrek and 130 to 0 at the Mire.
- **2026-12-14 (fixes to the night's additions, with the user's OK):** changes to code on `main`,
  from step 1's review (Ensonya's OUTLINE section 19). `kernel` `nextInt` throws a `RangeError` for
  an `n` that is not a whole number from 1 to 2^32 (0 looped forever); the stream for every good
  `n` is unchanged, which Wave Dash's and Churn's replay tests hold. `render/surfaces.ts`: limewash
  thins up close only; `surfacePixel` no longer fades a stripe at each 64th of a turn; each wall
  plane shifts its pattern; `surfacedWorn` adds wear at a wall's foot and corners (an addition;
  `surfaced` keeps its signature). `tools/shot.ts`: a `--timeout`, refused commands as errors, and a
  cleanup that ends Chrome's child processes and never throws. `fx/spells.ts`: spent lights pruned
  on every cast (from afar they piled up), `clear()` uploads its whole arrays, an empty pool and a
  negative flash hold refused or clamped, a wall of size 0 no longer hangs; its shaders square
  instead of `pow(x, 2.0)` on negatives, never reverse a smoothstep's edges, never divide by a life
  of 0. `fx/switching.ts`: a period of 0 holds a thousandth of a second. `art/ground-cover.ts`: its
  options checked, an empty slot's fade defined.
- **2026-12-14 (tidying, with the user's OK; nothing a game sees changes):** one copy of each
  helper. `math/stream.ts`: `stream` (mulberry32, word for word from `fx/spells.ts` and
  `art/ground-cover.ts`, so casts and cover land where they did) and `mod`, used by
  `fx/switching.ts` and the cover. `nav/facing.ts` and the cover take `math`'s `smoothstep`.
  `render/noise-glsl.ts`: `NOISE_GLSL` (`bakerHash`, `bakerNoise`), guarded with `#ifndef` so a
  shader may include it and `SURFACE_GLSL` both; the surfaces use it (their `sfHash` and `sfNoise`
  were the same code), and Ensonya's heightmesh can drop its copy. `fx` no longer exports a second
  `Point3`: it uses `render`'s. Left: `art/figure.ts`'s `smooth` and `clamp01` (step 2's file that
  day), `art/rabbit.ts`'s ranged smooth, one luminance in TypeScript, and the surfaces' list, cell
  sizes and branches as one table.
- **2026-12-14 (the desktop seam):** three small `runtime` additions, so a game can later run in a
  desktop shell (Electron or Tauri) without its own code knowing where its files, saves and work
  live; and one `nav` addition so a walking grid can be built in a worker. Designed here first, for
  Ensonya RTS (its `docs/OUTLINE.md` section 19, step 1). Additions only.
  - **`runtime/assets.ts`, `Assets`:** files by id (`flag:torrek`), not by path: a registry of id to
    URL, with `image(id)` (decoded once, kept) and `bytes(id)`. In the browser the URLs are Vite's
    (`import.meta.glob` with `?url`); a desktop shell registers its own (`file:` or its protocol)
    under the same ids. No loader framework: one map and two cached reads.
  - **`runtime/storage.ts`, `TextStore`:** the three methods of `localStorage` a game uses (`getItem`,
    `setItem`, `removeItem`), as a type a desktop shell can implement over its own files;
    `browserStore()` (local storage, or null where the browser refuses it) and `memoryStore()`
    (tests, a throwaway game). `Persisted` keeps taking a `Storage` until a game needs it changed.
  - **`runtime/worker.ts`, `requester` and `respond`:** one request, one reply, over a `Worker`, a
    worker's own scope or a `MessagePort`, with transferables and errors carried back. No pool: a
    game makes the workers it needs.
  - **`nav/walkgrid.ts`, `walkGridData` and `walkGridFrom`:** a grid as plain arrays (floor, open,
    which walkway lays each cell) and back, so a worker builds it and the page rebuilds it around its
    own ground and walkways, transferring the arrays, not copying them.
  - **`nav/walkway.ts`:** `Walkway` and `sagAt` in a module of their own, so a game that builds its
    decks at load (Ensonya's Mire bridges) doesn't load the walking grid with them: bundlers split by
    module, and the grid was 3 kB of Ensonya's first download.
  - Ensonya's first users: its flags load by id; its saves and settings go through `TextStore`; its
    places' geometry, walking grids and census (Taer Torrek's about 0.6 s, measured in Node) are
    built in a worker, nearest the camera first. A place's people wait for it; the page builds a
    place itself only where there is no worker, or it failed.

- **2026-12-14 (level blending and the strategy camera, for Ensonya RTS):** Ensonya's smooth detail
  work (its `docs/OUTLINE.md` section 19, step 2). Additions only; no layer rule or contract changes,
  and Churn and Wave Dash import none of it.
  - **`render/blend.ts`**, designed here first: detail levels hand over by a complementary 4 by 4
    dither on screen (two levels in flight, each drawing the pixels the other leaves), never by a
    swap. Chosen over alpha blending (sorting, depth, a transparent pass for opaque scenery) and over
    a second pass (a draw call per level). One fade value a thing, per object through a uniform set
    before its draw, per instance through a `BatchedMesh`'s colour alpha. Levels picked by share of
    the screen, not distance, so a game's lens or a phone's resolution moves nothing; hysteresis as
    three's `LOD` has it. The fragment stage's `main` runs whole before the discard, so no derivative
    meets a discarded neighbour. Shadows: none of Baker's games uses shadow maps (Ensonya's are baked
    into its land), so no depth pass carries the dither; a game that adds one writes its depth
    material with `fadeByObject` too.
  - **`render/strategy-rig.ts`, `render/strategy-controls.ts`**, moved from Ensonya once its street
    band's pacing settled: zoom bands stay in the game (a subclass that reads `distance`), pitch and
    pace are stops a game passes, and where a drag slides is a callback.
- **2026-12-14 (hexes, walking grids and road networks, from Ensonya RTS):** three of Ensonya's engine
  candidates move in, designed here first (Ensonya's `docs/OUTLINE.md` section 19, step 1). Additions
  only; no layer rule changes, and Churn and Wave Dash import none of it.
  - **`math/hex.ts`**: axial hex coordinates, pointy-top, odd-r offset rows, integers only, so every
    runtime agrees (Red Blob Games' conventions). From Ensonya's `src/sim/hex.ts`, the same
    arithmetic, so its canon map and rules hash the same. In `math` because a game's pure rules may
    import `math` and nothing heavier. Names carry `hex` (`hexDistance`, `hexRing`, `HexGrid`): a
    layer's exports are one flat namespace, where `distance` and `ring` say too little.
  - **`nav/walkgrid.ts`**: `WalkGrid`, a walking grid read from a place's own triangles (open where
    nothing stands over the floor, or all of it is overhead; steps too steep shut), with areas, a
    weighted A* on `Heap`, routes pulled straight by an exact cell walk, nearest open cells, and
    walkways (decks the triangles can't give, with a parabola's sag). From Ensonya's
    `life/streets.ts`. Kept pure: triangles come as plain arrays (`position`, an optional `index`),
    not a Three geometry, and the ground as `{ heightAt, dry }`. Its scale is options, none
    defaulted from one game: the cell, how high something must stand to block, the headroom walked
    under, the steepest step, and the search's lean and budget.
  - **`nav/roads.ts`**: `roadNetwork`, roads between sites over a heightfield (which sites join: the
    shortest network, then links where it sends a traveller far round; where a road goes: A* costing
    climbs, refusing cliffs, bridging narrow water; later roads reuse earlier ones), routes a cart
    drives, bridges; and `roadField`, every point's distance to a road. From Ensonya's
    `world/roads.ts`. The land comes as a `HeightField` (Baker's `Terrain` is one) and a `heightAt`,
    so `nav` imports nothing new; a site is a point and the reach of its own ground. Every distance is
    an option (`RoadSpec`), in the game's units. Fixed in the move: the search's cell was the spec's
    step while the grid was sampled at whole land samples near it; both now use the sampled step.
  - Each moves with its tests. Ensonya keeps its names through a thin module each (`sim/hex.ts`
    renaming, `life/streets.ts` and `world/roads.ts` passing its scale and its places).

- **2026-12-13 (a new layer, `terrain`):** heightfield land fitted to a map of classes (recipes,
  noise layers, stamps, hydraulic and thermal erosion, the coast rule), moved from Ensonya RTS's own
  `src/terrain` layer, which was written engine-ready (pure, importing nothing of the game), on its
  owner's direction that the land's systems grow in the engine alongside the game (Ensonya's
  `docs/OUTLINE.md` section 15). Moved as is: Ensonya's canon land is hashed in its tests and is the
  same sample for sample. A pure layer importing nothing, not even `math`: it keeps its own noise and
  fields so a change to `math` can never move a game's land. One user so far (the growing-the-engine
  guide asks for two); taken on the owner's word because what follows (new stamps, aged terrain) is
  engine work for any game with land. 181 tests (17 moved with it).
- **2026-12-13 (`terrain` grows: digging stamps, hollows, wear):** additions only, each optional, so
  a spec without them builds the same land as before (Ensonya's hash held). New stamps `pit`, `scar`
  and `rim`; a `hard` slope a pit's or scar's walls keep through thermal erosion; dug samples below
  the sea are flooded only where a flood from the water reaches them, and are otherwise returned as
  `Terrain.hollows`, dry ground at the depth they were dug to; and `Terrain.wear`, what rain and
  slumping cut and laid per sample, for shading old ground. The new stamps seed their noise from where
  they stand, so two never share it and no stamp needs an id. 185 tests.
- **2026-12-13 (a new layer, `fx`):** `Bursts` (a pool of short-lived sprites moved in closed form,
  on a ring-mode `InstancedLayer`), `LensLayer` (rain and snow close to the lens, one full-screen
  draw, three depths with parallax) and `PaintedField` (a GPU field in a window that follows the
  camera, stamped by splats and relaxed toward 0), built for Ensonya RTS's weather at its user's
  direction: snow trodden into trails, rain that reads as rain from an RTS camera. Additions only (a
  new layer, its export `./fx`, its row in the layer table and the architecture test); nothing
  existing changes. It sits above `render` and imports only `render`, `runtime` and `math`. Ensonya
  imports all three the same day, so the layer has a real user. Seen in a real browser on
  `dev/stage.html?weather=rain` and `?weather=snow`, and in Ensonya's atlas. 164 tests (5 new).
  Brittle: `PaintedField` renders to half floats only where `EXT_color_buffer_float` or `_half_float`
  is offered; elsewhere it falls back to bytes, untested on a real phone.
- **2026-12-13 (`nav` gains `Heap`):** a binary min-heap of grid cells by key, from Ensonya RTS's
  walkable-grid, road and sea-lane searches, which run A* over grids of tens of thousands of cells
  where `findPath`'s linear open list is meant for under about 200 nodes. An addition only (a new
  file and export); nothing existing changes. Pure, no imports. Ensonya imports it from here now
  and its own copy is gone. Churn's and Wave Dash's gates re-run green after it.
- **2026-12-14 (`fx` gains `DistantLights`):** every light in a world as one point list, one draw
  call: points sized on screen with a floor, merged into coarser cells only where the screen can no
  longer part neighbours (chosen per point by pixels, cross-faded so the light sums the same), eight
  kinds each faded by one uniform, a moving tail written each frame, a hand-over distance from a
  game's own glowing geometry, flicker by kind, a GLSL hook for a game's dimming; `mergeLights`,
  `lightLevels` and `levelShare` pure beside it. Built here first, on the user's answer that it
  belongs in the engine now (Ensonya's `docs/OUTLINE.md` section 16), for Ensonya RTS's night map,
  which uses it the same day, so the layer gains a piece with a real user. An addition only (a new
  file and exports from `fx/index.ts`); nothing existing changes. 188 tests (3 new: a merge keeps
  each kind's light, the levels' shares sum to one across 0.5 to 3,000 pixels, close cells refused
  and kinds hide the mesh). Churn's 481 and Wave Dash's 173 tests and all three typechecks pass
  after it. Seen in a real browser in Ensonya only; Baker's dev pages do not show it yet.
- **2026-12-14 (`fx` gains `switching.ts`; `DistantLights` grows):** which lights are lit, the same
  in TypeScript and GLSL (`lightOn`, `lightCrackle`, `lightSeed`, `lightSeedAt`, `lightDice`,
  `switchGlsl`, `SWITCHING`, `SEEDS`), on the user's look at Ensonya's night map: about half the
  windows lit, at random, each changing over time with a flicker, every light crackling up close,
  the far points following. Whole-number dice (cubes modulo 251, sums below 2^24), because a float
  hash differs between a GPU and JavaScript in its last bits and would light a window's glass and
  leave its point dark. `DistantLights`, added the same day and not yet committed, gained a seed per
  light, a share lit per kind (`setKinds(levels, shares)`, the second argument optional), the
  `switching` and `close` options (a glow round a stand-in's glass up close, in place of hiding it)
  and crackle by seed. New files and exports, and options on a class no game had committed to. 193
  tests (5 new: seeds whole, in range and distinct by copy; the share lit and every light changing;
  crackle bounded; the GLSL carrying the functions; a merged point keeping a seed; shares hiding the
  mesh). Churn's 481 and Wave Dash's 173 tests and all three typechecks pass after it.
- **2026-12-14 (`render` gains `surfaces.ts`):** what a face is made of, drawn by the shader from
  world position with no image files (`SURFACES`: brick, ashlar, rubble, plaster, timber, planks,
  shingles, slate, thatch, tile, moonstone; `surfaceCode`, `SURFACE_CODES`, `SURFACE_GLSL`), for
  Ensonya's street level (its `docs/OUTLINE.md` section 18, A2). Why a code per vertex and one
  shader: every surface stays in the one batched draw a chunk of scenery already is. Why world
  position and the face's own normal: kit geometry has no UVs, and courses that run level round a
  wall and rows that climb a roof's slope need none. Why the fade is measured on screen (`fwidth`)
  rather than by distance: it works at any lens and resolution and never shimmers. Sizes in metres
  with the game's units a metre passed in. Measured in Ensonya: 0.1 to 0.4 ms of a frame with a
  house filling a 1024 by 768 view. New file and exports only; no game's gates are touched by it. 201
  tests (2 new: the codes, and a pattern and a cell size for every surface).
- **2026-12-14 (`art` gains figures and the cast):** `figure.ts` (a person or creature from one
  description: a plan of features, a build of proportions as numbers, colours by role, at four levels
  of detail from 35 to 2,212 triangles for a human) and `cast.ts` (`Cast`: every figure in view in one
  `BatchedMesh` draw, ranges reserved per level, a row of four float texels a figure read by
  `gl_DrawID`, posed in the vertex shader on a biped or a dragon frame), for Ensonya RTS's townsfolk
  (its `docs/OUTLINE.md` section 18, B2 and B4), which use them the same day: all its people, of 25
  kinds, with their tools, in 1 draw call where they had been about 1 a kind and 1 a tool
  (`docs/modules/art.md`, "Figures and the cast"). Why a bake per figure rather than an instanced
  mesh per kind: one draw whatever the mix, each person's own proportions, and gear fitted to any
  build by the same deform. New files and exports only; nothing existing changes. 199 tests in this
  working copy (4 new: triangles by level, every plan standing 1.7 on the ground at every level, a
  build moving the body, a dragon on its own frame). Churn's 481 and Wave Dash's 173 tests and all three typechecks pass after it. `ACTS` are
  named but not yet moved in the shader.
- **2026-12-14 (figures reshaped for clothing):** on Ensonya's lead's look at the street band (arms
  as stiff slabs with small hands, box legs, no chest or waist), the reference body's rings were
  reshaped (a waist, a chest forward, shoulder caps, an elbow bend, calves and knees, hands 0.18
  long) and street limbs went from 5 sides to 6: a human is 35, 159, 844 and 2,580 triangles from far
  to portrait (was 35, 147, 666, 2,212). Added for Ensonya's clothing by slot (its section 18, B3):
  `BODY` (the rings, for clothes to be lofted over), `HAND` (where a hand holds), an `arc` option on
  `loft` (a cloak's back, an apron's front) and `Cast.room` (whether a level has a range free, asked
  before baking for it). These change exports added the same night and not used outside Ensonya; no
  other game uses `art`'s figures. The figure test's street bound rose from 800 to 950 triangles.
  199 tests; Churn's 481 and Wave Dash's 173 and all three typechecks pass after it.
- **2026-12-14 (figures move by act):** the cast's vertex shader now moves `ACTS` (Ensonya's section
  18, B5): idle, hammer, carry, pray, read, hoe, look, sit, and two new ones, lean and talk. Why on
  the stage clock plus a per-figure offset (`Actor.beat`, now an offset rather than seconds into the
  act): a game writes an act once and a crowd at work costs nothing frame to frame. Why `aPivot`
  became three numbers: an arm turned in toward the middle (hands together to pray, a book in both)
  must swing about its own shoulder, not the spine; it costs 4 bytes a vertex. The shoulders were
  narrowed (arms 0.19 out, not 0.215) and the local level keeps the collar and shoulder cap, on
  Ensonya's lead's look (a gap at the shoulder): a human is 35, 181, 844 and 2,580 triangles from far
  to portrait. Changes to exports added the same night, used only by Ensonya. 199 tests (the build
  test checks each arm's pivot at its shoulder); Churn's 481 and Wave Dash's 173 and all three
  typechecks pass after it.
- **2026-12-14 (`fx` gains spell effects):** `spells.ts` and `spells-glsl.ts` (`SpellEffects`,
  `ELEMENTS`, `SHAPES`, `LOOKS` and their types): twelve elements in seven shapes, every live effect
  in two draw calls (`docs/modules/fx.md`, "Spell effects"), for Ensonya RTS's spells (its
  `docs/OUTLINE.md` section 18, stream D), which draws them on its map the same day. Why two pools
  of pieces drawn by pattern rather than a mesh or a particle system an effect: the draw count stays
  2 whatever is cast, and a cast is a write once and a partial upload. Why premultiplied alpha:
  glows add and smoke covers in the one draw. Why a seed a cast: a replayed battle draws the same
  spells. Why flashes are handed back rather than lit here: a game already has lights (Ensonya's
  near lights), and Baker should not own them. Measured in Ensonya on the desktop tier: 230 live
  effects (800 sheets, 9,000 motes) cost 2 draw calls and 0.1 to 0.3 ms of a frame; a fireball's
  cast is 0.017 ms. New files and exports only; nothing existing changes. 208 tests (9 new: every
  element in every shape casting, the same seed the same buffers, two draws and none idle, a
  fireball's warm flash where it lands and gone after, flashes strongest first, the rings wrapping,
  ended casts forgotten in a scene never idle, each element's own colours, the shaders carrying
  every pattern). Churn's 481 and Wave Dash's 173
  and all three typechecks pass after it. Seen in a real browser in Ensonya only.
- **2026-12-14 (`art` gains ground cover; spells read from afar):** `ground-cover.ts` (`GroundCover`,
  `tuftGeometry`, `stoneGeometry` and the site, spot and ring types): grass, flowers, pebbles and
  stones round the camera in two draws, for Ensonya RTS's street band, which uses it the same day
  (`docs/modules/art.md`, "Ground cover").
  - Why in `art` beside `toon`: a game lights the cover with its own toon material through a vertex
    `Hook`, so the module needs only `three`.
  - Why tiles in windows by position modulo their size: a tile is written once as it arrives, from
    the seed and the tile alone, and the frame costs nothing on the CPU while the camera holds still.
  - Why thinning by rank in the shader: pieces go one by one with distance, with no line at a tile.
  - Spells (changes to tonight's own additions): a sheet's least size on screen is now its own, a
    multiple of the kit's `floor` (`least`, in the free fourth number of `aE`); a burst gains a white
    pop, a body thrown out to past its radius, a brighter shockwave ring that keeps its size from
    afar, and dust and motes skimming out with it.
  - Measured in Ensonya: the desktop cover's 183,528 triangles cost 0.3 ms of a frame; its sweep of
    88 street views stays within 90 calls and 500k triangles (phone: 60 and 150k).
  - New files and exports, and changes to an export added tonight that no other game uses. 216 tests
    (8 new: two draws and the slot count, the pieces' shapes, filling round the camera and nothing
    where the site says no, the same seed the same cover, a tile the same when it comes back, one row
    written a tile's step, the budget and what waits, the hook's uniforms). Churn's 481 and Wave
    Dash's 173 and all three typechecks pass after it.
- **2026-12-14 (figures: the shoulder's top, the street face):** on Ensonya's lead's quality pass
  (section 18, after B6), changes to tonight's own `figure.ts`, used only by Ensonya.
  - The arm gains a seventh ring and its cap now tops out on the torso's shoulder slope, 1.392 high
    and curving in toward the neck; it stood 5 cm above that slope, and a sleeve over it read as a
    pad, or as a puffed sleeve on the card's portrait. The chest's two top rings are a little
    narrower to meet it. The local level keeps the same 4 arm rings, the top one now the cap's tip.
  - The street level's eyes are a little larger than life (0.017 by 0.012) and its brows heavier
    (0.0075), so at 7 to 9 pixels a head they still read as a face.
  - A human is 35, 181, 868 and 2,644 triangles from far to portrait (844 and 2,580 before). 216
    tests (the portrait bound is 2,700 now); Churn's 481 and Wave Dash's 173 and all three
    typechecks pass after it.
- **2026-12-14 (surfaces: `bark`, and patterns on curves):** for Ensonya RTS's trees at the street
  band (its section 18, D4; `docs/modules/render.md`, Surfaces).
  - `bark` joins `SURFACES` after `moonstone`, so every earlier code stays the same: ridged plates
    between wandering furrows, or on a pale face a birch's dashes. An addition.
  - `surfaceUV` (an existing export) takes the face's direction to the nearest 64th of a turn. On a
    smooth-shaded curve the coordinates across a face swung metres a pixel and every pattern faded
    away, so no trunk or round tower showed its surface; flat faces look the same as before. Taking
    the plane from screen derivatives instead was tried and dropped: noisy enough at these
    distances to speckle a plastered wall.
  - Asked about tonight as a change to an existing export; the user's answer for the night is that
    one may change when every repository's gates pass. 216 tests; Churn's 481 and Wave Dash's 173
    (run by Ensonya's lead) and all three typechecks pass after it.

- **2026-11-18 (a second game: Wave Dash):** the user chose to build Wave Dash, a first-person movement racer, on Baker Engine, and to grow the engine for it in the same night rather than fork a second project. "Always ensure that underlying game systems are not altered in ways that would hurt Churn." Every addition is new and additive; Churn's typecheck, tests and sim stay green after each one.
  - **`math/dtrig.ts`:** deterministic trigonometry, because a sim a server re-runs cannot call `Math.sin`.
  - **`physics` swept boxes** (`brush.ts`, `trace.ts`, `move.ts`): a kinematic character controller in the Quake lineage, chosen over a rigid-body library (Rapier, cannon-es), whose solvers are neither bit-deterministic across engines nor built for air-strafing. Written new from the published design; no GPL source copied. Touching a brush counts as inside it, so bodies are placed a hair above floors. Wave Dash's spawns found that one.
  - **`input` layer:** an action map over keys, mouse buttons, wheel notches and the gamepad, with pointer lock and raw mouse look, distilled from Spellbox's `InputManager`. The pure `InputState` is tested in Node; `Input` wires it to the page and was first run in a browser in Wave Dash.
  - **A pipeline on the Stage:** `Stage.setPipeline(draw | null)`, with `type Pipeline = (renderer, scene, camera) => void`, draws each frame through `draw` instead of `renderer.render(scene, activeCamera)`. It wakes the stage with reason `pipeline`, and there is one at a time. Unset, a frame is exactly what it was. Added for `PostPipeline` (Wave Dash's look, and the start of M2's pixel preset). Churn's gates pass unchanged.
  - **`PostPipeline`:** renders at a low internal height, upscaled by a whole number so pixels stay square and don't crawl; outlines from the second difference of depth; fog, tone mapping, vignette, grain, posterize with a Bayer dither. `warm()` compiles the render-target variants, which `stage.warm()` would miss.
  - **Tagging:** Wave Dash links the folder (`file:../Baker-Engine`) like Churn. A `v0.2.0` tag, made by the user, lets cloud and CI builds install the engine from GitHub instead (`guides/using-baker-in-a-game.md`).
- **2026-10-20 (facings keep their spin):** `Facings.look` starts a new turn at the angular speed the body had, from a Hermite curve (heading and spin at the start, the target at rest at the end), so a body told to look somewhere else mid-turn bends its turn instead of stopping dead. A look at where it already faces still eases its spin out over 0.15 s. Churn's pieces use it when they retarget in battle.

- **2026-10-20 (settled spin):** `bakeFlight` takes `settle`: the spin is solved, from a closed-form turn (full rate in the air, a linear run-down over 0.35 s after landing), so the body comes to rest on whole turns. A game that hands the body back to its own facing when the flight ends sees no snap. Churn's silo flights use it.

- **2026-10-20 (allocation):** found with Chrome's sampling heap profiler, from Churn's Phase 2.
  - **`Route.at(d, out?)`** writes into `out` when given, an optional and trailing argument.
  - **The viewability check** rules out blockers by a bounding box before the exact distance, and that distance uses plain locals. It had allocated more than anything else in the park, about 1 MB a second.
  - **Static blockers** (trees, the canopy) are transformed to world space once per park matrix.
  - **Reused objects:** the park's pose, Bun's mirrored joints and `hinge` reuse their objects.
  - **Measured in Churn:** idle planning allocates 3.5 MB a second, down from 6.3.

- **2026-10-20 (every refresh is always due):** `due(t, last, n, period)` in `runtime/pacing.ts` decides whether a tick renders, for the `Stage` and `FixedLoop` alike. At `n` 1 it is always true. Half a refresh of slack still applies to slower rates. Found by bisecting today's states, measured uncapped.

- **2026-10-20 (the park's construction and motion):**
  - **`Placed` gains `tilt`,** so a sign's legs lean with it.
  - **`blobShadows` takes the look,** so shadows fade with the fog.
  - **`CentralPark.setLiveliness` returns seconds,** the time to let a throw and a run of hops land before holding; a host keeps drawing that long. `BackdropClock.settle`, `Hopper.sit` and `Hopper.restsIn` serve it.
  - **`toon`'s `smoothInk`** is opt-in, because a vertex hook that turns `n` would have to turn `aInk` too.
  - **The refresh meter's floor drops to 0.25 ms,** so uncapped benchmark runs are paced at their real rate rather than the 60 Hz default.

- **2026-10-20 (seams and the boards' flicker):** the user's distant billboards blinking were depth fighting between each board's face and its frame 1 cm behind, not a missing LOD. The fix is in `Billboards`: a gap that grows with the board, and `polygonOffset` on the frame material, which the park now gives its boards apart from the posts. A larger near plane was also tried in Churn (2 units): it wasn't needed, and leaning all the way in it sliced the pieces nearest the eye, so Churn's stays 0.5. `Route` gained `corner`, a constructor argument with a default, so existing callers are unchanged. `hopChain` crossfades its cuts.

- **2026-10-20 (pacing):** from Churn's visual and performance pass (Churn's `docs/research/visual-performance-pass.md`), with the user's go-ahead.
  - **The measurement.** Churn's 30 fps ambient cap measured 28.8 fps on a 144 Hz display, swinging to 144 whenever anything moved. So every Stage rate is now a whole divisor of the measured refresh. "30" honestly reads as 28.8 there.
  - **The user's call on the ambient rate.** A game sets it per quality. Churn draws its living park at the display's rate on High.
  - **Stage contract additions,** all optional and trailing: `wake(until, why)` and `onFrame(fn, name)`.
  - **Other Stage additions:** `setLook` takes a `CameraRig`, `setAmbientRate`, `warm`, `why`, `refreshHz`, `halfHeight`, the `far` option, and partial angles in `setView`.
  - **Behavior changes:** hooks run after the camera moves. `FixedLoop` paces by divisor rather than averaging mixed intervals.
  - **Churn's forked Stage became a thin director over this one** (lights, menu, seat framing, views): Baker M1 step 2 for the Stage. Churn's forked `Store` and `Persisted` are still to go.

- **2026-10-20 (Spellbox keeps its engine):** Spellbox is not rebuilt on Baker Engine; its hand-rolled Canvas 2D engine stays. It may borrow only the layers that never draw (`kernel`, `math`, `pixel`, `runtime`, `audio`, `nav`, `physics`), never `render`, `art`, `world`, `scenes` or the pixel preset. M3 in ROADMAP.md is rewritten to match. The pixel preset is still proven by the M2 slice, which never depended on Spellbox moving over.

- **2026-10-20 (open source):** Baker Engine is MIT-licensed (`LICENSE`, `package.json`) and its repository is public, announced on the Baker Games devlog. `"private": true` stays: it only blocks an accidental npm publish, and games install from GitHub. Churn and Spellbox stay private.

- **2026-10-19 (facing):** `nav` gains `facing.ts`: `headingTo` and `Facings`, bodies turning to face a target or a heading and back to rest, closed form from the last look. Churn's pieces face what they strike with it. `SeatRig.frame` ignores a free area under a fifth of the screen. The park keeps Bun 1.1 m from the camera.

- **2026-10-19 (physics, and Bun in sight):** a new pure layer, `physics` (`bakeFlight`, `sampleFlight`): a throw simulated once (gravity, drag, a rocket kick, bounces, a body that leans along its path and rights itself to land) and played back from samples, solved to land exactly on its mark. Churn bakes one per piece fired out of its table's silos. `Hopper` takes `seen` and `home`; the park passes a camera-based `seen` and a new top-level `table` option (moved from `tree.table`), and Bun is 45 cm, not 85. It had been starting behind Churn's seat beside a path, where no burst was allowed, so it never moved and never showed.

- **2026-10-19 (the tree, seen from the seat):** Churn's rough patches after the great tree.
  - The tree gained a low `bough` that hangs leaves into a seat's view, root flare, and a thin outline.
  - Its leaf shade lies on the lawn, and `dapple(geometry)` lays it on what stands under it.
  - Cameras above the canopy cut it away (`uCut` collapses rig part 1).
  - Shaken leaves fall to eye height fast, then flutter, rest on `table` or the lawn, and fade. `shakeTree` returns when they're gone.
  - `Viewability` takes `blockers()` (scenery as balls); the park gives it trees, the great tree and passers-by.
  - The near pair keeps its 17 degrees down when it steps out.
  - `SeatRig` takes `showcase` points for circling.

- **2026-10-19 (a site and a great tree):** `CentralPark` takes `site` (the play area anywhere in the park, turned to its seat) and `tree` (a great tree whose canopy hangs over it, `shakeTree`). `players` went: Churn dropped its opponent figure. `ToonLook` gained `uLocal` and the `local()` helper, so place-patterned hooks hold under a moved or scaled scene; that fixed the grass and pond Churn's scaling had broken.

- **2026-10-19 (a park at a game's scale):** `CentralPark` takes `scale` (world units per meter, its fog with it) and `players` (people standing at the play area, `showPlayers`). Its near pair is placed by angle from the seat. A billboard's frame border is proportional on small signs. `SeatRig` takes `near`. All for Churn's board becoming a table-top set on a stone table in the park.

- **2026-10-19 (the seat as a default view):** `SeatRig` gained `circle(rate)` (a framed showcase turn for start menus). Its distance and lens center now ease. `frame` centers the points' projected outline instead of the pivot. Tests in `test/render.test.ts`.

- **2026-10-19 (ads for the seat):** for Churn's playable perspective view. `CentralPark` takes a `seat` and lays its inventory out for it: every board aimed at the eye (`Board.tilt`, `aim`), a near pair of low boards in the playing view, the edge boards moved off the view's center column, sightlines kept clear of trees. `Viewability` takes away HUD occluders (`ScreenRect`). `houseAds` can exclude the game it's shown in. The atlas grew to 4 x 5. Tests: `test/world.test.ts`, "Seen from a seat".

- **2026-10-19 (Bun rebuilt):** the rabbit moved onto an SDF pipeline (`art/sdf.ts`: smooth-min fused primitives, a cube-sphere shrink-wrap, normals from the field), the rig gained two-bone blending (`aBlend`), and `toon` gained a post-lighting `after` hook. 2,664 triangles and 21 ms to build at mid; gates in `test/sdf.test.ts`. The mesher lives in `art`, not `math`, since its output is a Three geometry and it has one user; the research doc's rule (extract when a second creature shares it) still governs anything more general.

- **2026-10-19 (the world layers):**
  - `nav`, `art`, `world` and `scenes` were built in the engine first, at the user's direction, rather than extracted from a game: a departure from "extract, don't design", made because the user wants these to serve several games (and the studio's ads) from the start. Churn consumed them the same day, behind its board, so they have one real user. Each stayed small; nothing was generalized beyond what the park uses.
  - `Stage.setLook(rig)` and `activeCamera`: a perspective look-around camera beside the orthographic one. A Stage contract change, approved by the user. `orbit` turns the rig's head while it's set.
  - Motion is closed-form wherever it can be (routes by distance, keyframed hops, `flight` arcs), on a `BackdropClock` that only advances while living. A still backdrop costs zero idle frames; measured in Churn.
  - No physics or navmesh library: authored path graphs and analytic arcs cover every actor (sizes and licenses compared in `research/world-systems.md`).
  - In-world ads: house creatives and invented brands painted in code, a source chain with no ad-blocker detection, IAB/MRC Intrinsic In-Game 2.0 viewability. Google creatives can't be drawn on 3D surfaces (cross-origin iframes, and policy): Churn's `docs/research/in-world-ads.md`.
  - Packaging: games consume the engine's TypeScript source through a `file:` link today, with `resolve.dedupe`, `server.fs.allow` and a `paths` map for three's types; `"sideEffects": false` added. A git dependency pinned to a tag replaces the link once this folder is a repository.

- **2026-10-15 (M0):**
  - The engine is named Baker Engine and lives in its own repository, `C:\Users\wsb98\.vscode\Baker-Engine` (the user's call).
  - One package with subpath exports instead of a workspace of packages (see Locked decisions).
  - `InstancedLayer` replaces five hand-written Churn layers with one spec-driven primitive; ring mode gets a built-in `aSpan` (start, seconds) attribute instead of each layer packing its own start time.
  - The Stage drops everything game-specific from Churn's version: lights, palette, board framing (now `fit(radius)`), the start menu's circling (now `turn(rate)` and `setShift(fraction)`), the single `onFrame`/`onRendered` slots (now hook sets), and the module-global time uniform (now `stage.uniforms`). It gains `dispose()` and a built-in capture mirror.
  - Fixed while extracting: a frozen clock inside an animation kept Churn's stage rendering at the display rate forever (measured 72 fps for nothing); Baker's renders one frame and sleeps. `FixedStep` counts 5 catch-up ticks where Spellbox's float drift counted 4. `Stage.dispose()` releases the WebGL context (Churn's Stage had no dispose, so its compendium viewer's second Stage leaks).
  - A doc-against-code audit after M0 found 13 discrepancies, none in the API; all were fixed the same night, including `tools/shot.ts` failing on a missing output folder and the architecture test missing side-effect imports.
  - Not extracted yet, on purpose: Churn's `Authority`, `Room` and server (they need the `GameRules` interface wired through, with Churn as the consumer: M1), Churn's piece kit and presenter, Spellbox's renderer and editors (they need the pixel preset: M2). See ROADMAP.md.
