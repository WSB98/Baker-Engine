# Spellbox Inventory: What It Can Give a 2D Engine

Oct 15, 2026 · read-only survey of `C:\Users\wsb98\.vscode\spellbox` at commit `ece72ad`

Spellbox is a 2D top-down roguelite (about 51k lines including vendored Lit): real-time exploration, a Pokemon-style turn-based combat screen with CT initiative, and rune-combination magic, drawn with Canvas 2D and no game engine. This records what its code can contribute to Baker Engine's pixel preset (M2) and what Spellbox would fix in its own engine as it borrows the renderer-free layers (M3; since 2026-10-20 Spellbox keeps its hand-rolled engine rather than being rebuilt). Paths are under `spellbox/src/` unless shown otherwise; line counts are `wc -l`. Classes: **(a)** generic as is, **(b)** generic after the named change, **(c)** game content.

Already extracted in M0: the fixed-step loop, the profiler, the pixel format (see [`../PROVENANCE.md`](../PROVENANCE.md)).

## Overall verdict

- **Worth porting:** the authoring tools (pixel editor, sound studio, dev console), the pixel format, the chunked tile cache design, the transition effects, the glow math, the pure combat helpers, and the overworld's area-as-data idea.
- **Replace, don't port:** the runtime. Combat rules fire at 80% of an animation and turn order depends on frame time; there are seven PRNG copies and `Math.random` in combat; globals and import-time side effects are everywhere; there are no tests.
- **"Fully simulated pixels" does not exist.** Sprites are authored per pixel in code and drawn per pixel at bake time; nothing simulates pixels. `docs/sprite-rendering.md` line 136 lists a per-pixel effect mode as unbuilt.

## Rendering and sprites

| Module | Lines | Class | Notes |
|---|---|---|---|
| `assets/pixelFormat.ts` | 60 | a | Extracted (now `pixel/format.ts`, decoding to indices). |
| `assets/sprites.ts`, `static_assets.ts`, `norse_runes.ts`, `playerBody.ts` | 1332, 1190, 474, 170 | c | The art, as code. Stays Spellbox's content, already in the format `pixel` decodes. Palette swaps today mean a new object (`getBuildingTiles` shares one grid over five palettes; `REVIVE_POTION_ITEM` re-palettes `POTION_ITEM`). `composeBody` layers the player from wardrobe parts into 7 directions. |
| `renderer/SpriteRenderer.ts` | 240 | b | Bakes each (sprite, frame, scale, flip, glow) to an `ImageBitmap`, LRU of 1,000, keyed by object identity, so palette swaps and identical sprites duplicate bakes. Edge glow is a second pass on edge cells under `shadowBlur`. The GPU replacement is indexed textures plus palette lookups (M2). |
| `renderer/CanvasRenderer.ts` | 284 | b | Logical 1600x900, three render modes, quality scale, `uiScale` keeping the Lit overlay aligned (`_publishOverlayTransform`, re-run on resize and DPR change). **No integer scaling**: `bufScale` is fractional, so pixels come out uneven. Port the overlay alignment; replace the rest with the pixel camera. |
| `renderer/Camera.ts` | 101 | b | Follow, zoom, clamp, tick snapshot and interpolated `beginRender(alpha)`, whole-pixel snap, teleport detection (hard-coded 400 px). |
| `renderer/TileRenderer.ts` | 1383 | b/c | 16x16-tile chunks (512 px) in ground and canopy layers, cropped to content, a 96 MiB LRU budget, on-demand bake plus one nearest-first prefetch per frame, `warmTileCache` and `bakeView(budgetMs)`. **No invalidation**: maps must not change once drawn. Lines 692-998 are the generic chunk cache; the rest draws tiles as vector strokes (content). Measured: the outdoor hub went from about 30 to 144 fps with chunking. |
| `renderer/glow.ts` | 204 | a | `glowRing`: an analytic gaussian annulus from a Bessel-integral lookup, 3-4x cheaper than a live blur. Becomes a shader term. |
| `renderer/Backdrop.ts` | 45 | a | A one-time half-resolution blurred snapshot instead of `backdrop-filter`. |
| `renderer/AssetCollider.ts` | 116 | b | Colliders from a sprite's frame-0 silhouette. |
| `renderer/Icons.ts` | 254 | b | A `Path2D` cache for SVG icons; drop the path data. |
| `game/transition.ts` | 201 | b | A curtain (`out`, `hold`, `prime`, `in`) with a Bayer 4x4 dither dissolve and an iris, baking tile chunks while it is down. Becomes a full-screen shader. |
| `systems/GrassSystem.ts`, tall grass in `TileRenderer` | 50 | c | 8 variants x 96 frames in one atlas, with live per-stalk disturbance near the player. A good example for animated tiles. |
| `scenes/worldPass.ts` | 95 | c | Draw order: ground chunks, grass behind, pickups, y-sorted entities, prop re-blits in front, grass in front, canopies, curtain, Lit. Sprites keep a fixed screen size whatever the zoom, so movement code divides by zoom: a fix for Spellbox's own renderer. |

