# Project Brief for Claude Code

## Hard Constraints

- **Git writes are the user's, entirely.** Read-only git commands are fine (`status`, `diff`, `log`, `show`, `blame`, `branch --list`). Never run anything that changes repository state (`init`, `add`, `commit`, `stash`, `checkout`, `switch`, `reset`, `restore`, `merge`, `rebase`, `push`, `pull`, `fetch`, `tag`, nothing), and never create or edit git files (`.gitignore`, `.gitattributes`, hooks) unless the user explicitly asks for that specific change. When a change warrants an ignore rule or a commit, say what it should contain and let the user do it.
- **Never touch `.env` or any file in `.claudeignore`.** Do not read, write, edit, or display it, not even partially. The same applies to any credential, token, key, or other sensitive file: name what is needed, the user handles it.
- **Do the work; don't change real environments.** Local development is fine (editing source, `npm install`, `npm run dev/test/build`). Anything that changes something outside this working copy (publishing a package, deploying, sending data to an external service) needs the user's explicit permission for that specific action, every time.
- **Games depend on this engine.** A change to an exported API, a layer rule, or a behavior a game relies on is checked against every consuming game's gates (Churn from M1 on), and shapes that games build on (`GameRules`, `Applied`, `SaveFile`, the Stage and layer contracts) change only after asking.
- **Never ship a non-commercial or unverified-license asset or dependency.** Every third-party file carries its source and exact license text. Never add a GPL/AGPL dependency to anything that ships to the client.

---

## Project Context & Docs Index

Baker Engine is a web game engine extracted from the owner's games (Churn, 3D; Spellbox, 2D). Start every session with **`docs/ARCHITECTURE.md`**, then the doc for the area you're touching; **`docs/README.md`** indexes them all.

- **`docs/ARCHITECTURE.md`**: locked decisions, the layer table and import rules, contracts, budgets, gates, status, decisions log. Update it when a milestone lands or a decision changes.
- **`docs/ROADMAP.md`**: milestones (M1 Churn on the engine, M2 the pixel preset, M3 Spellbox keeps its own engine and borrows the renderer-free layers) and open questions.
- **`docs/modules/<layer>.md`**: the reference for each layer. Read before changing that layer; update in the same change.
- **`docs/PROVENANCE.md`**: where every file came from. Add a row for anything extracted.
- **`docs/guides/growing-the-engine.md`**: the process for bringing code into the engine.
- **`docs/research/`**: dated snapshots, including the inventories of what is left in Churn and Spellbox.

The sibling repos are `C:\Users\wsb98\.vscode\churn` and `C:\Users\wsb98\.vscode\spellbox`. Read them freely; their own `CLAUDE.md` rules apply to any change there.

---

## Golden Rules of Engineering

- **Sophistication through simplicity.** Elegant, not clever. Simple, readable, and semantic beats terse and cryptic.
- **Security is non-negotiable.** Validate at system boundaries, trust internal contracts, treat credentials and user data with care.
- **Comment the why, not the what.** A hidden constraint, a non-obvious invariant, a deliberate tradeoff. If the code reads clearly, the comment is redundant.
- **Think modularly and long-term.** Components that compose, are reused, and can be replaced.
- **Don't reinvent the wheel, but know when to build.** Proven packages when they fit; build when ownership, simplicity, or performance demands it.
- **Reuse what we build.** That is this repository's whole purpose.
- **Ship analyzed code, not assumed code.** Read it critically before calling it done. Call out what's brittle.
- **No bloat, no debt.** Remove what's unused. Complexity should shrink over time.
- **Earn every abstraction.** In an engine this is the rule that matters most: an abstraction enters only with a real user (see "extract, don't design" in ARCHITECTURE.md).
- **Short and direct, not short and hacky.** A well-named data table over a branching ladder, a typed discriminated union over stringly-typed flags.

## Golden Rules of Behavior

- **Surface ambiguity before touching code.** Present interpretations; state assumptions; ask when it's genuinely unclear.
- **Touch only what was asked.** Mention nearby issues; don't fix them uninvited.
- **Define done before starting.** Turn vague tasks into verifiable goals, with checkpoints.
- **Prefer reversible actions.** Confirm before anything hard to undo.
- **Verify in the real thing, not just the test.** Anything visual or audible is checked on a dev page in a real browser before it is called done, and if that wasn't possible, say so.

---

## Stack

TypeScript (strict), Three.js `WebGLRenderer` (peer), Lit 3 (peer), Web Audio, Vite, Vitest. One package, `baker-engine`, with subpath exports per layer; games consume the TypeScript source. Runtime dependencies beyond the peers need a recorded reason in ARCHITECTURE.md.

## Core Principles

- **Pure layers are pure.** `kernel`, `math` and `pixel` import nothing outside themselves (`pixel` may use `math`), and never read `Math.random`, `Date`, `performance`, or timers. `tsconfig.pure.json` and the architecture test enforce it.
- **Imports flow down the layer table** in ARCHITECTURE.md. A new layer is decided there first, then added to `test/architecture.test.ts`.
- **One clock.** Everything that animates reads a `FrameClock` (via the Stage and `uTime`); nothing animates off `performance.now()` directly. Sound is the exception: it schedules on the audio context's clock.
- **Render on demand.** Anything that changes the scene wakes the stage; an idle stage renders zero frames.
- **Nothing game-specific.** What varies between games is an option, a parameter, a callback, or a spec.

## Coding Conventions

- **No `any`.** Discriminated unions, switched exhaustively with a `never` check.
- **Comment only the why.**
- **No emojis** in code, logs, UI, or responses.
- **Match the surrounding code**: two-space indent, no semicolons, single quotes, `readonly` on data shapes.

## Dev Entry Points

- `npm run typecheck`: three projects (browser, pure layers with no DOM, Node-side tests and tools).
- `npm test`: Vitest, including the architecture test.
- `npm run dev`: Vite on port 5180 (Churn's 5173 stays free). `index.html` lists the dev pages.
- `dev/stage.html`: the render layer. Presets `?view=top&zoom=1.5&freeze=2&still&seed=7&capture`. `window.baker` exposes `stage`, `tiles`, `orbs`, `bursts`, `mixer`.
- `node tools/shot.ts <page> [out.png] [query] [--wait ms] [--size WxH] [--do step]...`: headless Chrome screenshots and scripted checks while the dev server runs (see `docs/modules/tools.md`). `PORT` overrides 5180.
