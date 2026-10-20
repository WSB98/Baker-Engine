# Using Baker Engine in a Game

> **Status: tested once (2026-10-19).** Churn links the engine and loads `baker-engine/scenes` (the Central Park backdrop) on demand. Everything below is what that wiring needed; the rest of M1 (Churn's own copies replaced by engine imports) will add to it.

## Install

The engine is a local package of TypeScript source with no build step. From the game's folder:

```bash
npm install ../Baker-Engine
```

npm records it as `"baker-engine": "file:../Baker-Engine"` and links the folder (a junction on Windows), so engine edits show up in the game immediately, hot reload included. The game must also depend on the peers it uses: `three` (for `render`, `art`, `world`, `scenes`) and `lit` (for `runtime`'s `StoreController`).

## Configure Vite

Three settings, all in the game's `vite.config.ts` (Churn's is the working example):

```ts
import { realpathSync } from 'node:fs'
import { searchForWorkspaceRoot } from 'vite'

const BAKER = realpathSync('node_modules/baker-engine')

export default defineConfig({
  // 1. One three and one Lit. The linked engine has its own dev copies; without this the page gets two
  //    Three.js instances, and the engine's materials don't work with the game's renderer.
  resolve: { dedupe: ['three', 'lit'] },
  // 2. The dev server may read the engine's real folder, which is outside the game's.
  server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), BAKER] } },
})
```

3. **Chunking.** Load big, optional engine layers (`scenes`, `world`) with a dynamic `import()` so they get a chunk of their own and stay off the first load. Don't add a manual chunk group that matches engine paths: Rolldown pulls a group's dependencies in with it, and a group matching `scenes` swallowed all of three.js and made the "lazy" chunk eager (measured: the park chunk went to 156 kB gzipped and vendor fell to 7 kB). The engine's source resolves outside `node_modules`, so a `vendor` rule on `/node_modules/` leaves it alone.

## Configure TypeScript

The engine's `exports` map points at `.ts` files, which `"moduleResolution": "bundler"` follows. The game type-checks the engine's source with its own compiler options, so the game should be at least as strict as the engine's `tsconfig.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`); Churn already is.

The engine's files, compiled from their real folder, would find the engine's own `@types/three`. Two copies of the same types are not interchangeable, so map them to the game's:

```jsonc
// tsconfig.json, compilerOptions
"paths": {
  "three": ["./node_modules/@types/three"],
  "three/*": ["./node_modules/@types/three/*"]
}
```

## Packaging and deploy

The engine ships as TypeScript source and is compiled into the game's own bundle, so it costs players only what the game imports. `"sideEffects": false` in the engine's `package.json` lets the bundler drop every unused module. Measured on Churn (2026-10-19, gzipped): first load went from 237.6 kB to 240.2 kB (+1.8 kB game code for the backdrop glue and the look-around camera, +0.8 kB vendor for one three.js helper), and the park is a 16.9 kB chunk fetched only when the backdrop is on.

How the game gets the engine, by stage:

| Stage | Dependency | Works for | Catch |
|---|---|---|---|
| **Now** | `"file:../Baker-Engine"` (a link) | Local dev, and deploys run from this machine (`npm run deploy`) | A fresh clone or a CI/Cloudflare build has no `../Baker-Engine`, so the install fails there. |
| **Once Baker is a git repo** | `"github:<owner>/baker-engine#v0.2.0"`, a tag or commit | Any machine and CI; npm installs a real copy, peers come from the game | Engine changes need a tag and a version bump in the game; for side-by-side work, `npm link ../Baker-Engine` locally and keep the pinned version in `package.json`. |
| **If other people consume it** | A private registry (GitHub Packages) with semver | Teams, outside users | Publishing is an external action; the owner's call each time. |

A copied install (`npm install --install-links ../Baker-Engine`) avoids the link but loses live edits; it isn't worth it while both repos change together.

## Import by layer

```ts
import { draft, replay, roll, seedRng, type GameRules } from 'baker-engine/kernel'
import { oklchToLinear, progress, smoothstep } from 'baker-engine/math'
import { indexed } from 'baker-engine/pixel'
import { FrameClock, Persisted, Store, StoreController } from 'baker-engine/runtime'
import { InstancedLayer, ISO, Stage, TOP } from 'baker-engine/render'
import { Mixer, scale } from 'baker-engine/audio'
import { findPath, hopPose, Route } from 'baker-engine/nav'
import { Rabbit, toon, toonLook } from 'baker-engine/art'
import { AdAtlas, Crowd, Viewability } from 'baker-engine/world'
const { CentralPark } = await import('baker-engine/scenes') // on demand: it's the biggest layer
```

Keep the game's own layering too: rules code (which must stay pure) imports only `baker-engine/kernel` and `baker-engine/math`, never `render` or `audio`. Churn's architecture test enforces this for its own folders and can list the engine's subpaths the same way.

## The shape of a game

1. **Rules:** implement `GameRules` (see [`../modules/kernel.md`](../modules/kernel.md)). Pure, in their own folder, with their own no-DOM tsconfig.
2. **Host:** today, the game's own (Churn's `Authority` in a Web Worker). From M1, the engine's.
3. **Client:** a `Store` for the latest view; a `Stage` with `InstancedLayer`s; a presenter that animates events and settles on the view; a `Mixer` with the game's sound table; Lit components for the HUD.
4. **Dev pages:** one per system, with URL presets and `?capture`, following [`../modules/tools.md`](../modules/tools.md).
