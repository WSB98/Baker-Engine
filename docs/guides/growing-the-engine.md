# Growing the Engine

How code gets into Baker Engine, and how it stays good once it is here. This is the working process behind the "extract, don't design" decision in [`../ARCHITECTURE.md`](../ARCHITECTURE.md).

## When something belongs in the engine

A module belongs here when **all** of these hold:
1. A working game uses it today (or the game being built next needs it now).
2. It has no knowledge of that game's content: no piece names, no rune tables, no palette constants. What varies between games is a parameter, an option, a callback or a spec.
3. Moving it in lets that game delete its own copy in the same change.

"Two games might want this someday" is not enough: that is how engines fill with abstractions that fit no one. A pattern used in one place stays in its game; the second real user is when it moves. The exceptions are leaf utilities with nothing to guess (easing curves, color conversion), which cost nothing to share.

## How to extract a module

1. **Read the inventories** ([`../research/churn-inventory.md`](../research/churn-inventory.md), [`../research/spellbox-inventory.md`](../research/spellbox-inventory.md)): they list what each candidate is coupled to and what must be injected.
2. **Pick its layer** from the table in ARCHITECTURE.md. If none fits, propose a new layer there first, with its import rules, and add it to the architecture test.
3. **Copy, then decouple.** Bring the code over unchanged, then replace each game-specific import with an option, parameter or callback. Keep the source's comments where they still hold: they carry the why.
4. **Bring its tests, or write them.** Pure code gets unit tests; browser code gets a dev page (or a section of one) and, where possible, a Node test of its bookkeeping (as `test/render.test.ts` does for `InstancedLayer`).
5. **Record it** in [`../PROVENANCE.md`](../PROVENANCE.md): the source file and commit, and every behavior change.
6. **Move the game onto it**, delete the game's copy, and run the game's gates. A behavior change that the game notices is a decision: log it in the Decisions log.
7. **Document it** in its `modules/` doc: purpose, API, invariants, why, tests, what is not there yet.

## Fixing things on the way in

Extraction is when bugs show, because the code is being read closely and run in a second context. Fix them, test the fix, and note it in PROVENANCE.md and the Decisions log, then tell the source game: M0 found a frozen clock that kept Churn's stage rendering at the display rate, and float drift in Spellbox's loop that counted 4 catch-up ticks for 5.

## Keeping it good

- **Gates on every change:** `npm run typecheck`, `npm test`, and the browser for anything visual. A change that affects a consuming game also runs that game's gates.
- **No `any`, no emojis, comments only for the why.** The engine follows the same golden rules as its games (see `CLAUDE.md`).
- **Budgets are measured, not assumed.** A new layer states what it costs (draw calls, allocations per frame) and the dev page shows it.
- **Docs are memory.** ARCHITECTURE.md's Status and Decisions log are updated in the same change as the code they describe.
