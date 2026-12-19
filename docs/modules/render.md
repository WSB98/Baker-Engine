# render: Stage, InstancedLayer, picking, cutaway, post, screen reflections, surfaces, level blending, strategy camera

`baker-engine/render` · browser, Three.js · `src/render/` · tests: `test/render.test.ts`, `test/post.test.ts`, `test/screen-reflections.test.ts`, `test/surfaces.test.ts`, `test/relief.test.ts`, `test/blend.test.ts`, `test/strategy-rig.test.ts`, `test/cutaway.test.ts` · dev pages: `dev/stage.html`, `dev/post.html`

The engine draws with Three.js `WebGLRenderer` and an orthographic camera. 3D and 2D are the same renderer: a three-quarter view (`ISO`) for 3D scenes, a fixed straight-down camera (`TOP`) for 2D, and, in M2, a pixel preset on top of `TOP` (integer-scaled virtual resolution, indexed sprites). There is deliberately no renderer abstraction over Canvas 2D: see ARCHITECTURE.md, "Locked decisions".

## Stage

```ts
const stage = new Stage(canvas, {
  background: [0.95, 0.03, 230],          // OKLCH; null for a transparent canvas
  view: ISO,                               // or TOP for 2D
  pitch: [(35 * Math.PI) / 180, TOP.pitch], // orbit limits, radians
  zoom: [0.5, 6],
  pixelRatioCap: 2,                        // 1 is cheap, 2 is crisp
  capture: false,                          // dev pages: mirror frames for headless screenshots
})
stage.fit(6.2)                             // at zoom 1, the view's short side spans this radius
stage.scene.add(...lights, layer.mesh)
```

### Render on demand

The stage renders only while something is happening. Anything that changes the scene calls `stage.wake(until)`: render at least one frame, and keep rendering until `until` on the stage clock. When nothing is busy the animation loop stops and the GPU idles at **zero frames** (measured in `dev/stage.html`). `InstancedLayer` calls `wake` for you; game code calls it after moving things itself.

- `wake(until, why)`: `why` names the cause (`piece`, `fx`, `input`; default `wake`). Every rendered frame has a reason, read back as `stage.why`: the busy span's `why`, `turn`, `shift`, `rig` (a camera rig easing), `ambient`, `settle` (the first frame after busy ends), or `frozen`. With the profiler on it is counted as `why:<reason>`. A readout that says "29 fps ambient" answers "why is it slow" at a glance.
- `setAmbient(on)`: ambient motion (idle sways, bobbing, a living backdrop) keeps a lower frame rate going while nothing else animates, and sets `uniforms.uAmbient` to 1 so shaders can gate their idle motion on it. `setAmbientRate(fps)` (option `ambientFps`, default 30) sets that rate; 0 is every refresh.
- `setFrameCap(fps)`: the most frames a second; 0 is the display's rate.
- **Pacing (2026-10-20).** Both rates are whole divisors of the display's measured refresh (`runtime/pacing.ts`, `stage.refreshHz`): on 144 Hz, "30" is 28.8 and "60" is 72, every frame the same length. Before, a skip-if-too-soon timer made 30 an uneven 28.8 with 42 ms stragglers and 60 into 48. At every refresh, every tick renders: no slack check, which only ever dropped a frame whose callback came early after a late one (`due` in `runtime/pacing.ts`). A `wake` between frames draws the next refresh the cap allows, whatever the ambient rate, and the first frame after a busy span is drawn at once rather than waiting out the ambient period (an animation's last pose used to hold for up to 33 ms). While the loop runs, the clock holds each frame's timestamp (`FrameClock.hold`).
- `warm(object = scene)`: compile every shader `object` needs before it's shown, through `renderer.compileAsync`, off the frame where the browser has `KHR_parallel_shader_compile`; add the object once it resolves. Measured in Churn: the park appearing was a 0.7 s frame, and warmed it is under 0.1 s. Warming the whole scene at boot moves every effect's compile out of the frame where it first fires (a 20 ms stall on a first weapon).
- `freeze(t)` / `freeze(null)`: pin the clock. A frozen stage renders one frame and sleeps, since nothing can move; anything that changes the scene wakes it for one more.

### One clock, two sides

`stage.now()` is the CPU's time (seconds, from the stage's `FrameClock`), and `stage.uniforms.uTime` carries the same time to every shader on the stage. `uniforms` is a shared object: put `stage.uniforms.uTime` into a material's uniforms (layers do it automatically) and it updates with every frame. A tween started on the CPU and an effect started on the GPU at the same moment stay in step.

### Camera

