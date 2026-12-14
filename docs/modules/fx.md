# fx: bursts, the lens layer, painted fields, distant lights

`baker-engine/fx` · browser, Three.js · `src/fx/` · tests: `test/fx.test.ts` · dev page: `dev/stage.html?weather=rain` or `?weather=snow`

Building blocks for weather and effects that cost little: nothing runs per frame on the CPU beyond setting a few uniforms, and each piece is one draw call. First user: Ensonya RTS's weather (its `docs/OUTLINE.md` section 13), 2026-12-13; its lights at night (section 16), 2026-12-14.

## Bursts

A pool of short-lived sprites (splashes, sparks, shed snow, blown leaves) on a ring-mode `InstancedLayer`. Each burst is born with a place, a velocity and a lifetime; the vertex shader moves it in closed form: velocity relaxes from its start toward the air's (the wind times `windiness`, plus the fall that gravity over drag gives) as e^(-drag t), and it never sinks below its `floor`. `burstAt` is the same sum in TypeScript, for tests and for anything that must know where a burst is.

```ts
const bursts = new Bursts(stage, { capacity: 400, gravity: 0.75 }) // gravity at the game's scale
stage.scene.add(bursts.mesh)
bursts.wind.set(wx, 0, wz)                                         // each frame, world units a second
bursts.emit({ x, y, z, vx: 0, vy: 0, vz: 0, floor: y, size: 0.04, grow: 3, color: [0.8, 0.85, 0.9], alpha: 0.5, kind: 'ring' }, 0.4)
```

- `kind`: a `dot` always faces the camera; a `ring` lies flat and spreads by `grow` (a splash).
- Like every ring layer, it draws its whole capacity while visible (dead slots are discarded in the fragment shader). Hide `mesh` when nothing has been emitted for a burst's lifetime, and count `capacity * 2` triangles against a budget while it shows.

## LensLayer

Rain or snow close to the lens: one full-screen draw (a clip-space quad, `renderOrder` 1000, no depth test) over everything. From a camera high over a miniature world, true-scale rain far below is slow and large; up close, parallax makes it fast and thin, which is what reads as rain. Three depths (`LENS_DEPTHS`, 1.5, 3 and 6 world units) of hashed-grid streaks or flakes, each sliding with the camera's movement by its own depth (`lensShift`: a turn slides every depth alike, a move slides the nearest most), so they read as in the air rather than on the glass. The wind, projected onto the camera's right, slants them. No textures, no instances.

```ts
const lens = new LensLayer(stage.uniforms.uTime)
stage.scene.add(lens.mesh)
lens.update(camera, 'rain', amount, [0.72, 0.77, 0.86], wind) // each frame; amount 0 hides it
```

Any camera works: an orthographic one has no field of view, so parallax uses a 50 degree lens's.

## PaintedField

One number per texel over a square window of the world, kept on the GPU in two render targets that take turns: marks that build and fade (snow trodden into trails; trampled grass, mud and scorch later). The window follows the camera (`follow`): content is kept by whole texels (`windowAt` snaps its corner) and what scrolls out is dropped, so the rest of the world keeps whatever static state the game draws there.

- `stamp(splats)`: soft round splats, additive, one instanced draw for any number.
- `relax(amount)`, or the `relax` argument of `follow`: every texel back toward 0.
- Readers declare a sampler and a `vec4` and call `fieldAt(field, rect, xz)` from `FIELD_GLSL`, which fades to 0 over the window's outer tenth. Bind `map` and `rect`: `map.value` changes each pass, so copy it into the reader's uniform every frame.
- Half floats where the GPU can render them (`fine`); otherwise bytes, where a relax smaller than 1/255 is saved up until it makes a whole step (`relaxStep`).
- It renders into its own targets and puts back the renderer's target, clear colour and `autoClear`. Its passes run when the game calls them (Ensonya: ten a second), not every frame.

## DistantLights

Every light in a world (lit windows, lamps, fires, lanterns) as one point list: WebGL `POINTS`, one vertex a light, no triangles, one draw call for all of them. Made for a far camera at night, where a window is a fraction of a pixel and any geometry for it vanishes or flickers between pixels; a point sized on screen with a floor stays. Lights merge with their neighbours only where the screen can no longer part them, so from far off a town is a cluster of points, never one blob, and no light is ever dropped.

```ts
const lights = new DistantLights({
  time: stage.uniforms.uTime,
  moving: 192,                    // room for lights written each frame
  cells: [0.2, 0.6, 1.8],         // merge cells, world units, finest first
  spacing: 0.07,                  // how far apart the raw lights stand
  sizes: { min: 1.5, max: 16, growth: 0.12 },
  handover: [38, 46],             // the geometry's own glow takes over inside this
  flicker: [0.12, 0.18, 0.12, 0.1],
  switching: SWITCHING,           // optional: lights lit or dark by their seeds
  close: { reach: 0.06, max: 96, gain: 0.15, glow: 0.35 },  // optional: a glow round each up close
})
lights.setLights(still)           // LightPoint[]: at load, or when lights are added
stage.scene.add(lights.mesh)
lights.setKinds(levels, shares)   // each frame: a level and a share lit per kind
lights.setMoving(lanterns)        // each frame while anything moves
```