## Tools

| Tool | Lines | Class | Notes |
|---|---|---|---|
| Pixel editor: `devPixelEditor.html`, `components/dev/SpellboxPixelEditor.ts`, `SpellboxPixelCanvas.ts`, `devTools/pixelEditor/` (`editorState` 150, `tools` 227, `exportFormat` 92, `drafts` 96, `assetCatalog` 65) | 898 + 377 + 630 | b | Pencil, eraser, fill, line, rect, magic select, brushes, mirror, frames, onion skin, 100-step undo. Drafts save through a dev-only Vite middleware to `dev-drafts/`; export is TypeScript source copied to the clipboard. Only `assetCatalog.ts` knows Spellbox content. Retarget to `IndexedImage` and write files directly. |
| Sound studio: `devSoundStudio.html`, `devTools/soundStudio/`, `SpellboxSoundStudio.ts`, `SpellboxKnob`, `SpellboxScope` | 726 + 202 + 131 | b | Same drafts store; exports a recipe. Retarget to Baker's recipe format. |
| Dev drafts middleware (`vite.config.ts` lines 20-97) | | a | |
| `dev/DevPanel.ts`, `dev/DevConsole.ts` | 168, 260 | a | A draggable panel and a command console with autocomplete. |
| `tools/extract-sprites.html` | 199 | a | Finds sprite bounding boxes in a PNG sheet; the start of a PNG import path. |
| `sprites-catalog.ts` | 1049 | c | Sprite preview with PNG download, tied to content. |
| Benchmarks `devTools/bench.ts`, `combatBench.ts` | 312, 252 | c | `combatBench` seeds `Math.random` to get repeatable fights: proof the battle needs a seeded core. |

There are no tile, map or area editors; maps are generated in code.

## Core runtime and overworld

| Module | Lines | Class | Notes |
|---|---|---|---|
| `core/GameLoop.ts` | 111 | a | Extracted (now `runtime/loop.ts`). |
| `core/Profiler.ts` | 152 | a | Extracted (now `runtime/profiler.ts`). |
| `core/SceneStack.ts` | 68 | b | Only the top scene updates; draw starts from the topmost non-overlay. `SceneId` is a closed game union. |
| `core/World.ts` | 59 | b | A small ECS: entities as maps of component bags. `query()` scans every entity and allocates each call; no archetypes, no id reuse. Bypassed by pickups, followers, encounters and floor state. Baker deliberately has no ECS until a game proves it needs one. |
| `core/EventBus.ts` | 23 | b | Typed pub/sub, unused (no emitters). |
| `game/context.ts` | 117 | c | Module-level singletons, and the player entity created at import time. Worth making an explicit app object. |
| `game/flow.ts` | 259 | c | The only code that changes scenes; mixes navigation with run rules. |
| `systems/MovementSystem.ts` | 139 | b | AABB against tiles with 1 px substeps, axis-separated sliding, an escape for embedded entities. Speed and colliders divided by zoom (a rendering concern leaking into physics). Free-pixel movement, not a grid. |
| `systems/InterpolationSystem.ts` | 40 | a | Previous position per entity, `renderPos(alpha)`, teleports over 48 px drawn unlerped. |
| `systems/InteractionSystem.ts`, `AnimationSystem.ts`, `RenderSystem.ts` | 67, 27, 88 | b | Nearest interactable; frame ticking (no named clips or events); y-sorted drawing. |
| `world/TileMap.ts` | 87 | b | Global `TILE_SIZE = 32`; tiles are objects, not typed arrays; blocking hard-codes tile types plus a `':walkable'` string hack. |
| `areas/types.ts`, `AreaHost.ts`, `exits.ts`, `asciiMap.ts`, `registry.ts` | 72, 171, 41, 21, 14 | b | `AreaDef`: `build()` returns a tile map, named spawns, exits (zone plus target) and placements, with lifecycle hooks. AreaHost loads and unloads, owns the area's entities, caches layouts, keeps a one-level interior stack, and pre-bakes. Closed unions for exit kinds; procedural floors bypass it entirely. The idea is right; the M2 version is one map-source interface (ASCII, Tiled JSON, generator) and a general area stack. |
| `world/ShapeMask.ts`, `PathCarve.ts` | 132, 81 | a | Procedural generation helpers; inject the RNG. |
| `world/TownGen.ts`, `FloorInitializer.ts`, `data/LevelDirector.ts` | 639, 211, 195 | c | Pure in (seed, floor); content. |
| `input/InputManager.ts` | 147 | b | Keyboard and mouse only; hard-coded key map; no gamepad, touch or buffering; a press between ticks lands next tick. |
| `save/SaveSlotManager.ts` | 131 | b | Three localStorage slots, versioned with a V1-to-V2 migration on read, quota-safe writes. Generic with injected keys and a migration chain. |
| `save/SaveSystem.ts`, `game/session.ts` | 102, 278 | c | Hand-copied save shapes; known reload exploits (`docs/tech-debt.md`). Intent-log saves remove the class of bug. |
| `tutorial/TutorialManager.ts` | 468 | c | A hand-written state machine; the case for a script runner. |

