# fx: bursts, the lens layer, painted fields, distant lights, spell effects

`baker-engine/fx` · browser, Three.js · `src/fx/` · tests: `test/fx.test.ts`, `test/spells.test.ts` · dev page: `dev/stage.html?weather=rain` or `?weather=snow`; spells on Ensonya's `dev/spells.html`

Building blocks for weather and effects that cost little: nothing runs per frame on the CPU beyond setting a few uniforms, and each piece is one draw call. First user: Ensonya RTS's weather (its `docs/OUTLINE.md` section 13), 2026-12-13; its lights at night (section 16) and its spells (section 18, stream D), 2026-12-14.

## Bursts

A pool of short-lived sprites (splashes, sparks, shed snow, blown leaves) on a ring-mode `InstancedLayer`. Each burst is born with a place, a velocity and a lifetime; the vertex shader moves it in closed form: velocity relaxes from its start toward the air's (the wind times `windiness`, plus the fall that gravity over drag gives) as e^(-drag t), and it never sinks below its `floor`. `burstAt` is the same sum in TypeScript, for tests and for anything that must know where a burst is.

```ts
const bursts = new Bursts(stage, { capacity: 400, gravity: 0.75 }) // gravity at the game's scale
stage.scene.add(bursts.mesh)
bursts.wind.set(wx, 0, wz)                                         // each frame, world units a second
bursts.emit({ x, y, z, vx: 0, vy: 0, vz: 0, floor: y, size: 0.04, grow: 3, color: [0.8, 0.85, 0.9], alpha: 0.5, kind: 'ring' }, 0.4)
```

- `kind`: a `dot` always faces the camera; a `ring` lies flat and spreads by `grow` (a splash).
- An emit keeps the stage drawing at its full rate until the burst ends. A steady emitter on a scene
  that ambient motion redraws anyway passes `{ keepAwake: false }` (`emit(b, seconds, at, options)`),
  so it plays at the ambient rate rather than pinning the display's (`InstancedLayer.emit`).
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
  fading: FADING,                 // optional: each change a fade of the light's own length
  sleeping: [4],                  // optional, with fading: kinds that go to bed with their house
  close: { reach: 0.06, max: 96, gain: 0.15, glow: 0.35 },  // optional: a glow round each up close
})
lights.setLights(still)           // LightPoint[]: at load, or when lights are added
stage.scene.add(lights.mesh)
lights.setKinds(levels, shares, rates)  // each frame: a level, a share lit and its rate per kind
lights.setAwake(awake, awakeRate) // each frame, with sleeping: the share of houses up
lights.setMoving(lanterns)        // each frame while anything moves
```

- **Levels.** `lightLevels` keeps every light at its own point and merged by each cell size (`mergeLights`: per cell, kind and stand-in, one point at the weighted middle, its weight the sum, its colour the weighted mean, its size the weighted mean size). The vertex stage shows a level while its cells project `apart` pixels or more apart and the next finer level's do not, cross-faded over `fade` of that (`levelShare`), so the levels' light sums to the same through every blend. Chosen by pixels, not by distance, so it is right on any screen. Each cell must be at least `1 / (1 - fade)` times the one before; the constructor refuses closer cells.
- **Size.** A point is its light's own size projected times `halo`, never under `min` pixels (grown by the light it carries to the power `growth`) nor over `max`, and never over the GPU's largest point. A soft core, mixed toward a halo as the point grows.
- **Kinds.** Up to eight (`KINDS`), each scaled by one level and given one share lit, both set by the game (Ensonya: a lamp, a window, a street lamp, a lantern; about half the windows lit at night). When no kind has both a level and a share above 0, the mesh hides: no draw call by day.
- **Switching.** With `switching` set, a light with a `seed` is lit or dark by `lightOn` (below) for its kind's share, in the vertex stage; a merged point, lit by the share lit among up to six of its lights. Without it every light is lit.
- **Fading and sleeping** (added 2026-12-17, both optional). With `fading` set, each light fades by `lightLevel` (below) instead, and `setKinds(levels, shares, rates)` takes how fast each share moves, a second, so the lights a moving share passes fade rather than snap; a kind whose share has fallen to 0 still draws while its rate is falling. `sleeping` lists kinds whose lights also go to bed with their house (`lightAwake`, seeds from `houseSeedAt`) by the share of houses up that `setAwake(share, rate)` sets, a merged point's mean lit by that share too; it needs `fading`. Set neither and the shaders and uniforms are exactly as before they came (a hash test in `test/fx.test.ts`).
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

### Fading lights and sleeping houses

The same file, added 2026-12-17 for Ensonya's night: its owner asked for every light to fade in and out at its own pace, so that at scale each house reads as lived in, and for houses to go dark through the night. Nothing is kept per light: each sum reads the light's seed, the stage's clock and a share, so a game's glass, its points and any light it throws agree, as switching does.

```ts
const seed = houseSeedAt(lightSeed(part), house.x, house.z)        // first die the house's, second the light's
const { share: awake, perHour } = shareByHour(AWAKE, hour)          // a game's curve: how many are up
const lit = lightLevel(seed, 0.5, windowsRate, time, SWITCHING, FADING)  // 0 to 1, fading
  * lightAwake(seed, awake, perHour * hoursPerSecond, FADING)       // 0 to 1: its house gone to bed
