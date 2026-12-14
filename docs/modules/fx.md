# fx: bursts, the lens layer, painted fields

`baker-engine/fx` · browser, Three.js · `src/fx/` · tests: `test/fx.test.ts` · dev page: `dev/stage.html?weather=rain` or `?weather=snow`

Building blocks for weather and effects that cost little: nothing runs per frame on the CPU beyond setting a few uniforms, and each piece is one draw call. First user: Ensonya RTS's weather (its `docs/OUTLINE.md` section 13), 2026-12-13.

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