**Determinism:** mulberry32 copied six times (`data/Cards.ts:709`, `data/LevelDirector.ts:187`, `world/TownGen.ts:37`, `world/presets/index.ts:32`, `ui/RuneSignature.ts:31`, `devTools/combatBench.ts:98`) plus a different stateless generator in `data/ScalingController.ts:350` that sticks at 0 from a 0 state. `Math.random` in combat and run seeding; `Date.now()` and `performance.now()` drive visual pulses and tile animation.

## Combat

`combat/` is 6,127 lines; `CombatScene.ts` alone is 3,502 and holds rules (`applyAction` L2347, `applyDmgToOne` L2141, `tryProcStatus` L2738, `tickStatusEffects` L2795, `checkEnd` L2538, mines, item abilities), AI (`beginActorTurn` L1652, targeting L1770-1822), input (reads the input manager directly, with modal flags), presentation timing (damage applied at 80% of an animation, chain damage deferred per arc), and drawing (L2868-3485), plus the Lit view-model rebuilt every frame (L475-788).

| Module | Lines | Class | Notes |
|---|---|---|---|
| `combat/CombatGrid.ts` | 264 | a | Templates, occupancy, exposure, BFS reach, footprints. |
| `combat/CombatTargeting.ts` | 161 | a | Side context; AoE, shotgun and chain target sets; `rollChainPath` takes an injected RNG. |
| `combat/StatModifiers.ts` | 51 | a | Status effects to stat modifiers through a table. |
| `systems/TurnSystem.ts` | 82 | a | CT initiative; `predictTurnOrder` already computes exact event jumps. A deterministic core advances CT by that jump, not by frame time (today `advanceCT(dt * 5)`). |
| `combat/CombatHelpers.ts` | 577 | b/c | `rollDamage` hard-codes 8% miss, 12% crit, plus or minus 15% variance with `Math.random`; enemy tables live here. |
| `combat/CombatAnimRenderer.ts`, `SpellPreviewAnimations.ts` | 596, 522 | c | Keyed by rune; the sequencing pattern (progress, a hit frame, sub-arcs) is generic. |
| `combat/BattleFloatSystem.ts` | 63 | b | Damage numbers; inject fonts. |

**The battle core** on `GameRules`, the first borrow worth making (the kernel never draws, so Spellbox keeps its renderer): state (combatants with rules fields only, CT values, auras on any unit, pending mines, phase, RNG, the log as data); intents (`cast`, `strike`, `move`, `useItem`, `useConsumable`, `armMine`; AI as a pure `chooseIntent(state, actor, rng)`); events (`turnStarted`, `damage`, `heal`, `statusApplied`, `statusTick`, `auraSet`, `mineArmed`, `mineDetonated`, `unitDied`, `battleEnded`); a presentation sequencer that turns events into beats and shows each HP change at its hit frame.

