> **Baker Engine note (2026-10-15):** copied from Churn (`docs/research/engine.md`, commit f379a80), where it was written the day before the engine had a name. It is the study that led to Baker Engine and is kept as a dated snapshot. Where it and [`../ARCHITECTURE.md`](../ARCHITECTURE.md) or [`../ROADMAP.md`](../ROADMAP.md) disagree, those win: the engine now lives in its own repository (open question 1 is settled), and paths below without a `spellbox/` prefix are Churn paths.
>
> **Since (2026-10-20):** Spellbox will not be rebuilt on the engine. It keeps its hand-rolled Canvas 2D engine and may borrow only the layers that never draw (`kernel`, `math`, `pixel`, `runtime`, `audio`, `nav`, `physics`), never the Three.js layers or the pixel preset; see M3 in [`../ROADMAP.md`](../ROADMAP.md). The lines below that planned a rewrite are updated to match.

# A Shared Web Game Engine: What Churn and Spellbox Can Give It

Oct 15, 2026 · research snapshot

Read-only surveys of this repo and of Spellbox (`C:\Users\wsb98\.vscode\spellbox`, paths below prefixed `spellbox/`). Neither repo was changed. Line counts are `wc -l` on the day. This is a proposal and an inventory, not a locked decision; where it and [`../ARCHITECTURE.md`](../ARCHITECTURE.md) disagree about Churn, ARCHITECTURE wins.

## Verdict

