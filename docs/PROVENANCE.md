# Provenance

Where every engine file came from, and what changed on the way in. All sources are the owner's own repositories unless a third party is named. Read this before changing a module, to know which game's behavior it must keep matching, and when a game imports a module in place of its own copy (Churn in M1, Spellbox's renderer-free borrows in M3), to know which copy to delete.

Sources, as read on 2026-10-15:
- **Churn:** `C:\Users\wsb98\.vscode\churn`, commit `f379a80`. Every source file below was clean at that commit.
- **Spellbox:** `C:\Users\wsb98\.vscode\spellbox`, commit `ece72ad`, clean working tree.

## Third-party lineage

| What | Origin | License | Where it lives now |
|---|---|---|---|
| The audio recipe model (attack/decay layers of tone and filtered noise) | [cuelume](https://github.com/WSB98/cuelume), as vendored in Spellbox (`src/audio/sfx/`) and re-implemented in Churn | MIT | `src/audio/recipe.ts`, `engine.ts` |
| OKLab matrices | Björn Ottosson's published OKLab definition | public domain reference | `src/math/color.ts` |
| sfc32 | Chris Doty-Humphrey's PractRand small fast counting generator | public domain algorithm | `src/kernel/rng.ts` |
| Polynomial smooth minimum, the bound ellipsoid distance, tetrahedral gradient | Inigo Quilez's articles (iquilezles.org: smooth minimum, ellipsoids, normals for an SDF). The algorithm articles are MIT per his site, unlike his Shadertoy artworks, none of whose shapes or numbers were used | MIT | `src/art/sdf.ts` |
| Runtime peers | Three.js (MIT), Lit (BSD-3-Clause) | as named | `peerDependencies` |

No asset files ship with the engine. The ad creatives in `src/world/house.ts` are painted in code from the studio's own marks; the park brands in it (Pond Pop, Hopscotch Coffee, Bun Box, Quackers) are invented.

## Ledger

| Engine file | Source | Changes |
|---|---|---|
| `src/kernel/rng.ts` | Churn `src/engine/rng.ts` | Header comment reworded; code unchanged. |
| `src/kernel/hash.ts` | Churn `src/engine/hash.ts` | Comment only. |
| `src/kernel/draft.ts` | Churn `src/engine/draft.ts` | Dropped the `Skirmish` special case from `Draft<T>`; added the cost note. |
| `src/kernel/game.ts` | Churn `src/engine/replay.ts`, `Applied` from `src/engine/types.ts` | New `GameRules` interface; `Applied` gains a `Reason` parameter; `SaveFile` nests `init` instead of extending Churn's `GameInit`; `replay(rules, save)` takes the rules. Churn's `apply`, `view`, `createGame` and `RULES_VERSION` are the model. |
| `src/math/ease.ts` | Smoothstep repeated in Churn (`scene/stage.ts`, `presenter.ts`, `pieces/glyphs.ts`, `pieces/forms.ts`, `ui/phase-timer.ts`); `easeOutBack` in `scene/table.ts`, `scene/pedestals.ts`; `nearest` in `scene/stage.ts` | New module collecting them, plus the `Tween` primitive and `progress`. **`easeOutBack` is the common curve (overshoot 1.70158); Churn's is gentler (`1 + 2.2(k-1)^3 + 1.2(k-1)^2`), which is `outBack(1.2)`.** Use `outBack(1.2)` when moving Churn over, or its landings change. |
| `src/math/color.ts` | Churn `src/client/theme.ts` | Kept `oklchToLinear`, `oklchCss`. `applyCssTokens` became the pure `cssTokens(palette)`. Churn's `PALETTE`, `TEAM_BANDS` and `teamColor` stay in Churn (content). |
| `src/pixel/format.ts` | Spellbox `src/assets/pixelFormat.ts` | Decodes to `IndexedImage` (a `Uint8Array` of palette indices) instead of string keys; `encodeRows` takes that image and can no longer return null (an image holds only valid indices); `geometry()` still produces Spellbox's `x-<glyph>` form for code not yet moved. `isGlyphKey` dropped (nothing needs it without string keys). Same glyph set and errors. |
| `src/runtime/clock.ts` | Churn `scene/stage.ts` (`now`, `freeze`) | Pulled out of the Stage into its own class with an injectable time source. |
| `src/runtime/loop.ts` | Spellbox `src/core/GameLoop.ts` | Split into a pure `FixedStep` accumulator (tested in Node) and the `FixedLoop` browser shell. Step and catch-up are options. Fixed float drift that made a 5-tick catch-up count 4 (the accumulator is also clamped at 0). `getRenderCap()` dropped; `setThrottleWhenUnfocused(on)` is now the public `throttleUnfocused` field. |
| `src/runtime/store.ts` | Churn `src/client/store.ts` | Generic `Store<S>`; `StoreController` takes its store instead of the module singleton. Notices, `ClientState`, `shown` and `lens` stay in Churn. |
| `src/runtime/persisted.ts` | Churn `src/client/persisted.ts` | None. |
| `src/runtime/profiler.ts` | Spellbox `src/core/Profiler.ts` | A class (one shared `prof` instance) with string scopes instead of the closed `ProfScope` union; budgets set at runtime and reported as `over`; the `?prof`/`?trace` check is an explicit `fromQuery()` call instead of an import side effect; trace track name configurable. |
| `src/render/stage.ts` | Churn `src/client/scene/stage.ts` | Everything game-specific is now an option or gone: lights, palette and background, board framing (`fit(radius)`), pitch and zoom limits, the start menu (`turn`, `setShift`). Hook sets replace the single `onFrame`/`onRendered` slots; `uniforms.uTime`/`uAmbient` replace Churn's module-global `pieceUniforms`; the clock is a `FrameClock`. Added `dispose()` and the capture mirror (from Churn's `dev/pieces.ts` and `dev/spectate.ts`). Fixed: a frozen clock inside an animation rendered every display frame forever; it now renders once. `dispose()` also calls `forceContextLoss()` so the WebGL context is released. |
| `src/render/instanced-layer.ts` | Distilled from Churn `scene/markers.ts`, `bars.ts`, `shots.ts`, `fx.ts`, `auras.ts` | New. Their shared pattern (fixed-capacity `InstancedMesh`, per-instance attributes, `ShaderMaterial` on the shared time, sync or ring use) as one spec-driven class. Ring mode's start time and duration are a built-in `aSpan` attribute. |
| `src/render/picking.ts` | Churn `src/client/scene/picking.ts` | `rayAt` takes a camera and canvas instead of Churn's Stage. Churn's `pickFloor` (board squares and bench) became the generic `pickGround(ray, y)`. |
| `src/audio/engine.ts` | Churn `src/client/audio/engine.ts` | One comment reworded; imports `./recipe` (renamed from `./recipes`). |
| `src/audio/modal.ts` | Churn `src/client/audio/modal.ts` | Imports `./recipe` (renamed from `./recipes`); code unchanged. |
| `src/audio/recipe.ts` | Churn `src/client/audio/recipes.ts` (types and helpers, lines 1-90) | Types unchanged. Churn's fixed `ROOT`/`PENTA` became `scale(root, steps)`; `semitone(root, n)`; `jitter` and `detune` exported. Churn's `SOUNDS` table, `tileNote` and `WEIGHT` stay in Churn (content). |
| `src/audio/mixer.ts` | Churn `src/client/audio/sound.ts`, `cues.ts` (`Cue`, `cue`, `after`) | Generic over a game's sound table, with type-checked parameters. Interface sounds, throttle gaps, storage key and mute cues are options. Settings are master plus the two buses; Churn's board-hover switch and music level stay in Churn. |
| `tools/shot.ts` | Churn `scripts/shot.ts` | Default port 5180, temp-profile prefix, usage examples, one comment reworded; `shot:` creates its output folder (Churn's fails on a missing one). |
| `test/architecture.test.ts` | Churn `test/architecture.test.ts` | The engine's layer table; adds a per-layer package allowlist, an "every file belongs to a layer" check, and side-effect imports (`import 'x'`), which Churn's regex misses. |
| `test/fixtures/tally.ts` | new | The smallest game on the kernel contract, used to test it. |
| `dev/stage.ts`, `dev/stage.html` | new, modelled on Churn's `dev/pieces.ts` | The render layer's dev page. |
| `tsconfig*.json`, `vite.config.ts` | Churn's equivalents | Three projects instead of four (no Worker yet); port 5180. |
| `src/render/look.ts` | New (2026-10-19) | The look-around camera; `Stage.setLook` renders through it. Churn's Stage gained the same `setLook` against this class. |
| `src/nav/*` | New (2026-10-19) | Path graphs, A*, routes, `hopPose`, `flight`. The hop's keys follow `research/creature-craft.md`'s cartoon timing, pushed for readability. |
| `src/art/toon.ts` | Loaf (`dev/loaf.ts`): its crust shader and inverted-hull ink | Generalized: shared `ToonLook` uniforms, a rig pose, GLSL hooks, instancing, distance fog. Loaf's own page keeps its bespoke shader. |
| `src/art/rig.ts`, `rabbit.ts`, `crowd.ts` | New (2026-10-19) | Bun the Dutch rabbit (rebuilt the same day on `sdf.ts`) and the crowd folk. Proportions and markings from the research doc; no third-party reference was traced or copied. |
| `src/world/*` | New (2026-10-19) | IAB/MRC Intrinsic In-Game 2.0 thresholds in `ads.ts` are quoted from the guideline (see Churn's `docs/research/in-world-ads.md` for the source). |
| `src/scenes/*` | New (2026-10-19) | Central Park, stylized; no map data or third-party assets. |
| `src/art/sdf.ts` | New (2026-10-19) | The SDF mesher behind Bun, from `research/creature-craft.md` 2.2 and 2.3; algorithms as credited above. |
| `src/render/seat.ts` | New (2026-10-19) | Churn's perspective view, written in the engine since any board game can sit at its board. |
