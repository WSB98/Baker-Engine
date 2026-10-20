# Baker Engine

A web game engine in TypeScript, built out of the games built on it.

Baker Engine runs on the open web stack: Three.js for rendering (3D, and 2D through a fixed top-down camera), Lit for UI, Web Audio for live-synthesized sound, and a pure, deterministic rules kernel that runs the same in the browser, a Web Worker, a server and a test runner. It ships wherever static files go, and can be wrapped for desktop later.

Every module was extracted from a working game rather than designed ahead of one: [Churn](https://baker.games/games/churn) (a 3D roguelike chess auto-battler) and [Spellbox](https://baker.games/games/spellbox) (a 2D pixel-art roguelite).

## Status

**Version 0.1.0.** M0 is done (2026-10-15), and the world track is under way (2026-10-19). There are eleven layers, 77 tests, three typecheck projects and an architecture test. Churn is the first consumer: it loads `scenes` behind its board and uses `render`, `world`, `physics` and `nav`. Next is M1, where Churn replaces its own copies of the kernel, stage and audio with engine imports. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/ROADMAP.md](docs/ROADMAP.md).

| Layer | What it gives a game |
|---|---|
| `baker-engine/kernel` | The rules contract (`GameRules`: `create`, `apply`, `view`), a seeded RNG that lives in state, drafts, state hashing, intent-log saves and replay. Pure. |
| `baker-engine/math` | Easing curves, the tween primitive, OKLCH color. Pure. |
| `baker-engine/pixel` | Pixel art as glyph rows in source, decoded to palette indices. Pure. |
| `baker-engine/runtime` | A freezable presentation clock, a fixed-step loop, a store with a Lit controller, persisted settings, a frame profiler. |
| `baker-engine/render` | `Stage` (render on demand, orthographic views, orbit, zoom, and perspective look and seat rigs) and `InstancedLayer` (one draw call per family of things, animated on the GPU), picking. |
| `baker-engine/audio` | Recipe-based synthesis (tones, noise, FM, modal strikes), an engine with buses and a limiter, a typed mixer. |
| `baker-engine/nav` | Path graphs and A*, routes, the hop cycle, facings. Pure. |
| `baker-engine/physics` | Flight arcs baked once and sampled, instead of a simulated physics world. Pure. |
| `baker-engine/art` | The toon look with ink outlines, an SDF mesher, rigs, Bun the Dutch rabbit, crowd folk. |
| `baker-engine/world` | Crowds, spawning, the backdrop clock, the in-world ad atlas, ad sources and viewability, billboards. |
| `baker-engine/scenes` | Ready-made backdrops: Central Park. |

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

## Using it in a game

Games consume the TypeScript source and compile it into their own bundle, so a game pays only for the layers it imports. [docs/guides/using-baker-in-a-game.md](docs/guides/using-baker-in-a-game.md) covers the dependency, the Vite and TypeScript settings, and lazy-loading heavy layers.

## Docs

Start with [docs/README.md](docs/README.md): a reading order through the architecture, the roadmap, a reference for each layer, provenance, a glossary, guides, and the research behind it all.

## License

[MIT](LICENSE). Third-party lineage (cuelume, OKLab, sfc32, and the techniques the SDF mesher follows) and its licenses are recorded in [docs/PROVENANCE.md](docs/PROVENANCE.md).