## Data and magic

| Module | Lines | Class | Notes |
|---|---|---|---|
| `magic/Rune.ts`, `SpellComposer.ts` | 28, 115 | c (pattern a) | A rune table and a memoized composer over a sparse `COMBOS` override table keyed by delivery plus effect. Some fields are overloaded (`radius` means proc chance for self combos). |
| `data/Cards.ts` | 880 | b/c | A weighted picker with guarantees, bias and predicate combinators (L773-880) is generic. Rarity is weighted per card, not per rarity (`tech-debt.md`): build it as a two-stage draw. |
| `data/ScalingController.ts` | 360 | c | Floor curves (HP x 1.145 per floor), packs, rarity weights. |
| `data/Items.ts`, `Consumables.ts`, `Companions.ts`, `Enchantments.ts`, `Wardrobe.ts` | 75, 74, 190, 146, 164 | c | Content; `Companions.ts` imports the ECS (data coupled to runtime). |

## UI

`components/` is 17,369 lines, `ui/` 3,239, with Lit 3.3.2 vendored. The "shim" pattern mounts one element per screen and polls its events. 22 components each add a `window` keydown listener, with no modal or focus stack and no arbitration with the input manager: the first thing Baker's UI kit needs.

Reusable once their game props are stripped: the typewriter dialogue box (`components/menus/SpellboxDialoguePanel.ts`, 459: 45 characters a second, a blip every 3), the fade-modal host (27), HP bars, the turn strip (210), the action log (264), a tooltip controller (69), a three-card picker (631), grid and list menus, a slot wheel (449), a save-slot picker (448), a toast (87), and a perf overlay (268). Design tokens are hand-synced between `renderer/Theme.ts` and `styles/tokens.css`.

## Audio

| Module | Lines | Class | Notes |
|---|---|---|---|
| `audio/sfx/engine.ts` | 328 | b | cuelume (MIT) with additions: master bus, per-layer pan, tremolo, vibrato, filter sweep, preview. Imports `RECIPES` directly. Baker's engine is Churn's later version; port the per-layer modulation. |
| `audio/sfx/recipes.ts` | 342 | c | The palette; convert to Baker's recipe format. |
| `audio/sfx/sliderSound.ts` | 158 | a | |
| `audio/Sfx.ts`, `Radio.ts` | 116, 476 | b | Hard-coded storage keys and the music base URL. |

`dist/audio` holds 138 MB of music; licensing is per track.

## Backend

`api/src/` (883 lines, Hono on Cloudflare D1 and KV). Generic: `jwt.ts` (61), `db.ts` (40), `util.ts` (44), the CORS and KV rate-limit parts of `middleware.ts` (63). Do not port as is: `password.ts` compares hashes with a non-constant-time `===` (line 22), and `auth.ts` stores one refresh token per user, so a second sign-in ends the first session. Churn's Worker (Google sign-in, hashed sessions in D1) is the better base. `AuthProvider` mixes generic auth with game calls (runs, leaderboard, compendium): split it.

## Spellbox's own tech-debt list (`docs/tech-debt.md`, all items)

- **Architecture:** the unused event bus; `CombatScene` at about 3,500 lines; `devLibrary.ts` hand-builds the library instead of using `AreaHost`; five (actually six) copies of mulberry32.
- **Rendering:** live glows not yet moved to `glow.ts`; `tileHash % n` banding; the title town and tutorial skip the transition curtain; the first grass atlas bakes late; toggling the battle overview mid-animation misplaces floats.
- **Persistence:** compendium upload not wired (fix a logout account bleed first); no idempotency key on run submission; reload exploits (mid-combat or defeat restores the pre-combat save, a pending card is lost, floor-clear offers can be rerolled); the first run after the tutorial is never saved.
- **Data and balance:** rarity weights per card, not per rarity (F9 offers 83% uncommon, 7% rare); four separate card-text formatters; the companion taper cuts off a floor early because of a `Math.floor`.

## Tooling

No tests, lint or CI. TypeScript 5.8 strict with `noUncheckedIndexedAccess`; Vite 6 with nine dev-only HTML entries. The main bundle is 854,567 bytes (233,475 gzipped). Deploys by pushing to `master` (Cloudflare Pages) and `wrangler deploy` for the API.
