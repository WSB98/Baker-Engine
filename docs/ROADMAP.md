# Baker Engine Roadmap

How the engine grows, milestone by milestone. Each milestone ends green on the gates in [`ARCHITECTURE.md`](./ARCHITECTURE.md#verification-gates), and the rule throughout is the one locked decision that shapes everything else: **extract, don't design**. Work comes out of a game that already uses it, and that game moves onto the engine in the same milestone.

The research behind this order is [`research/engine-extraction.md`](./research/engine-extraction.md); the detailed inventories of what is left to extract are [`research/churn-inventory.md`](./research/churn-inventory.md) and [`research/spellbox-inventory.md`](./research/spellbox-inventory.md).

## M0: the repo and the basics (done, 2026-10-15)

The engine exists, with its leaf modules, gates and docs. See ARCHITECTURE.md "Status".

## M1: Churn runs on Baker Engine

Churn becomes the first consumer. Nothing in the engine is proven until a game depends on it.

1. **Wire Churn to the engine.** Add `baker-engine` as a `file:` dependency in Churn and replace Churn's copies with engine imports: `rng`, `hash`, `draft`, `replay` (through `GameRules`), the color math, `Persisted`, `Store`, the audio engine and modal synth. Churn's typecheck, tests and `npm run sim -- --games 500` stay green at every step.
2. **Move Churn's scene onto `Stage` and `InstancedLayer`.** Port markers, bars, shots, fx and auras to layer specs; Churn keeps its lights, palette and board framing as options and game code. Verify every effect in `dev/skirmish.html` and the idle budget in the game.
3. **Extract the host.** Make Churn's `Authority`, `Room`, `Transport`, the wire protocol and replay verification generic over `GameRules`, with the game-specific pacing (planning deadlines, battle ticks, intro beats) moved into a hook the game supplies. This is the heart of the engine: a deterministic authority that runs in a Worker locally and a Durable Object online. Gates: Churn's host, room and server tests, and `scripts/swarm.ts` against `wrangler dev`.
4. **Extract the server platform:** sessions, Google sign-in, security headers, rate limits and the per-room Durable Object (`src/server/`), behind configuration.

*Done when* Churn's own copies of these modules are deleted and every Churn gate is green.

Churn's `CLAUDE.md` says core shapes (`GameState`, the `Intent`/`GameEvent` unions, the `Host` contract, layer boundaries) change only after asking: step 3 needs the user's go-ahead.

## The world track (started 2026-10-19)

Living backdrops with in-world ads, alongside M1. The baseline is in (`nav`, `art`, `world`, `scenes`; ARCHITECTURE.md "Status"). Next, in order:

1. **Bun, for real: done 2026-10-19** (`modules/art.md`, "Bun"). Left: make Bun the studio mascot beside Loaf on the Baker Games site (renders via `?capture` and `frame(t)`), constant-pixel ink, and instanced rabbits if a game wants a crowd of them.
2. **Budgets on a real phone.** The park measures 33 draws and 93k triangles at mid; the research targets for a mid phone are 16 draws and 50k. Merge the static scenery (ground, paths, pond, posts) into one or two draws, drop ink past a distance, and measure on hardware.
3. **Viewability, honestly.** Occlusion by scene geometry and the HUD, idle-time exclusion, then a beacon endpoint on the Worker (consent-gated in the EU, UK and Switzerland). Needed before any sponsor is sold.
4. **Direct-sold creatives.** An `AdSource` reading a manifest from the game's own Worker and R2 (creative images, click URL, flight dates), and a per-channel build flag choosing the chain (house ads on our own site and itch; park brands only on portals).
5. **More worlds.** A second scene (Spellbox's? a beach? a city rooftop) is when `scenes` earns shared props (trees, lamps) as their own module.

## M2: the pixel preset, through a vertical slice

A small Pokemon-style game proves the 2D side: one town and one route, grid movement, a warp, one scripted NPC, step encounters into a turn-based battle on the kernel. Each engine piece below is built when the slice needs it, not before.

- **Pixel camera:** render into a low-resolution target (for example 320x180) with nearest sampling, then scale up by a whole number and letterbox. No fractional pixels.
- **Indexed sprites:** `IndexedImage` (already in `pixel/`) uploaded as an 8-bit texture; palettes as rows of a palette texture; the shader looks colors up. Palette swaps, team colors, flashes and palette cycling cost a uniform, never a re-bake.
- **Sprite batcher:** an `InstancedLayer` spec per atlas (position, frame, palette row, flip, sort key).
- **Tilemaps:** typed-array layers, a tile-property table, chunked static meshes with `invalidate(tx, ty)`, animated and auto tiles. Spellbox's chunk design (budget, nearest-first prefetch, warm before reveal) carries over.
- **Transitions:** one full-screen shader for fade, wipe, mosaic, iris and Spellbox's Bayer dither dissolve.
- **Overworld kit:** grid stepping with turn-in-place and a buffered next step, tile behaviors (ledges, water, warps), step-based encounter tables, a script runner (`say`, `choice`, `move`, `face`, `wait`, `warp`, `setFlag`, `battle`) with a story-flags store, NPC wander and sight lines.
- **UI kit (Lit):** a modal and focus stack that owns keyboard routing, a typewriter dialogue box, menu lists, bitmap or pixel fonts.
- **Battle kit:** Spellbox's pure helpers (grid, targeting, CT initiative with exact turn prediction, stat modifiers) as a kernel-side kit.
- **Tools:** Spellbox's pixel editor and sound studio retargeted to the engine formats, writing files through a dev middleware instead of the clipboard; a tile and map editor.

*Done when* the slice is playable start to finish in a browser, deterministic (replay-checked), and every engine piece it uses has tests and a dev page.

## M3: Spellbox keeps its own engine, and borrows below the renderer

Decided 2026-10-20: Spellbox is not rebuilt on Baker Engine. Its hand-rolled 2D engine (a Canvas 2D world, its own ECS and fixed-step loop, Lit menus over the canvas) is part of what the game is, and it stays. Spellbox remains a source for the engine (the loop, the profiler and the pixel format came from it, and M2 borrows its chunk, transition and tool designs), and it may become a consumer of the layers that never draw:

- **Can borrow:** `kernel`, `math`, `pixel`, `runtime`, `audio`, `nav`, `physics`. None of them imports Three.js; `runtime` needs Lit, which Spellbox vendors, so its first import of `runtime` also moves it to the `lit` package (or aliases it).
- **Never:** `render`, `art`, `world`, `scenes`, or the M2 pixel preset. They are Three.js, and Spellbox draws with its own renderer (Canvas 2D today; its own planned WebGL2 batcher, `spellbox/docs/rendering.md`, would be hand-written too).

The borrow worth the most is a pure battle core on `GameRules`: intents (`cast`, `strike`, `move`, `useItem`, `armMine`), events (`damage`, `statusApplied`, `unitDied`, ...), and a presentation sequencer in Spellbox's own renderer, so the rules never wait on an animation again. Details in [`research/spellbox-inventory.md`](./research/spellbox-inventory.md).

There is no milestone gate. Each borrow is its own change, made in Spellbox under Spellbox's `CLAUDE.md`, and follows [`guides/growing-the-engine.md`](./guides/growing-the-engine.md): Spellbox imports the engine's version and deletes its own copy in the same change.

## Later

- **Desktop:** an Electron wrapper (bundled Chromium, so WebGL behaves the same on every machine) and Steam integration. Not yet researched; verify current Steamworks options first.
- **WebGPU:** Three's `WebGPURenderer` once it is stable; Churn's shader patches are written as plain math so the port is mechanical.
- **Post-processing:** bloom on a high quality tier.
- **glTF loading** for games that use authored models.
- **Per-pixel simulation** (falling sand and the like), if wanted: the indexed virtual screen from M2 is its foundation.

## Open questions for the user

1. **License: decided 2026-10-20.** Open source from the start, under MIT (`LICENSE`), with the repository public at https://github.com/WSB98/Baker-Engine. Vendored code is compatible (cuelume is MIT, Lit is BSD-3, Three.js is MIT), with notices.
2. **"Fully simulated pixels":** per-pixel authoring (which exists) or per-pixel simulation such as falling sand (a new kit)?
3. **Pixel preset on Three.js** (proposed) or a hand-written WebGL2 batcher (smaller, more to own)?
4. **Overworld determinism:** log every tick's intent like Churn, or deterministic battles plus snapshot saves?
5. **Engine name in code:** packages are `baker-engine/...`; dev hooks are `window.baker`. Keep, or prefer something else?
6. **Pinning a version:** the repository exists and is public, but the link from Churn (`file:../Baker-Engine`) still works for local builds and deploys from this machine only. Once there is a tag, Churn can pin it (`github:WSB98/Baker-Engine#v0.2.0`) and build anywhere. Tagging and the first release are yours.
