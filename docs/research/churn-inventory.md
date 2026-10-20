# Churn Inventory: What Is Left to Extract

Oct 15, 2026 · read-only survey of `C:\Users\wsb98\.vscode\churn` at commit `f379a80`

Every Churn module that could become engine code and has not yet, with what it would take. Line counts are `wc -l`. Classes: **(a)** generic as is, **(b)** generic after the named change, **(c)** game content (stays in Churn). What M0 already extracted is in [`../PROVENANCE.md`](../PROVENANCE.md).

## Host and server (M1, the heart of the engine)

| Module | Lines | Class | What it takes |
|---|---|---|---|
| `src/host/authority.ts` | 502 | b | Imports Churn's engine and bots directly; about 78 references to skirmishes, planning, battles, matches, ghosts and checkers. Make it generic over `GameRules`; move pacing (planning deadline, turn deadlines, battle ticks every 100 ms, intro and verdict beats, fast-forward, watching) into a hook the game supplies. Keep: seats (human or bot), `submit`, per-seat `emit` of view plus events, the injected `Clock` (`now`, `schedule`, `cancel`), the intent log and `save()`, faults (a refused bot intent replaced by a safe one, so a live game never hangs), pause. |
| `src/host/transport.ts` | 41 | b | `Transport { send, subscribe }` and `HostMessage` are generic in shape; the message payloads are typed to Churn's view and events. |
| `src/host/local.ts`, `worker.ts` | 67, 52 | b | The Web Worker host and its main-thread transport: generic once `Authority` is. |
| `src/host/room.ts` | 288 | b | A lobby of seats, then one `Authority` with people in bot seats; stand-in bots for dropped players, rejoin tokens, host controls, rate limit, back to the lobby. Runtime-agnostic already (`Clock` + `Connection`). Generic once seat count and bot levels are options. |
| `src/host/protocol.ts` | 136 | b | The wire format, plus `parseClientMessage`/`parseIntent` that rebuild untrusted input field by field. The parse-don't-trust pattern is the engine's; Churn's intent parser is content. |
| `src/server/verify.ts` | 62 | b | Replays a client's save from the server-dealt seed: generic over `GameRules` with `replay`. |
| `src/server/http.ts` | 113 | a | JSON, security headers, body cap, same-origin check, cookies, tokens. |
| `src/server/session.ts`, `auth.ts`, `claims.ts` | 49, 91, 40 | b | Google OIDC code flow with PKCE (openid scope only), sessions hashed in D1. Configuration: client id, cookie names, table names. |
| `src/server/room-object.ts` | 107 | b | The Durable Object per room: sockets to `Room`, alarms as the clock, results written to D1. |
| `src/server/index.ts`, `account.ts`, `names.ts` | 99, 100, 8 | c | Churn's routes and account features. |

## Scene and pieces