- **Levels.** `lightLevels` keeps every light at its own point and merged by each cell size (`mergeLights`: per cell, kind and stand-in, one point at the weighted middle, its weight the sum, its colour the weighted mean, its size the weighted mean size). The vertex stage shows a level while its cells project `apart` pixels or more apart and the next finer level's do not, cross-faded over `fade` of that (`levelShare`), so the levels' light sums to the same through every blend. Chosen by pixels, not by distance, so it is right on any screen. Each cell must be at least `1 / (1 - fade)` times the one before; the constructor refuses closer cells.
- **Size.** A point is its light's own size projected times `halo`, never under `min` pixels (grown by the light it carries to the power `growth`) nor over `max`, and never over the GPU's largest point. A soft core, mixed toward a halo as the point grows.
- **Kinds.** Up to eight (`KINDS`), each scaled by one level and given one share lit, both set by the game (Ensonya: a lamp, a window, a street lamp, a lantern; about half the windows lit at night). When no kind has both a level and a share above 0, the mesh hides: no draw call by day.
- **Switching.** With `switching` set, a light with a `seed` is lit or dark by `lightOn` (below) for its kind's share, in the vertex stage; a merged point, lit by the share lit among up to six of its lights. Without it every light is lit.
- **Hand-over.** A light marked `standIn` stands for glow the game's geometry already draws up close. Inside the `handover` distances it fades out, or with `close` set it becomes a glow round that geometry: brightest at the glass's edge, reaching `reach` world units past it, `glow` of that over the glass, at most `max` CSS pixels, `gain` bright (linear light, encoded for the screen before it is added, so small numbers go far), and fainter for glass wider than `reach`. Lights with no geometry of their own show at every distance.
- **Hidden where it should be.** Depth tested, not written; pulled toward the camera by `pull` of its distance, so a light is not hidden by the wall it is on. A light with a `facing` fades as that face turns away; merged points shine every way.
- **Moving lights** are a tail of `moving` points after the still ones, written by `setMoving` with an update range, so a frame uploads only them.
- **Flicker** per kind (`lightCrackle` by each light's seed, from `time`), so it costs nothing on the CPU: fully up close, about a third of it from afar, and less in a merged point by the square root of its lights. Frames are drawn only when the game draws them: on an idle stage the lights stand still.
- **Dimming.** `dim` takes GLSL for the vertex stage: declarations (`head`), an expression `amount` from 0 to 1 over `world` (the light's place) and `dist` (its distance from the camera), and the uniforms it reads, for a game's own mist or fog.
- **Counts.** `counts.lights`, `counts.points` (every level) and `counts.moving`; a renderer counts points apart from triangles (`renderer.info.render.points`).

Measured in Ensonya at midnight (its `docs/ARCHITECTURE.md`, Budgets): 7,027 lights make 14,207 points with 192 moving, 0.92 MB of vertex data (64 bytes a point); the lights add one draw call and 0.2 to 0.5 ms of a frame with switching, crackle and the close glows. Seen in a real browser on Ensonya's `dev/terrain.html?hour=0` at every zoom band and up close; Baker has no dev page for it yet.

## Switching lights

`fx/switching.ts`: which of many lights are lit, the same in TypeScript and in GLSL, for a game whose windows, lamps or torches turn on and off by themselves. A light's `seed` (below `SEEDS`, 63,001) is two dice of 251 faces; `lightDice(seed, salt)` rolls one, from 0 to 1.

```ts
const seed = lightSeedAt(lightSeed(part), copy.x, copy.z)   // one per light, its copy's own
const lit = lightOn(seed, 0.5, time, SWITCHING)             // 1 or 0; about half lit
const light = lit * (1 + 0.15 * lightCrackle(seed, time))
material.vertexShader = switchGlsl(SWITCHING) + ...         // the same functions in GLSL
```

- **Holding and changing.** A light holds its state for its own period (`period`, 20 to 60 seconds in `SWITCHING`), then draws again whether it is lit (a die under the share). When it changes it sputters for `sputter` seconds, blinking sixteen times a second and settling on the new state.
- **Crackle.** `lightCrackle` is two slow waves and a jitter twelve times a second, from -1 to 1 with a mean near 0, by the seed.
- **Copies.** `lightSeedAt` makes a seed the copy's own from where it stands (to an eighth of a unit), so one model drawn many times does not switch in step.
- **Why whole numbers.** Each die is a cube modulo 251, every sum below 2^24, where a GPU's 32-bit floats and JavaScript's doubles are both exact: the glass a shader lights and the light a game throws on the street agree. Checked in Ensonya on a desktop GPU: 16,384 lights at five moments, light for light.