material.vertexShader = switchGlsl(SWITCHING) + fadeGlsl(SWITCHING, FADING) + ...
```

- **Fades.** `lightLevel` is `lightOn` with each change a fade of the light's own length in place of the sputter: `fadeIn` and `fadeOut` in `Fading` give each light its own seconds between their two ends (`FADING`: 0.5 to 3 on, 1 to 6 off). Settled, the same lights are lit at the same times as `lightOn`'s. Both lengths must stay under the shortest period, or the next change cuts a fade short.
- **A share that moves.** `rate` is how fast the share moves, a second (a game's share of windows lit falling through the night). A light the moving share passes has been passing for `(share - die) / rate` seconds, so it is part way through its fade: no light snaps as the share drifts, and nothing is remembered between frames. A share held still (`rate` 0) switches at once, as `lightOn` does.
- **Houses.** `houseSeedAt` is `lightSeedAt` with the seed's first die taken from where the house stands alone, so every light in one house shares it (`houseDice`) and the second die stays the light's own. Pass the house's place, not the light's.
- **Going to bed.** `lightAwake(seed, awake, rate)` is 1 while `awake` (the share of houses up) is above the house's die and 0 after. As the share falls, houses go dark one by one and stay dark; each room takes its turn up to `spread` of the share either side of its house's (0.05), so the rooms go out one after another, each over its own fade-out. Rising, the same in reverse with the fade-in. The last houses to bed are the first up: one die serves both, as no one sees it.
- **By the hour.** `shareByHour(points, hour)` reads a share off hours and shares joined in straight lines round midnight, with its slope per hour: the curve and its rate for `lightAwake`.
- **Cost.** A fading light rolls two to three more dice than a switching one, and a sleeping one three more: about 30 more shader operations a light, in the vertex stage only.
- **The points too.** `DistantLights` takes the same `fading` and `sleeping` (above), so its points and the glass they stand for fade and go to bed together.

## Spell effects

`fx/spells.ts` (with its shaders in `fx/spells-glsl.ts`): magic for a game with D&D-style spells. Twelve elements (fire, cold, lightning, thunder, acid, poison, necrotic, radiant, force, psychic, healing, ward) in seven shapes (bolt, burst, cone, line, beam, aura, wall), every live effect together in two draw calls.

```ts
const spells = new SpellEffects(stage, { metre: 0.055, lift: 0.06 })  // the game's scale
stage.scene.add(spells.object)
const end = spells.cast({ element: 'fire', shape: 'bolt', impact: 0.34, from, to, seed })  // a fireball
for (const f of spells.flashes(now, 4)) { /* light the ground: f.x, f.y, f.z, f.r, f.g, f.b, f.reach */ }
```

- **Two pools.** Sheets are textured quads drawn by pattern (a core, a ring, a wedge, a beam, an arc, flames, a puff, rays, a ripple, a glyph, a shell, shards, a scorch, a column, ice, a lattice, a curtain), each facing the camera, lying on the ground, strung between two points (a ribbon), standing as a wall or lying as a strip. Motes are points (embers, sparks, motes, flakes, drops, ash, dust, bubbles, glints) that fly in closed form under gravity and drag, like bursts. Each pool is one `InstancedBufferGeometry` or `Points` and one draw call.
- **One blend for light and smoke.** Premultiplied alpha (`ONE, ONE_MINUS_SRC_ALPHA`): a glow writes colour with alpha 0 and adds, smoke writes its own opacity and covers, in the same draw.
- **Each element its own.** `LOOKS` gives each element its colours (core, middle, edge, smoke, all sRGB), the light it throws, a burst's body, a trail, a wall, its motes and their fall, its smoke, its shockwave and what it leaves on the ground. A fireball is a bolt with a burning trail, then a white-hot flash, a ground shockwave, embers that fall, smoke and a scorch.
- **What a cast costs.** `cast` writes its pieces once into ring buffers and uploads only that run (`addUpdateRange`); the GPU moves everything after. A fireball's cast takes 0.017 ms. When the rings fill, the newest casts overwrite the oldest's pieces, and `counts` stops at each pool's size.
- **Deterministic.** Every random choice comes from the spell's `seed`: the same seed draws the same effect, piece for piece (the test compares buffers).
- **None when none is live.** Both meshes are hidden once the last piece ends, so an idle scene spends no draw calls on spells. `cast` wakes the host until the effect ends.
- **Seen from far off.** A burst's flash never shrinks below `floor` CSS pixels (default 10) and motes never below 1.5 pixels, so a burst at a strategic distance is still a point of its colour. A sheet may keep a larger least size, in multiples of `floor`: a burst's white pop (4), its body (2.5) and its first shockwave ring on the ground (4), so a 20-foot fireball, 13 pixels across from Ensonya's local band, still reads as an explosion while up close it is drawn at its true size.
- **Flashes.** `flashes(now, most)` gives the strongest lights live effects throw now, for the game's own lights (Ensonya puts them in its near lights, ahead of lamps). Their strength is half the element's `flash`, so a wall lights orange, not white.
- **Shapes.** `Spell.size`, `width`, `duration` and `impact` are world units and seconds; the comments on `Spell` say what `from` and `to` mean for each shape. Ribbons, ground pieces and walls draw both faces, since their two points decide which way they face.

Measured in Ensonya on the desktop tier at 1000 by 700 (its `docs/ARCHITECTURE.md`): 230 live effects (800 sheets, 9,000 motes) cost 2 draw calls and 0.1 to 0.3 ms of a frame.
