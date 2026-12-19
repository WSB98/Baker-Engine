# tools: dev pages, verification, gates

How Baker Engine is checked. The rule from ARCHITECTURE.md: a green test suite proves the logic, not what a player sees, so anything visual or audible is also checked in a real browser before it is called done.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Dev dependencies (TypeScript, Vite, Vitest, three and lit as dev copies of the peers). |
| `npm run typecheck` | Three projects: `tsconfig.json` (browser: every layer plus dev pages), `tsconfig.pure.json` (kernel, math, pixel with **no DOM**: `window` there is a type error), `tsconfig.node.json` (tests, tools, Vite config). |
| `npm test` | Vitest, every suite in `test/`. |
| `npm run dev` | Vite on **port 5180** (strict), serving `index.html` (a list of dev pages) and `dev/*.html`. Port 5180 keeps Churn's 5173 free. |
| `npm run build` | Typecheck, then a production build of the dev pages into `dist/`. |
| `npm run shot -- <page> [out.png] [query] [--swiftshader] [--do step]...` | `tools/shot.ts`, below. Output folders are created as needed. WebGL on the GPU; `--swiftshader` draws it on the CPU. |

## The architecture test

`test/architecture.test.ts` reads every `.ts` file under `src/` and fails on:
1. a file outside the six layer folders;
2. an import (static, `export ... from`, dynamic `import()`, or side-effect `import 'x'`) of a layer outside the importer's "May import layers" column, or out of `src/`;
3. a package import a layer is not allowed (the pure layers allow none; `runtime` allows `lit`, `render` allows `three`);
4. `Math.random`, `Date`, `performance.`, `setTimeout`, `setInterval` or `crypto.` in a pure layer.

The tables (`ALLOWED`, `PACKAGES`, `PURE`) mirror ARCHITECTURE.md's layer table. Change them only together with that doc.

## Dev pages

Each dev page exercises engine layers in a real browser, with URL presets so any state is one link away, and a `window.baker` hook in dev builds for scripted checks.

| Page | Exercises |
|---|---|
| `dev/stage.html` | Stage, InstancedLayer (both modes), picking, the frozen clock, audio mixer. Presets `view=top`, `zoom`, `freeze`, `still`, `seed`, `capture`. See `modules/render.md`. |
| `dev/icons.html` | The icon set: the whole pack unpacked in the browser, searched by words in `author/name`, each icon's author, license and bytes. Presets `q`, `id`. See `modules/icons.md`. |

Conventions, carried from Churn:
- Every page takes `?capture`, which makes the Stage keep its drawing buffer and mirror each frame into an `<img>`, because headless Chrome does not composite WebGL canvases into screenshots.
- `?freeze=<seconds>` pins the clock for frame-exact screenshots of any animation.
- A new layer or feature gets a dev page (or a section of one) before it is called done.

## tools/shot.ts: headless verification

Drives a page in headless Chrome over the DevTools protocol (Node's built-in WebSocket, no dependency) and screenshots it, in real time. Needs the dev server running.

```
node tools/shot.ts dev/stage.html shots/top.png "view=top&still" --wait 2000
node tools/shot.ts dev/stage.html --do wait:1500 --do click:700,410 --do "eval:baker.stage.frames" --do shot:shots/burst.png
```

Steps: `wait:ms`, `click:x,y`, `down`/`move`/`up:x,y`, `drag:x1,y1,x2,y2`, the same with `@` and a page expression for coordinates (`click@:<js>`), `eval:<js>` (prints JSON), `sample:<ms>,<count>,<js>`, `shot:path`. Env: `CHROME` (browser binary; defaults to the Windows Chrome path), `PORT` (default 5180). Events built inside an `eval` need `bubbles: true` to reach window listeners.

WebGL draws on the machine's GPU (Chrome's ANGLE on D3D11 on Windows), since 2026-12-18 (the owner: "Yes, GPU by default"). `--swiftshader` draws it on the CPU instead, as every run did before: for a machine with no GPU, or to compare with a shot taken that way. SwiftShader is costly: one shot of Ensonya's Taer Torrek at night from the local band took 14 of a 20-thread machine's cores while it ran, where the GPU took under one (ARCHITECTURE, decisions log). Before the page loads, the run asks Chrome which renderer WebGL gets; with no WebGL, or a software renderer (SwiftShader, Windows' Basic Render Driver, llvmpipe), it starts Chrome again on SwiftShader and prints one line saying so. The command line is otherwise unchanged.

Two things differ on the GPU (measured 2026-12-18 on Ensonya's Taer Torrek, 1401 by 821, clock frozen):
- **Shaders compile slower the first time.** Every run starts Chrome with an empty profile, so no shader is cached, and Direct3D's compiler is slow: content a page adds after its first frame arrived about 15 s in, against 7.5 s on SwiftShader and on ANGLE's OpenGL. Wait on the page's own ready signal (an `eval` that awaits it) rather than a fixed `--wait` tuned to SwiftShader.
- **A shot is repeatable but not the same pixels as SwiftShader's.** Two shots in one mode matched exactly (0 pixels); the two modes differed in 1.7% of pixels at night and 2.1% by day, along anti-aliased edges and in screen-space effects (a reflection, shorelines), the scene itself the same. Compare a shot with one taken the same way: shots accepted under SwiftShader are retaken on the GPU, or compared with `--swiftshader`.

`--timeout ms` (default 180000, 0 for none) limits the whole run: when it passes, Chrome is closed and the run fails with "timed out after N s" instead of hanging. A command Chrome refuses (a screenshot while the page navigates) fails naming the command, rather than handing back an empty result; Chrome closing fails whatever was waiting on it. On the way out Chrome and every process it started are ended (`taskkill /T` on Windows, where a plain kill left children holding the profile), and a profile still held after the retries is left with a warning, never an error that hides the run's own result (2026-12-14).

## tools/png.ts: images for visual regression

`readPng(bytes)`, `writePng(image)` and `compareImages(before, after, threshold = 24)`, in Node with no dependency (its own `zlib`). Reads 8-bit grey, grey and alpha, RGB and RGBA, not interlaced (what Chrome's screenshots and most tools write) into RGBA, and refuses anything else naming why; writes RGBA. A pixel differs when any channel is more than `threshold` apart; the result counts them, their share, the worst channel difference, and a diff image (the new image greyed and dimmed, each differing pixel red). Exported as `baker-engine/tools/png` for a game's Node scripts. Ensonya RTS's `tools/tour-check.ts` is the first user: it shoots each stop of its tour through `shot.ts` and compares it with an accepted shot. Tests: `test/png.test.ts` (round trips, every row filter, refusals, one changed pixel).

## The preview browser (agents in the Claude desktop app)

The app's preview tools read `.claude/launch.json` from the session's project folder. From a Churn session, the M0 verification added a temporary `baker-dev` entry there (`npm --prefix C:/Users/wsb98/.vscode/Baker-Engine run dev`, port 5180) and removed it afterwards. `Baker-Engine/.claude/launch.json` holds the same entry for sessions opened in this folder.

The preview pane can be throttled to a few animation frames a second when it isn't in front, so measure frame counts with a frozen clock or relative to `requestAnimationFrame`'s own rate, not against 60.