| Module | Lines | Class | What it takes |
|---|---|---|---|
| `scene/markers.ts`, `bars.ts`, `shots.ts`, `fx.ts`, `auras.ts` | 203, 135, 228, 209, 91 | b | Become `InstancedLayer` specs (M1 step 2). Content to keep in Churn: marker styles, bar fields and team uniforms, shot colors and shapes, effect kinds. |
| `scene/popups.ts` | 102 | b | World-anchored DOM labels (damage numbers): project a world point to the screen each frame. Inject the colors and CSS. |
| `scene/portrait.ts` | 50 | b | "Render once offscreen to an image, then release the context" is generic; the king and framing are content. |
| `scene/viewer.ts` | 59 | b | One model on a turntable, on its own small Stage: generic once it stops importing Churn's sound. |
| `scene/choreography.ts`, `sequence.ts` | 117, 91 | c | Pure timing over Churn's events. Their `nearness`/`spread`/`stagger` helpers are a candidate for a sequencing kit once a second game needs one. |
| `scene/table.ts`, `pedestals.ts`, `board.ts`, `frame.ts`, `kit-fx.ts` | 158, 87, 48, 16, 241 | c | Board content. `kit-fx.ts`'s `Stagehand` interface is a good presenter-to-effects seam to copy. |
| `pieces/build.ts` | 235 | a/b | A procedural mesh kit: lathe from Catmull-Rom with simplification, lofts, box/ball/torus accessories, per-face part painting, quality tiers, creased normals. Only coupled to the part list in `spec.ts`. A strong engine candidate for any game that builds props in code. |
| `pieces/motion.ts`, `material.ts` | 55, 158 | b | Shader motion through `onBeforeCompile` on `MeshStandardMaterial`. Generic pattern: one table is the source for both the GLSL defines and the CPU durations. Needs each motion as a registered `{ id, duration, glsl }` snippet instead of the hard-coded if-chain, and the time uniform from `stage.uniforms`. |
| `pieces/layer.ts` | 187 | b | A variant-keyed instanced batcher with picking and power-of-two growth. Inject `key`, `build`, `matrix`, `style`. |
| `pieces/glyphs.ts` | 130 | b/c | A canvas-drawn atlas with per-cell UVs: the nearest thing to a sprite atlas in Churn. |
| `pieces/spec.ts`, `specs.ts`, `forms.ts` | 83, 244, 484 | c (types b) | Chess pieces. The `Form = spec => spec` composition pattern is reusable. |

## Presentation and input

| Module | Lines | Class | What it takes |
|---|---|---|---|
| `presenter.ts` | 785 | c | The contract is the engine's (the view is the truth; animate toward it; events add flourishes; holds for carried pieces); the code is chess. |
| `narrator.ts`, `cues.ts`, `lens.ts`, `inspect.ts`, `rival.ts` | 205, 54, 37, 147, 21 | c | All pure `(before, after, events) -> outputs`: the pattern to copy. |
| `input.ts` | 562 | b/c | Split out the generic parts: listener registration with an off-list, the drag threshold, middle/right-button orbit, wheel zoom, pinch. The rest composes chess intents. |
| `main.ts` | 411 | c | The game shell. |

## Audio, settings, UI

| Module | Lines | Class | What it takes |
|---|---|---|---|
| `audio/radio.ts` | 316 | b | Crossfading music player: inject the track manifest (now `songmap.json` plus `import.meta.glob`) and the mixer. |
| `audio/ui-sounds.ts` | 58 | b | Every control's hover and press through `composedPath()` (reaches into Lit's shadow roots). Inject `play(name)`. |
| `graphics.ts` | 23 | b | Quality and frame-cap settings; imports Churn's `Quality` type. |
| `ui/metrics.ts` | 67 | b | The fps/draw-call readout; its Stage use is already structural. Needs its styles injected. |
| `ui/settings.ts`, `ui/corner.ts` | 419, 101 | b/c | A tabbed settings shell; tabs and hotkeys are content. |
| other `ui/*` | | c | The HUD. |

## Tooling

| Tool | Class | What it takes |
|---|---|---|
| `scripts/sim.ts` | b | Headless whole games, every one replay-checked: a determinism gate and balance report. The harness (load the rules through Vite's `runnerImport`, play N seeded games, replay-check each) is generic over `GameRules` plus a bot policy. |
| `scripts/swarm.ts` | b | Real WebSocket seats against a room: generic once the room is. |
| `vite.config.ts` `gameLabs` | a | Serves the game page plus a lab script at a dev-only route, so labs show the real UI. |
| `dev/*.ts` | c | Churn's dev pages; their conventions (URL presets, `window.churn`, capture) are now the engine's. |

## What Churn lacks that an engine needs

A tween module (now in `math/ease.ts`), hook lists on the stage (done), `dispose()` (done), asset loading, glTF, post-processing (bloom planned), a sprite batcher and atlas (M2), a scene graph or ECS (deliberately none), and a fixed-step loop (Spellbox's, now in `runtime/loop.ts`).