1. **There is an engine in these two repos, but neither has it alone.** Churn has the half that is hard to get right: a deterministic, authoritative runtime with tests and enforced layering, GPU instancing and render-on-demand. Spellbox has the half Churn lacks: pixel-art authoring (sprites as code, a pixel editor, a sound studio), chunked tile baking with measured wins, a fixed-step loop with interpolation, and an overworld whose areas are data.
2. **One engine with two render presets, not two engines.** Both presets sit on Three.js: `pixel` (a low-resolution virtual screen, integer upscale, indexed-color sprites, tilemaps) and `scene` (Churn's 3D). A fixed orthographic camera is the 2D mode of the 3D preset, and the pixel preset is that same camera with pixel rules. Everything below the renderer (kernel, runtime, audio, UI, tools, server) is shared outright. HD-2D (pixel sprites in a lit 3D scene) falls out for free.
3. **Extract, don't design.** Every module enters the engine from a working game, with the gates it already has. Churn is the first consumer and a small Pokemon-style slice is the second. Spellbox is a source, not a rewrite: it keeps its own engine and borrows only below the renderer. An abstraction with one user stays in its game.

## What each repo is good at, and what it gets wrong

| | Churn (3D, 17.4k lines in `src/`) | Spellbox (2D, ~51k lines incl. vendored Lit) |
|---|---|---|
| Strong | Pure reducer `apply(state, actor, intent)`, seeded RNG in state, intent-log saves, server replay verification. `Authority` on an injected `Clock`, `Transport` over Worker or WebSocket. Architecture test + per-layer tsconfig `lib` sets. Render on demand (0 frames idle). One instanced draw per effect family. Procedural mesh kit. Generative audio. `scripts/shot.ts` for agent-verified visuals. | Sprites as indexed pixel data in code (`spellbox/src/assets/pixelFormat.ts`, 60). Pixel editor with drafts and export (`spellbox/src/devTools/pixelEditor/`, `SpellboxPixelEditor.ts` 898). Chunked tile baking, 30 to 144 fps measured (`spellbox/docs/rendering.md`). Fixed 60 Hz loop with interpolation (`spellbox/src/core/GameLoop.ts`, 111). Areas as data (`spellbox/src/areas/types.ts`). Zero-cost profiler (`spellbox/src/core/Profiler.ts`, 152). |
| Weak | No tween/easing module (smoothstep copied 6 times). Single-slot `onFrame`/`onRendered` hooks. `Stage` has no `dispose()`. No sprite batcher, texture atlas, asset loading or post-processing. Rendering only on demand, no fixed-step update. | No tests, lint or CI. Combat is one 3,502-line class whose rules fire at 80% of an animation and whose turn order depends on frame time. `Math.random` in combat (19 sites), seven PRNG copies. Import-time side effects and globals (`spellbox/src/game/context.ts`). Fractional scaling (no integer pixels). Tiles drawn as vector strokes, not tiles. 22 components each add their own `keydown` listener. |

The lesson for the engine: Churn's discipline (pure core, events drive presentation, enforced boundaries, verification gates) and Spellbox's authoring tools and pixel pipeline. Spellbox's runtime patterns mostly get replaced, not ported.

## Proposed layering

```mermaid
flowchart BT
  K[kernel<br/>pure, no DOM] --> KIT[kits<br/>pure rule toolkits]
  K --> RT[runtime<br/>browser, no renderer]
  KIT --> RT
  RT --> R3[render-three<br/>stage, layers, presets]
  RT --> AU[audio]
  RT --> UI[ui<br/>Lit kit]
  K --> SV[server<br/>Workers, DO, D1]
  R3 --> G[a game]
  AU --> G
  UI --> G
  SV --> G
  T[tools<br/>dev only] -.-> G
```

Arrows point from a dependency to its user. The rule is Churn's, generalized: one-way imports, enforced by an architecture test and by each package's tsconfig `lib` set (the kernel compiles with no DOM, the server with Workers types only). That pattern is generic as is (`test/architecture.test.ts`, 66; four tsconfigs).

### kernel: pure, deterministic, runs anywhere

All from Churn. Today it is hard-wired to Churn's engine and bots: `src/host/authority.ts` (502) imports them directly and has about 78 references to skirmishes, planning, battles, matches, ghosts and checkers.

| Module | Source | Change needed |
|---|---|---|
| Seeded RNG with state held in the game state | `src/engine/rng.ts` | None. Replaces Spellbox's seven copies. |
| Draft (clone, mutate privately, drop on rejection) | `src/engine/draft.ts` | Drop the `Skirmish` special case. Note: it is a JSON round trip; fine for Churn's state size, measure before using it for a large world. |
| `Applied<S>` result type, state hash, save file, replay | `src/engine/{apply,hash,replay}.ts` | Generic over the game definition. |
| `GameDefinition<State, Intent, SystemIntent, Event, View, Reject>` | new, extracted from `authority.ts` | `create(seed)`, `apply`, `view`, `rulesVersion`, bot policy, pacing hooks. Churn becomes the first implementation. |
| `Authority`, `Clock`, `Transport`, `Room`, wire protocol | `src/host/*` | Generic over the definition. Room's lobby, rejoin tokens, stand-in bots and rate limits are already game-agnostic in shape. |
| Server-side replay verification | `src/server/verify.ts` | Generic over the definition. |

### kits: pure rule toolkits a game opts into

Small libraries of pure functions that games keep re-writing. Mostly Spellbox, and mostly already pure.

| Kit | Source | State |
|---|---|---|
| Grid tactics: templates, occupancy, BFS reach, footprints, AoE/chain/shotgun targeting | `spellbox/src/combat/CombatGrid.ts` (264), `CombatTargeting.ts` (161) | Generic as is; `rollChainPath` already takes an injected rng. |
| CT initiative with exact turn prediction | `spellbox/src/systems/TurnSystem.ts` (82) | Pure. A deterministic battle should advance by the "time to next actor" jump `predictTurnOrder` already computes, not by frame `dt`. Make `chilled` a modifier. |
| Status effects as stat modifiers | `spellbox/src/combat/StatModifiers.ts` (51) | Generic as is. |
| Weighted draws with guarantees, bias and predicates | `spellbox/src/data/Cards.ts` L773-880; Churn `rng.ts` `pickWeighted` | Separate from the `CARDS` registry. Spellbox's tech debt notes rarity is weighted per card, not per rarity: build it as a two-stage draw. |
| Table plus sparse override plus memoized composer | `spellbox/src/magic/SpellComposer.ts` (115) | A pattern more than a module; document it. |
| Procgen: ASCII maps, shape masks, path carving | `spellbox/src/areas/asciiMap.ts` (21), `world/ShapeMask.ts` (132), `world/PathCarve.ts` (81) | Generic once the rng is injected. |
| Data-driven movement rules `{vectors, range, mode}` | `src/engine/movement.ts` | Grid-move kit candidate once a second game moves on a grid. |

### runtime: browser, renderer-agnostic

| Module | Source | Change needed |
|---|---|---|
| Fixed-step loop with interpolation, catch-up cap, vsync snap, fps cap, blur throttle | `spellbox/src/core/GameLoop.ts` (111) | Merge with Churn's render-on-demand: the loop sleeps when no sim is running and nothing animates, which a turn-based or menu screen needs and Spellbox never does. |
| Clock that can freeze and be driven by tests | `src/client/scene/stage.ts` `now/freeze` | Move off `Stage` into the runtime. Replace `Date.now`/`performance.now` in visuals (Spellbox uses both). |
| Tweens and easing | none | New and small: start time plus duration read against the clock, the primitive Churn already uses ad hoc on CPU and GPU. |
| Event sequencer (events into timed beats) | `src/client/scene/sequence.ts` (91), `choreography.ts` (117); `spellbox/src/combat/CombatScene.ts` `tickAnim` | The generic shape is "events in, timed steps out, damage shown at the hit frame". Spellbox needs it most, to stop its rules from waiting on animations. |
| Store plus Lit controller | `src/client/store.ts` (89) | `Store<S>` generic; pass the store to `StoreController` instead of the singleton. |
| Presenter contract | `src/client/presenter.ts` (785) | Not the code, the contract: the view is the truth, animate toward it, events add flourishes, holds for carried pieces. |
| Input action map | `spellbox/src/input/InputManager.ts` (147); `src/client/input.ts` (562) camera gestures | Injected bindings, a generic action type, and the missing gamepad, touch and input buffering. Split Churn's camera gestures and drag threshold from its chess intents. |
| Settings persistence | `src/client/persisted.ts` (68) | Generic as is. |
| Save slots with version migrations | `spellbox/src/save/SaveSlotManager.ts` (131) | Inject keys and a storage adapter; make the migration chain explicit. |
| Profiler and metrics overlay | `spellbox/src/core/Profiler.ts` (152), `src/client/ui/metrics.ts` (67) | Profiler scopes become plain strings. |
| Dev hook (`window.<game>`) and URL presets | `src/client/main.ts` L383-410, every `dev/*.ts` | A convention plus a tiny helper. |

### render-three: one renderer, two presets

**Shared core** (all Churn):
- `Stage` (`src/client/scene/stage.ts`, 319): render on demand, ambient 30 fps, frame cap, ortho camera presets, orbit and zoom clamps, camera glide. Decouple the global uniforms (`pieceUniforms` from `pieces/material.ts`), palette and lights, board framing, and menu code; turn `onFrame`/`onRendered` into hook lists; add `dispose()`. Fold the headless capture mirror in (it is duplicated in `dev/pieces.ts` and `dev/spectate.ts`).
- **`InstancedLayer<T>`**, earned five times over. `markers.ts` (203), `bars.ts` (135), `auras.ts` (91), `shots.ts` (228) and `fx.ts` (209) each build a fixed-capacity `InstancedMesh`, pack per-instance attributes, use an unlit additive-style `ShaderMaterial` on the shared time uniform, and run in one of two modes: sync (replace all each update) or ring (fire and forget; the GPU animates from a start-time attribute and the layer wakes the stage until it ends). One primitive with a spec (`geometry`, `capacity`, `attributes`, shaders, blend, `renderOrder`, `write(item, i)`, optional `span(item)` for ring mode) replaces all five. It is also the pixel preset's sprite batcher.
- Picking (`picking.ts` `rayAt`, generic as is), offscreen render to an image (`portrait.ts`), OKLCH to linear RGB (`theme.ts` L44-59, generic as is), quality tiers (`graphics.ts`).

**Scene preset (3D)**, from Churn's piece kit:
- Procedural mesh kit: lathe from Catmull-Rom plus simplification, lofts, accessories, per-face part painting, quality tiers (`pieces/build.ts`, 235; only coupling is the part list).
- Shader motions by `onBeforeCompile` (`pieces/motion.ts` 55, `material.ts` 158): make each motion a registered `{id, duration, glsl}` snippet instead of the hard-coded if-chain, keeping the "one table is the source for both the GLSL defines and the CPU durations" rule.
- Variant-keyed instanced batcher with picking and growth (`pieces/layer.ts`, 187): inject `key`, `build`, `matrix`, `style`.
- Missing: glTF loading, post-processing (bloom is planned and unbuilt), shadows.

**Pixel preset (2D)**, from Spellbox's pipeline, moved to the GPU:
- **Indexed color on the GPU.** Spellbox stores sprites as palette glyphs and bakes one bitmap per (sprite, frame, scale, flip, glow), keyed on object identity, so every palette swap is a new bake (`spellbox/src/renderer/SpriteRenderer.ts`, 240). On the GPU a sprite is an 8-bit index texture and a palette is a row in a palette texture; the fragment shader looks up the color. Palette swaps, team colors, hit flashes, fades and palette cycling become a uniform or an attribute, with zero bakes. The existing `pixels()` text format stays as an authoring format and compiles to `Uint8Array` indices.
- **A real pixel camera.** Render the world into a low-resolution render target (for example 240x160 or 320x180) with nearest sampling, then upscale by an integer factor and letterbox. Spellbox has no integer scaling today (`spellbox/src/renderer/CanvasRenderer.ts`: `bufScale` is fractional), which is why its pixels come out uneven and its sprites keep a fixed screen size while movement code divides by zoom.
- **Sprites** are one `InstancedLayer` per atlas: position, frame, palette row, flip, sort key. Y-sorting is the sort key, not a CPU sort of draw calls.
- **Tilemaps** keep Spellbox's chunk design (16x16-tile chunks, budget, nearest-first prefetch, warm before reveal: `spellbox/src/renderer/TileRenderer.ts` L692-998) but as static meshes or render targets with the missing `invalidate(tx, ty)`, and drawn from tilesets instead of vector strokes.
- **Transitions as one full-screen shader**: Spellbox's Bayer 4x4 dither dissolve and iris (`spellbox/src/game/transition.ts`, 201), plus fade, wipe and mosaic.
- **Glow** from Spellbox's gaussian-annulus LUT (`spellbox/src/renderer/glow.ts`, 204), as a shader term instead of canvas `shadowBlur`.
- **Lit overlay alignment**: Spellbox's `_publishOverlayTransform` (`CanvasRenderer.ts`) keeps the UI layer scaled with the virtual screen. Generic once the size and element are injected.

Why Three for pixels instead of keeping Canvas 2D: one GPU stack to learn and optimize; the instancing primitive is shared; indexed palettes are only practical in a shader; and HD-2D comes free. The cost is bundle size, and the numbers say it is affordable: Churn's whole game page, Three included, is about 173 KB gzipped; Spellbox's Canvas build is about 233 KB gzipped (`dist/assets/main-*.js`).

**On "fully simulated pixels".** Nothing in Spellbox simulates pixels. Sprites are authored per pixel in code and rasterized per pixel at bake time (one `fillRect` per cell in `drawPixelFrame`), and the one per-cell field is the combat "weave" (`spellbox/src/combat/CombatHelpers.ts` L225-300). `spellbox/docs/sprite-rendering.md` L136 lists a per-pixel effect mode as not built. If the goal is per-pixel simulation in the falling-sand sense, the indexed virtual screen above is the right foundation (a simulation writes indices, the palette colors them), and it would be a GPU or Worker kit of its own. That is an open question below.

### audio

| Module | Source | Change needed |
|---|---|---|
| Synth engine: buses, limiter, shared reverb, 24-voice steal, noise/tone/FM layers | `src/client/audio/engine.ts` (263) | Generic as is. Port Spellbox's per-layer pan, tremolo, vibrato and filter sweep from `spellbox/src/audio/sfx/engine.ts` (328), the cuelume original. |
| Modal strikes | `src/client/audio/modal.ts` (94) | Generic as is. |
| Recipe types and pitch helpers | `src/client/audio/recipes.ts` L1-90 | Split from the `SOUNDS` table. |
| Player with a just-in-time cue scheduler | `src/client/audio/sound.ts` (130) | Inject the registry, buses and storage key. Move `Cue` from `cues.ts` here. |
| Radio (crossfading music) | `src/client/audio/radio.ts` (316); `spellbox/src/audio/Radio.ts` (476) | One version, with the track manifest and base URL injected. |
| UI sounds through shadow DOM | `src/client/audio/ui-sounds.ts` (58) | Inject `play(name)`. Replaces Spellbox's per-component wiring. |

### ui: a Lit kit

Neither repo has a modal and focus stack. Spellbox has 22 components with their own `window` keydown listeners and no arbitration with the input manager; that is the first thing the kit needs. Candidates once their game props are stripped:
- Typewriter dialogue box with a text blip (`spellbox/src/components/menus/SpellboxDialoguePanel.ts`, 459)
- Menu lists and grids, slot picker, card picker, toast, tooltip, HP bars, turn strip, action log (Spellbox `components/`)
- Settings shell with tabs (`src/client/ui/settings.ts`, 419), metrics overlay, corner controls
- Design tokens from one source: Churn's `theme.ts` writes the CSS mirror from TypeScript, which removes the hand-synced `Theme.ts`/`tokens.css` pair Spellbox's docs warn about.

### server: platform code

Churn's Worker is the newer and safer base: Google OIDC with PKCE, sessions hashed in D1, security headers, same-origin checks, a Durable Object per room, and replay-verified results (`src/server/`). From Spellbox: the KV rate limiter shape and the generic D1 helpers (`spellbox/api/src/middleware.ts`, `db.ts`, `util.ts`). Spellbox's password auth should not be ported as is: `verifyPassword` compares hex strings with a non-constant-time `===` (`spellbox/api/src/password.ts` L22), and the refresh token is stored once per user, so a second sign-in ends the first session (`spellbox/api/src/auth.ts`).

### tools

| Tool | Source | State |
|---|---|---|
| Pixel editor: pencil, fill, line, rect, magic select, mirror, frames, onion skin, undo | `spellbox/src/devTools/pixelEditor/` (~630), `SpellboxPixelEditor.ts` (898), `SpellboxPixelCanvas.ts` (377) | Generic except `assetCatalog.ts`. Replace clipboard export with writing the asset file through the dev middleware. |
| Sound studio | `spellbox/src/devTools/soundStudio/`, `SpellboxSoundStudio.ts` (726) | Same drafts store; retarget to the shared recipe format. |
| Dev drafts middleware | `spellbox/vite.config.ts` L20-97 | Generic as is. |
| Dev panel and console with autocomplete | `spellbox/src/dev/DevPanel.ts` (168), `DevConsole.ts` (260) | Generic as is. |
| Sprite-sheet extractor | `spellbox/tools/extract-sprites.html` (199) | Generic; becomes the PNG import path. |
| Headless screenshots with a step DSL | `scripts/shot.ts` (133) | Generic as is. |
| Sim harness pattern (headless games, replay-checked) | `scripts/sim.ts` (225) | The pattern and `runnerImport` loading are generic; the report is game content. |
| Lab route (game page booted into a prepared state) | `vite.config.ts` `gameLabs` | Generic after renaming. |
| Architecture test | `test/architecture.test.ts` (66) | Generic with a config table. |
| Missing | | A tile and map editor, and Tiled or Aseprite import. |

## A Pokemon-style game on this engine

| Need | Exists | Missing |
|---|---|---|
| Areas as data with warps | `spellbox/src/areas/types.ts` `AreaDef`, `AreaHost.ts` (171), `exits.ts` | Exit kinds are closed unions; procedural floors bypass `AreaDef` entirely. One map source interface (ASCII, Tiled JSON, generator) and an area stack instead. |
| Tilemap | `spellbox/src/world/TileMap.ts` (87) | Typed-array layers (ground, decor, collision, events), a tile-property table, autotiling, animated tiles, chunk invalidation. |
| Movement | Free-pixel AABB with substeps (`spellbox/src/systems/MovementSystem.ts`, 139) | Grid stepping with turn-in-place and a buffered next step; ledges, water, ice, warp tiles. |
| Encounters | Proximity to placed enemies (`spellbox/src/game/encounters.ts`) | Step-based tables per tile tag. |
| NPCs and story | Static NPCs; a hand-written tutorial state machine (`spellbox/src/tutorial/TutorialManager.ts`, 468) | A script and cutscene runner (`say`, `choice`, `move`, `face`, `wait`, `warp`, `setFlag`, `battle`) with an input lock, a flags store, NPC wander, patrol, sight lines and grid pathing. |
| Turn-based battle | Pure helpers (grid, targeting, CT, modifiers) | A pure battle core; see below. |
| Text | Canvas `monospace` text | Bitmap fonts in the pixel preset, plus the typewriter box. |
| Map streaming | A curtain between areas | Edge-connected neighbour maps without a curtain. |

## The Spellbox battle, on the kernel

The surveys found the battle's rules, AI, input, animation timing and drawing all inside `spellbox/src/combat/CombatScene.ts` (3,502). The kernel never draws, so Spellbox can adopt it while keeping its own renderer. On the kernel the battle becomes:
- **State:** combatants (rules fields only; `color`, `imageUrl` and the per-frame `speedBonus` move to the view), CT values, auras on any unit (today only the player has one), pending mines, phase, rng state, the log as data.
- **Intents:** `cast { actor, target or cell, spell }`, `strike`, `move { cell }`, `useItem`, `useConsumable`, `armMine { cell }`. AI is a pure `chooseIntent(state, actor, rng)`.
- **Events:** `turnStarted`, `damage { amount, roll, tag }`, `heal`, `statusApplied`, `statusTick`, `auraSet`, `mineArmed`, `mineDetonated`, `unitDied`, `battleEnded`.
- **Presentation:** a sequencer turns events into projectile, chain-hop, damage-number and sound beats, and HP bars show the post-event state at the hit frame. This deletes `animPendingAction`, `_pendingChainDamages` and `_queuedAfterMine`, and the deep-diff in `wireCombatOverlay.ts` that exists because the render state is rebuilt every frame.
- The dev combat bench already seeds `Math.random` to get repeatable runs (`spellbox/src/devTools/combatBench.ts`), so the need is proven.

## Real-time play on the kernel

Churn's live battle already runs real time through the reducer: a 10 Hz `tick` system intent. A Pokemon-style overworld would do the same at the loop's fixed rate, with input sampled into one intent per tick, rendering interpolated between ticks (Spellbox's `InterpolationSystem`, 40). Two open questions follow: whether a single-player overworld logs every tick intent (replays, bug repros) or saves snapshots, and whether the JSON-clone draft holds up at 60 Hz on a large world. Measure before deciding.

## Deliberately not in the engine (yet)

- **An ECS.** Churn has none and needs none. Spellbox's (`spellbox/src/core/World.ts`, 59) is half-used: pickups, followers, encounters and floor state bypass it, and `query()` allocates every tick. Plain data state plus system functions, with typed arrays where a loop is hot, until a game has enough entities to prove otherwise.
- **A renderer interface over Canvas 2D and WebGL.** Two backends to keep equal is where small engines stall. One GPU stack, two presets.
- **Churn's planned effect VM**, until a second game needs the same effect vocabulary.
- **Physics, networking beyond the room model, a visual editor.**

## Order of work

1. **Decide the home**: a new monorepo for the engine that games consume as workspace packages, or packages inside Churn first. (Churn's ARCHITECTURE already says moving `src/engine` to `packages/engine` is a file move.)
2. **Extract from Churn, gates green at every step** (typecheck, test, sim): the kernel's `GameDefinition`, `InstancedLayer`, `Stage` hooks and dispose, audio, persistence, theme math, tooling. Churn keeps working the whole time; that is the test.
3. **Build the pixel preset with a vertical slice**, not with Spellbox: one town and one route, grid movement, a warp, one scripted NPC, step encounters into a turn-based battle on the kernel. Port the pixel format, editor, chunk cache, transitions and glow as the slice needs them.
4. **Spellbox borrows below the renderer.** It keeps its own engine and renderer, and imports renderer-free layers one at a time where they replace its own copies, starting with the battle core above. It never moves onto the render presets.

## Desktop

Not researched this session; noted because it shapes the renderer choice. Electron ships its own Chromium, so WebGL and WebGPU behave the same on every player's machine, and Steamworks bindings exist for it. Tauri is smaller but uses the system webview (WebView2 on Windows, WebKit on macOS and Linux), so GPU behavior varies by platform. For games, Electron is the conservative default; verify current Steam integration options before committing.

## Open questions

1. Where does the engine live: its own repo, or `packages/` inside Churn until a second game exists?
2. Is "fully simulated pixels" about per-pixel authoring (which exists) or per-pixel simulation such as falling sand (which would be a new kit)?
3. Pixel preset on Three.js as proposed, or a hand-written WebGL2 batcher (smaller, more code to own)?
4. Should the overworld be deterministic and intent-logged like Churn, or is deterministic battle plus snapshot saves enough for the games you have in mind?
5. Open source from the start, or private until the second game ships? It affects licensing of the vendored pieces (cuelume is MIT, Lit is BSD-3; both are fine to redistribute with notices).