- `setView(angles, { zoom, animate })`: glide to `ISO`, `TOP`, or any `{ pitch, yaw }`, turning the short way round. An angle left out stays where it is (a menu gliding to a pitch at whatever yaw its turntable reached).
- `orbit(dYaw, dPitch)`: drag the camera around its target, pitch clamped to the limits.
- `setZoom(z)`, `zoomBy(factor)`: orthographic zoom, clamped.
- `turn(rate)`: a turntable (radians a second); 0 stops, keeping the angle reached. Off under `prefers-reduced-motion`.
- `setShift(fraction, animate)`: slide the target sideways by a fraction of the view's width, leaving room for UI (Churn's start menu puts the board right of center). It shifts the frustum, not the camera, so the viewing angle never changes.
- `angles`: the current pitch and yaw, spin included; the rig's while one is set.
- `far` (option): the orthographic camera draws at least this far, for scenery beyond the fitted view. `halfHeight`: half the view's height at zoom 1, for laying UI out against the fitted board.
- `setLook(rig | null)`: render through a `CameraRig` instead of the orthographic camera. A rig has a `camera`, `angles`, `orbit(dYaw, dPitch)` (a drag, in the rig's own convention), an optional `zoomBy`, and `update(dt, width, height)`, which places the camera and returns whether it's still moving; the stage keeps drawing (reason `rig`) until it settles, and snaps it under a frozen clock. While set, `orbit`, `zoomBy` and `angles` go to the rig. `activeCamera` is whichever camera frames render through; pass it to anything that measures the view (viewability, picking). Added 2026-10-19 for `LookRig`, with the user's go-ahead for a Stage contract change; widened to any rig on 2026-10-20 so Churn's `SeatRig` runs on this Stage.
- `LookRig` (`look.ts`): a perspective camera standing at `rig.eye` and turning its head, for "standing in the middle of the room". A drag grabs the world: the head turns with it.
- `SeatRig` (`seat.ts`): a perspective seat at a board, for a view you can play from (Churn's board).
  - **Motion:** horizontal input orbits the seat round a pivot within yaw limits, vertical input tilts the head, `zoomBy` leans in and out, and `home()` sits back. Every input moves a target the camera eases toward, and `update(dt)` returns whether it's still easing, so a render-on-demand loop keeps drawing until it settles.
  - **Framing:** `frame(width, height, insets)` bisects for the nearest distance at which the `frame` points fit the screen minus the UI's insets. It lens-shifts the image (`setViewOffset`) so the points' projected outline, not the pivot, is centered in that area. A board's near side projects larger than its far side, so centering the pivot left room unused above the far edge: centering the outline made Churn's board about 15% bigger on desktop. Four alternating passes of bisect and recenter converge. The board fills the gap between a HUD's bars at any aspect ratio without the view tilting to get there. Distance and lens center ease like every other input, so a HUD that changes height glides the board rather than popping it.
  - **Clip planes:** `near` and `far` options. Churn's park is drawn 14.3 times larger than meters, so it uses 0.5 and 4000 for depth precision across the bigger world.
  - **Showcase:** `circle(rate)` turns the seat round the pivot with no orbit limits, for a start menu. While it's set, `frame` fits the points at eight angles of the turn, so the board stays clear of a menu card at every angle. A free area under a fifth of the screen's width or height (UI over most of it) is ignored, and the whole screen is framed, rather than backing the seat off as far as it goes. `showcase` (option) is what it fits instead, when the showcase should show more than play needs: Churn's is the table top's edges as well as the board. `home()` comes back the short way, dropping whole turns.
  - **Tests:** in `test/render.test.ts`.

### Hooks, metrics, teardown

- `onFrame(fn, name)`: runs before each render with the stage time, after the camera has moved (glides, the rig), so labels projected over the scene and viewability measure this frame's view: where CPU tweens move things. `name` is its profiler scope. Returns its remover. A `wake` from inside a hook only extends the busy span; it never asks for another frame by itself.
- `onRendered(fn)`: runs after each render: metrics, captures. Returns its remover.
- `setPipeline(draw | null)`: draw each frame through `draw(renderer, scene, camera)` instead of `renderer.render(scene, activeCamera)`; null goes back. One at a time; it wakes the stage (reason `pipeline`). `PostPipeline` installs itself with it. Added 2026-11-18 for the post pass; with no pipeline set, a frame is exactly what it was.
- `frames`, `renderMs`, `drawn` (`{ calls, triangles }` of the last frame), `why`, `refreshHz`: a metrics readout's source. With the profiler on, each frame reports `update` (camera and hooks, each hook its own scope) and `render` scopes, `draws`, and its `why`.
- The drawing buffer is resized only when the canvas size or pixel ratio actually changed (a resize clears it).
- `displayRatio`: device pixels per CSS pixel the stage draws for (the screen's, up to `pixelRatioCap`). `setBufferScale(scale)`: draw `scale` times coarser than that and let the page upscale the canvas (give it CSS `image-rendering: pixelated`). `PostPipeline` sets it so the drawing buffer is its internal resolution (added 2026-11-18; 1 is the default and what disposing the pass restores).
- `dispose()`: stops the loop, disconnects the resize observer, removes the capture mirror, frees Three's resources and releases the WebGL context (`forceContextLoss`; browsers cap live contexts per page).

## InstancedLayer: the batching primitive

One draw call for any number of similar things. A layer is an `InstancedMesh` over one geometry, with a `ShaderMaterial` and per-instance attributes you name. It works in one of two modes.

```ts
const bars = new InstancedLayer<Bar, 'aPos' | 'aFill'>(stage, {
  mode: 'sync',                            // mirror a list
  geometry: new PlaneGeometry(1, 0.1),
  capacity: 64,
  attributes: { aPos: 3, aFill: 1 },       // name -> floats per instance (1..4)
  vertexShader, fragmentShader,            // declare uTime and your attributes
  uniforms: { uColor: { value: ... } },
  material: { depthTest: false },          // default: transparent, depth writes off
  renderOrder: 2,
  write: (bar, i, a) => {                  // called once per item; write into the attributes, no allocation
    a.aPos.setXYZ(i, bar.x, bar.y, bar.z)
    a.aFill.setX(i, bar.hp / bar.max)
  },
})
stage.scene.add(bars.mesh)
bars.sync(currentBars)                     // every update: the layer shows exactly these
```

```ts
const bursts = new InstancedLayer<Burst, 'aAt'>(stage, { mode: 'ring', ... })
bursts.emit({ at }, 0.7)                   // play for 0.7 s from now; or emit(item, seconds, at)
```

- **Sync mode** (`sync(items)`): the layer mirrors a list, rewriting every instance and setting the drawn count. For things that follow state: health bars, shields, highlighted tiles, sprites.
- **Ring mode** (`emit(item, seconds, at?)`): fire and forget. Each emit takes the next slot in a ring and stamps its start and duration into the built-in `aSpan` attribute (a `vec2`); the vertex shader computes `t = (uTime - aSpan.x) / aSpan.y` and animates from it, so nothing runs per frame on the CPU. The layer keeps the stage awake until the effect ends, at its full rate. `emit(item, seconds, at, { keepAwake: false })` asks for one frame instead, so the item plays on the frames the stage draws anyway: for a steady emitter on a scene ambient motion already redraws (Ensonya's bow spray, 2026-12-18), which would otherwise hold the stage at the display's rate whatever the ambient rate. When the ring is full the oldest is overwritten: size `capacity` for the busiest moment. `clear()` empties it.
- Calling the other mode's method throws, naming the right one.
- `frustumCulled` is off: instances are placed by attributes the CPU's bounding box never sees.

Shader contract: the layer always provides `uniform float uTime` and, in ring mode, `attribute vec2 aSpan`; your GLSL declares them along with your own attributes. End fragment shaders with `#include <colorspace_fragment>` so colors match the rest of the scene.

**Why it exists:** Churn hand-wrote this five times (tile markers, health bars, strike bolts, ultimate effects, shield bubbles), each with its own capacity, attribute packing, start-time convention and wake call. The pattern was identical; only the geometry, attributes and shaders differed. A layer spec is just those differences. It is also the planned sprite batcher for the pixel preset.

## Painter: pictures for the UI

`Painter` (`painter.ts`, added 2026-12-15 from Churn's `scene/portrait.ts`): one offscreen renderer for every still picture a game's UI draws, made on the first job and kept, with jobs queued one at a time and the canvas shrunk to a pixel between them. A fresh renderer per picture means a new WebGL context with every shader compiled again (Churn measured 107 ms of frozen page for one turntable). A job sizes the canvas, draws one picture or a sheet of cells (`setViewport`, `setScissor`) and reads it back once. A job that throws rejects alone; `dispose()` lets the queued jobs finish, frees the renderer and refuses later ones. `webglPainter()` is a painter on `offscreenRenderer()` (transparent, antialiased, pixel ratio 1, `preserveDrawingBuffer` so it can be read back); `new Painter(make)` takes any renderer with `setSize` and `dispose`, which the tests use. The page's Stage is never involved, so an idle stage stays idle while a picture is painted. Ensonya RTS's ruler portrait is the first user; Churn could switch to it, which is Churn's own change.

## Picking

- `rayAt(camera, canvas, clientX, clientY)`: a `Raycaster` from the camera through a pointer position.
- `pickGround(ray, y = 0)`: where that ray meets the horizontal plane at height `y`, or null. Picking a floor is one plane test, not a raycast against every tile.

For meshes, raycast the returned ray against them as usual (Churn's piece layer maps an instance id back to a piece).

## Cutaway: a close camera among buildings

`render/cutaway.ts`, added 2026-12-17 for Ensonya's street band. It answers two questions for a camera close among buildings: what to cut so the focus shows, and where the camera may stand.

**What to cut.** It cuts like a section drawing of a house, not like a hole:

- The cut covers a wedge in plan from the lens to the focus. The wedge is `width` either side at the focus and widens by `spread` per unit back toward the lens, as the view does.
- Inside the wedge, anything built above the cut's height is discarded.
- The cut's height is the lower of two things:
  - the line from the lens to a figure's `head` at the focus, less `margin`;
  - what a building keeps: only `floor` from the lens out to `kerb` of the way to the focus, then easing up to `storey` over the next fifth. What stands near the lens covers the bottom of the frame, in front of the ground the focus stands on, so only a kerb or the paving stays there. Ensonya uses `kerb` 0.75 and `spread` 1, so the whole frame is cleared to the kerb for three quarters of the way.
- Toward the wedge's sides the height rises smoothly out of sight. As `strength` falls from 1 to 0, it rises the same way.

So walls are sliced from the roofs down. Nothing is dithered or faded, nothing is sorted, and the edge moves smoothly with the camera.

The functions:

- `cutawayHeight(shape, eye, focus, strength, x, z)`: the height a built point at (x, z) may reach. It is Infinity outside the wedge, behind the focus, behind the lens, or at strength 0.
- `isCutAway(...)`: the same test for a point.
- `cutawayGlsl(shape)`: the shader version, with the shape's numbers baked in.
  - `head` declares `uniform vec4 uCut` (the focus in xyz, the strength in w) and the test.
  - `body` discards. It reads the material's `vWorld` varying and three's `cameraPosition`.

A click tests the same thing the frame draws, so a click never lands on a wall that is not on screen. Draw people and anything held with a material that does not have the cut.

**Where the camera may stand.** `clearBoom(focus, eye, inside, steps = 16)` treats the line from the focus out to the camera as a boom, like a third-person camera's spring arm. It returns how far out along that boom (0 at the focus, 1 at the camera) the camera can stand before it meets something that `inside(x, y, z)` reports.

- The boom first leaves whatever the focus itself stands in, so a focus inside a house still gets its whole boom.
- The caller snaps in to the result at once and eases back out.

Ensonya feeds `inside` from its buildings' footprints and tops (`World.insideAt`).

It replaced Ensonya's earlier cutaway. That one was a dithered cone round the line to the target, plus everything within 0.85 of the way from the lens. Its Bayer rim showed on walls as columns of dots, and it took whole facades that hid nothing.

## Post: the stylizing pass

```ts
const post = new PostPipeline(stage, {
  height: 360,                             // about this many rows, upscaled crisp; 0 is native
  posterize: 7,                            // levels per channel, in display space; below 2 is off
  dither: 0.6,                             // 0..1, a 4x4 Bayer dither before quantizing (needs posterize)
  outline: 1,                              // 0..1, lines at silhouettes and folds, from depth alone
  outlineColor: [0.18, 0.02, 260],         // OKLCH
  fog: { color: [0.62, 0.03, 240], near: 6, far: 70 },   // world units from the eye; null is none
  vignette: 0.35,
  grain: 0.12,                             // moves with the stage clock (uTime)
})
post.set({ posterize: 0 })                 // live, from a settings menu: the rest keep their values
post.setEdgeGlow([0.84, 0.13, 88], 0.3)    // a colored glow in from the edges (an effect, a hit); 0 is none; per frame is fine
post.setStreaks(1)                         // speed lines down the screen's sides, 0..1
post.size                                  // { width, height, scale }: the internal resolution now
await post.warm()                          // instead of stage.warm() while the pass is on
post.dispose()                             // off the stage, GPU resources freed
```

`post.ts` (`PostPipeline`, `postSize`, `mergePost`, `POST_DEFAULTS`). The look of Lethal Company and Machine Party, and the start of the pixel preset (M2): the scene renders into a render target with a `DepthTexture` at a low internal resolution, then one fullscreen triangle with one `ShaderMaterial` does everything else, straight onto a canvas whose drawing buffer is that same resolution (`Stage.setBufferScale`); the page upscales it crisp. The cost is one extra draw call, counted in `stage.drawn`.

- **Square pixels.** `height` is a request: the scale is the nearest whole number of screen pixels per pixel (`postSize`), so every pixel is the same square. A fractional scale mixes 2- and 3-pixel columns that crawl as the camera moves. The page stretches the remainder (under one pixel). A resize or pixel-ratio change refits it on the next frame; the check is a few compares.
- **Per internal pixel, nothing at screen size.** Every per-pixel cost in the pass, and the drawing buffer itself, is at the internal resolution. Two earlier designs were measured against on 2026-11-18 for a player at 1440p with hardware acceleration off: a composite per screen pixel repeated its 13 depth reads 16 times over, and a screen-sized buffer with a blit into it still cost a full-screen pass plus the browser reading the whole frame back to composite it (about 15 MB a frame). No MSAA on the target: hard pixel edges are the look, and a resolved depth would put lines between surfaces.
- **Edge glow and speed lines** (`setEdgeGlow`, `setStreaks`), mixed in display space after the vignette. As page overlays (a blurred full-screen shadow, an animated mask) they repainted the whole screen every frame on a software renderer; here they are two uniforms.
- **Outlines from depth alone,** no normal buffer and no second geometry pass. Depth as nearness (1/z under perspective, -z under orthographic, from the camera's inverse projection, so any near, far, lens shift or projection works) is affine across a plane on screen, so its second difference is zero on every flat face at any angle. Per neighbor pair, a silhouette is the neighbor sitting behind this pixel's plane (the line goes on the near pixel only), and a fold is the change of slope across the pair, a jump cancelled out (the line goes on the crest: the nearer pixel of a ridge, the farther of a valley). Both are measured in slope units (a change in tan of the surface's tilt), so the thresholds hold at any resolution and distance. Precision falls with distance, as depth does; fog drawn over the lines hides it.
- **Fog** is distance from the eye under perspective, so it doesn't slide as a wide view turns (three's own fog is planar), and distance from the camera plane under orthographic, whose eye the Stage parks at least 30 units back: set orthographic fog ranges from there. The cleared background counts as infinitely far, so fog swallows the sky.
- **Color.** The scene renders into the target linear and untone-mapped (three does this for any render target), into half floats where the GPU can render them (8 bits otherwise), so light above 1 survives to the tone mapping and darks don't band. The pass tone maps and encodes itself (`finishDefines`, from the renderer's settings), as three would have on the canvas, then works in display space: vignette, grain, and posterize with dither, where equal steps look equal. Under the pass every material is tone mapped, including `ShaderMaterial`s that leave out the tone-mapping chunk (they were not when drawn straight to the canvas); with the default `NeutralToneMapping` the difference shows only above about 0.76.
- **Live options.** Every option is a uniform: `set` never recompiles and allocates nothing per frame. It wakes the stage (reason `post`).
- **Warm through it.** three compiles a material differently for a render target than for the canvas, so `stage.warm()` would compile variants the pass never draws; `post.warm(object)` compiles the right ones, and the pass.
- **Measured 2026-11-18** (`dev/post.html`, 155 draws of scene): on an RTX 3080 (Chrome, ANGLE D3D11) at 924x558, a synced frame took 1.9 ms direct and 1.5 to 1.7 ms through the pass with every effect on: the pass is lost in the noise. Under headless swiftshader at 1400x820 it adds about 30 to 50 ms, which is the software rasterizer filling a full-screen pass, not a GPU number.
- **Tests:** `test/post.test.ts` (sizes, option merging). The shader is checked by eye on the dev page.

## Screen reflections

```ts
const reflections = new ScreenReflections(stage, {
  late: [sea, pools],                      // the reflecting surfaces, drawn after the copy
  onRefused: () => (strength.value = 0),   // once, if this browser refuses the copy
})
reflections.start()                        // false if refused; the frames go through it from now on
reflections.stop()                         // the stage's own frame again (a band's hand-over, not per frame)
// In the surface's shader: screenRayGlsl() in its head, its uniforms in its uniforms:
//   vec4 hit = screenHit(p, reflect(-V, vec3(0.0, 1.0, 0.0)), 1.5);
//   vec3 seen = sceneColorAt(hit.xy);    // hit.z: 1 a hit; hit.w: the share of the reach it took
```

`screen-reflections.ts` (`ScreenReflections`, `screenRayGlsl`). A surface that mirrors what is on screen (screen-space reflection), for one copy of the canvas a frame and no draw call. Its first user is Ensonya's water (2026-12-16), whose research note has the techniques weighed, the prototypes and the shots (`docs/research/2026-12-16-water-reflections.md` in Ensonya RTS).

### How the frame is split

`ScreenReflections` draws the stage's frame through its `Pipeline`, in three steps:

1. Everything but the late objects, on the canvas, as the stage draws it.
2. `blitFramebuffer` copies the canvas's colour and depth into two textures the module owns. A blit is a copy, not a draw: no draw call, no full-screen pass, and the canvas's MSAA is resolved on the way.
3. The late objects, on the canvas over step 1, depth-tested against it and nothing cleared. A reflecting surface among them reads the copy (`uniforms`) to march its reflected rays (`screenRayGlsl`).

- **Late objects**: the ones named in `late`, and anything with a transparent material (lights, smoke, weather, a chunk mid-fade), found by a scan every 30 frames. They move to layer 31 for the frame alone and back after it, so a raycast between frames sees every object where it was (Ensonya checked 2,400 objects across 10 frames, and clicks on ships and people with the split running).
- **Every object is still drawn once**, in one of the two draws; `stage.drawn` counts both.
- **Start and stop at a hand-over, not per frame.** `start` sets the stage's pipeline and `stop` clears it. A game runs it only where the reflection shows (Ensonya: the local and street bands, its strength eased to 0 before the hand-over).

### Why the copy is a WebGL blit into textures of its own

three has no copy from the canvas's depth, so the copy is raw WebGL, made with the renderer's own context (`renderer.getContext()`): an RGBA8 colour texture, a DEPTH24_STENCIL8 depth texture and a framebuffer holding the two. They are made on the first frame and again whenever the drawing buffer's size changes (the old ones deleted), and freed by `dispose`. three is handed them as `ExternalTexture`s (`uSceneColor`, `uSceneDepth`): three binds an external texture where a shader samples it and never uploads, sizes or frees it. Only public three APIs are used (`getContext`, `ExternalTexture`, `resetState`, `getDrawingBufferSize`, `render`, `setRenderTarget`), so a three upgrade cannot move anything the module reaches into; a test fails if the module's source names one of three's internal fields.

The first version (2026-12-16, the same day) blitted into a `WebGLRenderTarget` and reached its framebuffer through `renderer.properties.get(target).__webglFramebuffer`, three's own bookkeeping. The owner asked for the public route. Timed side by side in the game at 2560 by 1440 (eight timings a view, both orders) the two cost the same within the run-to-run noise, and their shots are identical to the byte, so the internal route is gone.

### Handing three's state back

three keeps a cache of the GL state it last set, and skips a call it thinks is already made. So anything bound outside three must be left as three believes it is:

- **After each blit**: the module binds the draw framebuffer to its own and the read framebuffer to the canvas, blits, then binds both back to the canvas. That is what three's cache holds after drawing to the canvas: three binds its read framebuffer back to the canvas after each of its own uses. No texture unit is touched in a frame. Checked in the game: right after a split frame three drew into a target of its own and read it back correctly, no GL error.
- **When the copy is made** (the first frame and a new size): making textures binds them, so the module calls `renderer.resetState()` after, and three sets every state again on its next draw.
- **Rebinding was timed against `resetState` after every blit**: the same GPU time, and resetState took up to 0.4 ms more of the CPU's frame at 2560 by 1440. So rebinding it is.

### When it does not run

- **The blit is refused.** A blit copies depth only between the same formats, and the canvas's depth format is the browser's choice: Chrome on Windows keeps it as DEPTH24_STENCIL8 though the context asks for no stencil (a blit to DEPTH_COMPONENT16, 24 or 32F was refused there). The first blit is checked with `gl.getError`, and a framebuffer the context will not complete counts the same. Refused, the stage's frame is back for good and `onRefused` runs before the late objects draw, so the caller can put its surface back that same frame. There is no fallback that draws the scene into a target and copies it with a full-screen pass: that cost over 1 ms at 2560 by 1440.
- **The context is lost.** Every frame while it is lost is drawn the stage's way and nothing is refused. The copy's textures are forgotten (`sourceTexture` null); after the context is restored, the next frame makes them anew and checks its first blit again. Checked in the game with `WEBGL_lose_context`: the reflection came back with no GL error.
- **A weaker GPU.** The module has no guard of its own: a game drops it with its other costly extras. Ensonya builds it on its desktop tier only.
- **Under a camera that is not perspective** (the depth's distance is the perspective one): the frame is the stage's.
- **Next to another pipeline**: the stage takes one, so it cannot run with `PostPipeline`. Joining the two would change the Stage contract: ask first.
- **The scissor test**: a blit is clipped by it, so a game that leaves it on gets a part copy. Nothing in Baker leaves it on.

### What it cannot reflect

- **What is off screen**, above the top edge or behind something nearer the eye. The ray leaves the screen or passes behind a surface by more than its step, and the surface keeps its own colour there.
- **The late objects themselves**: anything transparent, such as a lamp's glow at night, is drawn after the copy, so the water does not show it.
- **Undersides** (a jetty's deck from below): the screen never saw them.

### The march and the colour

- **The march** (`screenRayGlsl(steps = 20, halvings = 4)`): steps that grow with distance, then halvings where the ray first passes behind a surface; behind by more than its step is hidden, not hit. The ray is projected once into clip space, where it is still a straight line, and depth is read with `textureLod`: written with a matrix per step and `texture()`, D3D's compiler likely unrolled the loop and the shader cost 0.24 to 0.74 ms more at 2560 by 1440 even with the march skipped.
- **Colour.** The copy is the canvas's, tone-mapped and sRGB-encoded; `sceneColorAt` decodes it (`uSceneEncoded`, from the renderer's output colour space). With `NeutralToneMapping` the colour is the scene's own below 0.76.

### Cost

Ensonya's water in the game, the public route, GPU timer queries in a visible full-screen window at 2560 by 1440 (RTX 3080, Chrome through D3D11), 12 timings a view, medians and the range:

| View | Frame without | Added | Of which the split and blit | Of which the march | CPU added |
|---|---|---|---|---|---|
| Street | 1.25 ms | +0.31 (0.06 to 0.47) | 0.20 | 0.08 | 0.15 |
| Local, 4 units | 1.30 | +0.41 (0.28 to 0.68) | 0.21 | 0.19 | 0.10 |
| Local, 16 units | 1.12 | +0.37 (0.21 to 0.89) | 0.21 | 0.16 | 0.15 |
| A lake, 6 units | 1.28 | +0.28 (0.06 to 0.42) | 0.20 | 0.07 | 0.15 |

No draw call is added. The lab, with less drawn after the split, read 0.22 to 0.29 ms at the same size, and 0.17 at 1920 by 1080. On a GPU kept busy by other programs, an earlier round in the game read 0.40 to 0.62.

### Wiring it into a game

1. Make it once the reflecting surfaces exist, on the tiers that can afford it: `new ScreenReflections(stage, { late: [surfaces], onRefused })`. `onRefused` turns the surface's reflection off.
2. Add `screenRayGlsl()` to the surface's shader head and spread `reflections.uniforms` into its uniforms. In its fragment, `screenHit(p, r, reach)` and `sceneColorAt(hit.xy)` give what the ray met; blend it by a strength the game owns.
3. Each frame, from the game's own state (a band, a distance): `start()` where the reflection shows, `stop()` where it does not, and ease the strength to 0 before stopping, so the hand-over is not seen.
4. `dispose()` with the surface.

Packaging, three upgrades and what to test on each platform before a release: Ensonya's research note, "Packaging, long term".

- **Tests:** `test/screen-reflections.test.ts`, with a stand-in renderer and GL: draw order and layers; the copy's textures are external, sized with the drawing buffer, the old ones freed; the framebuffers bound to the canvas after a frame, no texture unit touched in a steady frame, the state cache reset only when the copy is made; a refused blit and an incomplete framebuffer; a lost and restored context; dispose; the orthographic pass-through; none of three's internals named; the GLSL. The picture, the state hand-back and the context loss are checked in Ensonya in a browser.

## Surfaces: what a face is made of

`render/surfaces.ts` (2026-12-14, for Ensonya's street level). Sixteen surfaces drawn by the fragment
shader over a face's own colour, from world position, with no image files: `brick`, `ashlar`,
`rubble`, `plaster` (mottled, weather streaks, and up close, gone by 3.5 cm a pixel, a few patches
fallen away to brick, muted toward the plaster), `timber` and `planks`
(grain, seams, lapped boards), `shingles`, `slate`, `thatch`, `tile` (pantiles), `moonstone`
(dressed blocks, milky veins, a pearly sheen at grazing angles), `bark` (ridged plates about 45 cm
across between furrows that wander as they climb; on a pale face, a birch's smooth bark with dark
dashes across it), `stucco` (plaster's wear
fallen away to pale dressed stone) and `limewash` (plaster's mottle and streaks, worn thin but never
through). The three lime finishes let a game choose what its builders' walls are under the lime.
Two pave flat tops: `setts` (20 by 12 cm stones in rows, worn round) and `flags` (slabs about 85 by
60 cm, set off at random).

```ts
import { SURFACE_GLSL, surfaceCode } from 'baker-engine/render'

// Geometry: one float a vertex, 0 for none; the odd code lays timber and planks level.
geometry.setAttribute('aSurface', new Float32BufferAttribute(codes, 1))
// Vertex: `attribute float aSurface; flat varying float vSurface; vSurface = aSurface;`
// Fragment, before lighting, the first two outside any branch (they take derivatives):
//   vec2 uv = surfaceUV(vWorld, normalize(vNormal), uUnit);   // uUnit: world units a metre
//   float px = surfacePixel(uv);
//   base = surfaced(base, vSurface, uv, px, vWorld, normalize(vNormal));
// Or with how exposed the point is, 0 to 1 (a wall's foot and corners), where the game knows it:
//   base = surfacedWorn(base, vSurface, uv, px, vWorld, normalize(vNormal), vWorn);
```

- **Wear where walls wear** (2026-12-14). `surfacedWorn` takes `worn`, 0 to 1: 1 at a wall's foot
  (splash, rising damp) and its corners (knocks). The lime finishes' patches gather there, over a
  faint damp stain; `surfaced` is `surfacedWorn` at 0, the even wear of before. Baker can't know
  where a wall's foot is; the game works it out from its own geometry and carries it in a varying.
- **Fixed the same day:** `limewash`'s thinning showed at every distance (now up close only, like
  the rest); a thin vertical stripe at each 64th of a turn round a tower, where the pixel measured
  across the face jumped with the rounded direction (`surfacePixel` now takes the measure up the
  face there); parallel walls showing one pattern joint for joint (each wall's plane, to the half
  metre, now shifts its pattern along the face).

- **On the face, by its normal.** A wall's coordinates run level round it and straight up; a roof's
  run along its eaves and up its slope (height over the slope's sine); a top takes the ground's axes.
  So courses stay level on any building turned any way, and no geometry needs UVs.
- **The face's direction to the nearest 64th of a turn** (2026-12-14, for trunks). The coordinates
  across a face are a dot product with a world position thousands of metres out, so on a
  smooth-shaded curve (a trunk, a round tower), where the normal turns across the face, they swung
  metres a pixel and every pattern faded away. Rounded, they hold still across each sliver of the
  curve, with a seam between slivers. A flat face keeps one direction; the rounding is offset off the
  axes, so a wall square to them never flickers between two. Taking the plane from `dFdx` of the
  position instead was tried and dropped: at those distances it is noisy enough to speckle a wall.
- **Fading by screen size.** Each surface has a cell (a brick course 7.5 cm, an ashlar course 38 cm);
  it fades to the plain colour between a quarter and a half of a cell a pixel, measured with `fwidth`,
  and returns early past that, so far faces cost one branch. Patterns keep their average near 1, so
  the fade doesn't shift the colour. Plaster's cell is its mottle's (30 cm), so a plastered wall keeps
  its weathering out to about 10 units in Ensonya; the brick in its worn patches fades on its own.
- **Joints at least a pixel wide** (`sfJoint`: 0.6 of a pixel each side): a 1 cm mortar joint is under
  a pixel from the street, and drawn true to size it averages away and the wall reads flat. Dressed
  stone (ashlar, moonstone) also darkens toward its edges over 4 cm. Mortar (`sfMortar`) is a grey of
  the face's own lightness, never darker than lime mortar in shade (0.09 linear), so the courses of
  soot-black or basalt stone still read (2026-12-14).
- **Light from above** in every pattern: the joint under a course is shadowed, a block's top edge
  catches light, a shingle course is shaded under the butts of the one above, a pantile's crown is lit.
- **Not for moving things.** Patterns are fixed to the world, so on a ship or a cart they would slide
  across it; give those no surface.
- **Measured** in Ensonya (its `docs/ARCHITECTURE.md`, Budgets): 0.1 to 0.4 ms of a frame with a house
  filling a 1024 by 768 view, on the desktop it was built on.
- **Tests:** `test/surfaces.test.ts` (codes distinct, a pattern and a cell for every surface). The
  look is checked by eye on Ensonya's terrain page.

### Relief: the surfaces' shape, for the light

`render/relief.ts` (2026-12-18, for Ensonya's street band against the owner's Stolen Realm
reference). The surfaces above are colour only, so the light sees a face as flat. `RELIEF_GLSL` gives
each pattern a height and works out its slope in the same cell the colour found: a block's face
rounding down to its joint (brick, ashlar, moonstone, setts, flags), a domed stone (rubble), a V at a
plank's seam or a lapped board's proud lower edge, a shingle or slate course as a wedge with its butt
a step proud of the course below, a pantile round across, thatch ridged along the slope in 34 cm
courses, lime's shallow lumps, bark's rounded plates. Timber has none (its edges are geometry).

```ts
import { RELIEF_GLSL, SURFACE_GLSL } from 'baker-engine/render'

// Fragment head: SURFACE_GLSL, then RELIEF_GLSL (it uses sfJoint, sfCell and the noise).
// Body, with the colour's uv and px:  vec3 R = surfaceRelief(code, uv, px, N);
// After lighting:                      col = reliefLit(col, N, R, uLight, 0.8);
```

- **One evaluation, analytic.** The slope comes from the distance to the cell's nearer edge the
  pattern already measures; only thatch and lime take one or two more noise samples. No texture.
- **It fades with its pattern** (a quarter to a half of a cell a pixel) and returns early past it. A
  rounded edge is at least 1.5 pixels wide, so its slope eases off with distance instead of aliasing.
- **Light over the bands.** A toon terminator is a step: tilting the normal well inside it changes
  nothing. `reliefLit` scales the lit colour by how much more or less the relief faces the light and
  the sky than the face: `1 + strength * (clamp(dot(R - N, L), -0.5, 0.5) + 0.35 * (R.y - N.y))`. An
  arris toward the sun brightens, the joint under a course darkens, in shade as in light, and the
  face's own bands, so every silhouette, stay the geometry's. `toon()` is unchanged: a material
  applies it in its `after` hook.
- **The axes** match `surfaceUV`: across the face at the same rounded 64th of a turn, up the face
  (up a roof's slope), the ground's x and z on a flat top. One metre of `uv` is one metre along each.
- **Tests:** `test/relief.test.ts`: a relief for every surface in the list's order; every course
  pattern's size, joint, bond and wander the colour's own, so an arris never falls across a block's
  face; the face's turn rounded as `surfaceUV` rounds it.
- **Measured** in Ensonya (its `docs/ARCHITECTURE.md`, Budgets, 2026-12-18).

## Noise: one hash and one value noise for shaders

`NOISE_GLSL` (`render/noise-glsl.ts`, 2026-12-14) defines `bakerHash(vec2)`, 0 to 1 without sin
(Dave Hoskins' hash12, stable at the large cell indices a city's walls reach), and
`bakerNoise(vec2)`, value noise smooth between whole-number cells. It is wrapped in
`#ifndef BAKER_NOISE`, so a shader may include it and `SURFACE_GLSL` (which includes it) both. The
surfaces had it as `sfHash` and `sfNoise`; Ensonya's heightmesh has the same code as `roadHash` and
`roadNoise`, and can include this instead.

## Level blending

`render/blend.ts` (2026-12-14, from Ensonya's smooth detail work, its `docs/OUTLINE.md` section 19
step 2). Detail levels that hand over without a visible swap, at no extra draw call and no extra
pass.

- **The fade.** Two levels in flight draw at once, each discarding the pixels the other keeps: a 4
  by 4 ordered dither on screen (`LEVEL_FADE_GLSL`: `levelDither`, `levelHidden`). The incoming level
  shows where the dither is under its share `t`; the outgoing, given `-(1 - t)`, where it is not, so
  every pixel is drawn by exactly one of the two. Opaque all the way through: no sorting, depth stays
  true, shadows and outlines need nothing of their own. A fade is one number: 1 (or -1) shown, 0
  hidden.
- **Per object.** `fadeByObject(material)` adds a `uLevelFade` uniform, set before each draw from the
  object's fade (`setFade`, `fadeOf`; three re-uploads the uniforms only when it changed), and runs
  the fragment stage's own `main` whole before the discard, so derivatives inside it never meet a
  discarded neighbour. `setFade(object, 0)` also hides the object: a level faded out costs no draw.
- **Per instance.** `fadeByObject(material, { instances: true })` also discards by each instance's
  own fade, which `setInstanceFade(mesh, i, fade)` keeps in a `BatchedMesh`'s colour alpha (three's
  own colour code leaves the alpha alone); the vertex stage calls `levelPassInstance()`
  (`LEVEL_INSTANCE_GLSL`). `InstanceFades` eases many instances in and out on their own over a set
  time, for detail that comes and goes one piece at a time (Ensonya's street level).
  `fadesByInstance(material)` says whether a material was written so.
- **By size on screen.** `LevelFade` picks a level from a share of the screen's height
  (`screenShare(size, distance, camera)`), with hysteresis as three's `LOD` measures it (a level
  steps finer at `edge / (1 - hysteresis)`), and eases the hand-over over `seconds` (smoothstep). At
  most two levels draw at once; a level wanted mid-fade waits for it to end, and turning back
  mid-fade runs the same fade backwards. A frozen clock (`dt` Infinity) snaps, and the first step
  places a level without a fade.
- **`BlendLOD`.** An `Object3D` of levels for an area of scenery (a chunk), measured from the area's
  nearest point, so everything in it changes level the same whichever way the camera faces. Not
  three's `LOD`: `update(camera, dt)` is called once a frame by the game, and returns whether a
  hand-over is still in flight, so the game keeps the stage awake until it ends.
- **Morph.** Where a game's levels correspond vertex for vertex, `LEVEL_MORPH_GLSL` gives
  `levelShareAt(world)` (a world unit's share of the screen at a point) and `levelMorph(share,
  span)`, how far a vertex has gone toward its next level; the finer level is then already the
  coarser's shape when the fade starts (Ensonya's `kit/model.ts` `withMorph`).
- **Cost.** A shader discard on the materials written for it, and for two levels in flight both
  drawn for `seconds` (0.4 by default). Measured on Ensonya's terrain page: the same draw calls and
  triangles at each band once settled.
- **Tests:** `test/blend.test.ts` (16 distinct thresholds, complementary coverage at any `t`,
  hysteresis, a timed hand-over, reversal, a third level waiting, the frozen clock, bearing
  independence, instance fades, the material written). Verified on the GPU in Ensonya: a chunk held
  at a 50/50 hand-over drew 145 of 287 changed pixels from one level and 142 from the other, none
  from neither.

## Strategy camera

`render/strategy-rig.ts` and `render/strategy-controls.ts` (2026-12-14, from Ensonya's
`camera/strategy-rig.ts` and `camera/controls.ts`).

- **`StrategyRig`**, a `CameraRig` for `Stage.setLook`: a narrow-lens perspective camera looking
  down at a target. Pitch follows distance (`pitch` stops, log-interpolated), so one wheel is the
  only control a player needs. `look(at, distance, snap)`, `zoomBy`, `zoomAt` (keeps the ground under
  the cursor, pulled at most twice the distance toward it, so a flat view never throws the target to
  the horizon), `shift` (a grab), `pan`, `orbit`, `bounds` and `distance` limits.
- **Pace.** How fast it pans, zooms and settles is a `Pace` by distance (`pace` stops): a full
  width's `drag`, held keys' `keys`, a wheel notch's share of the full one, and `stiffness`. Past
  the last stop a drag grows with the view. A game slows it near the ground (Ensonya: a street's
  length a drag, 6% a notch).
- **Slide and glide.** `slide(right, away)` moves the target by shares of the view's width; let go,
  `coast` carries it on, slowing over 0.35 s. At a flat pitch a grab near the horizon throws the
  view; a slide does not.
- **Follow.** `follow(at)` each frame leads a walker on a critically damped spring fed by their own
  speed, so a steady walk is kept in the middle with no lag at any frame rate; `follow(null)` stops,
  the camera staying where it got to. `lag` says how far it trails.
- **The land.** `ground` (a height function) makes it aim at the ground under the target, stay above
  the ground under itself, and rise until its line to the target clears any rise between them.
- **Controls.** `attachStrategyControls(stage, rig, { slides })`: wheel to the cursor at the pace's
  notch (`WHEEL_ZOOM`), left drag grabs the ground (`groundUnder`, marched over `ground`) or, where
  `slides()` says, slides and coasts; right or middle drag turns; WASD and arrows pan, Q and E turn,
  plus and minus zoom. Returns its remover.
- Zoom bands are the game's: it reads `distance` (Ensonya keeps its bands, with hysteresis, in a
  subclass).
- **Tests:** `test/strategy-rig.test.ts` (pitch and pace interpolation, zoom to a point, bounds,
  settling by stiffness, the land, slide and coast, following at 30, 60 and 144 Hz). The controls
  are checked on Ensonya's terrain page: a quarter-width street-band drag moved the target 0.255,
  a quarter of the pace's 1.02.

## The dev page

`dev/stage.html` (run `npm run dev`, open `http://localhost:5180/dev/stage.html`): an 8x8 floor (sync layer, opaque), bobbing orbs (sync layer, gated on `uAmbient`), and click bursts (ring layer, transparent) with a struck-plate sound through the audio mixer. Buttons switch views and ambient motion; the readout shows frame rate (or "idle"), draw calls, triangles and submit time. Presets: `?view=top`, `?zoom=1.5`, `?freeze=2`, `?still`, `?seed=7`, `?capture`. `window.baker` exposes `stage`, `tiles`, `orbs`, `bursts`, `mixer` in dev builds.

Verified 2026-10-15 in the preview browser: 3 layers in 3 draw calls; a click at the screen's center picked the floor at (-0.06, 0.1, 0.08); a burst frozen 0.3 s in drew its ring at the click; `?view=top` gave a pitch of 89.9 degrees and a flat checkerboard; 0 frames over 1.5 s idle and 0 while frozen with ambient on.

`dev/post.html`: flat-shaded blocks, steps and ramps down a long yard, seen through a perspective `LookRig` (or the orthographic camera), through `PostPipeline`, with a slider per option. Presets: `?preset=lethal` (the whole look), `?height=360&posterize=8&dither=0.6&outline=1&vignette=0.4&grain=0.2`, `?fog=1` or `?fog=<near>,<far>`, `?off` (no pass), `?ortho`, `?fly` (walk down the yard every frame, for crawling pixels), `?yaw`, `?pitch`, `?t`, `?seed`, `?capture`. `window.baker` exposes `stage`, `post`, `rig`, `setPost`. Verified 2026-11-18 with `tools/shot.ts` (swiftshader) and the preview browser (RTX 3080): one-pixel lines on the near side of silhouettes and along folds, none on the grazing ground, fog over the far yard and the sky, an even Bayer pattern, whole-scale square pixels, and 144 fps flying with the pass on.

## Not here yet

The rest of the pixel preset (M2: indexed sprites, a palette-locked quantize where `posterize` is per channel), a sprite atlas and texture loading, glTF loading, a camera rig for perspective scenes, input gestures (Churn's orbit, pinch and drag-threshold handling in its `input.ts` are the source; M1).
