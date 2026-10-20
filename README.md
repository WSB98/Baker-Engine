# Baker Engine

A web game engine in TypeScript, built out of the games built on it.

Baker Engine runs on the open web stack: Three.js for rendering (3D, and 2D through a fixed top-down camera), Lit for UI, Web Audio for live-synthesized sound, and a pure, deterministic rules kernel that runs the same in the browser, a Web Worker, a server and a test runner. It ships wherever static files go, and can be wrapped for desktop later.

Every module was extracted from a working game rather than designed ahead of one: [Churn](../churn) (a 3D roguelike chess auto-battler) and [Spellbox](../spellbox) (a 2D pixel-art roguelite).

## Status

**M0 (2026-10-15): the repo and the basics.** Six layers, 37 tests, three typecheck projects, an architecture test, one verified dev page, and the docs. No game consumes the engine yet: that is M1. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/ROADMAP.md](docs/ROADMAP.md).

| Layer | What it gives a game |
|---|---|
| `baker-engine/kernel` | The rules contract (`GameRules`: `create`, `apply`, `view`), a seeded RNG that lives in state, drafts, state hashing, intent-log saves and replay. Pure. |
| `baker-engine/math` | Easing curves, the tween primitive, OKLCH color. Pure. |
| `baker-engine/pixel` | Pixel art as glyph rows in source, decoded to palette indices. Pure. |
| `baker-engine/runtime` | A freezable presentation clock, a fixed-step loop, a store with a Lit controller, persisted settings, a frame profiler. |
| `baker-engine/render` | `Stage` (render on demand, orthographic views, orbit, zoom) and `InstancedLayer` (one draw call per family of things, animated on the GPU), picking. |
| `baker-engine/audio` | Recipe-based synthesis (tones, noise, FM, modal strikes), an engine with buses and a limiter, a typed mixer. |

## Quick start

```bash
npm install
```

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run dev
```

Then open `http://localhost:5180/` for the dev pages. `dev/stage.html` shows the render layer: click the floor, right-drag to orbit, wheel to zoom.

## First commit

This folder is not a git repository yet. To make it one:

```bash
git init
```

Then create a `.gitignore` with:

```
node_modules/
dist/
shots/
*.log
```

and make the first commit when you're happy with it.

## Docs

Start with [docs/README.md](docs/README.md): a reading order through the architecture, the roadmap, a reference for each layer, provenance, a glossary, guides, and the research behind it all.

## License

Private and unlicensed for now; see the open questions in [docs/ROADMAP.md](docs/ROADMAP.md).
