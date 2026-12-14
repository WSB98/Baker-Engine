# kernel: the rules contract

`baker-engine/kernel` · pure · `src/kernel/` · tests: `test/kernel.test.ts`

The kernel is the part of the engine a game's rules are written against. It holds no game; it holds the shape every Baker game's rules take, and the few tools that shape needs: a seeded RNG that lives in state, a deep-copy draft for the reducer, a state hash, and replay.

It is pure: it imports nothing, reads no clock and no ambient randomness, and compiles with no DOM. The same rules therefore run in a Web Worker (single player), a Cloudflare Durable Object (online rooms), Node (headless sims) and Vitest, and give the same answer in each.

## Why a reducer

Churn proved the model. All game change is one function:

```ts
apply(state, actor, intent) -> { ok: true, state, events } | { ok: false, reason }
```

- **Clients send intents, never state.** A client can only ask; the host decides through the rules. Cheating means forging an intent, and the rules refuse it.
- **Events drive presentation.** The renderer animates the events and settles on the new view; it never works out for itself whether something was a capture.
- **Determinism is free.** With the RNG inside the state and time arriving only as intents, `(initial state, intent log)` fully determines every later state. Saves, replays, bug repros, server-side anti-cheat and determinism tests are all "replay the log".

## API

### `GameRules<Init, State, Actor, Intent, Event, Reason, Viewer, View>`

What a game implements. All eight type parameters are the game's own types.

| Member | Meaning |
|---|---|
| `version: number` | Bump when a rules change would replay an old log differently. Saves record it. |
| `create(init): State` | The starting state. `init` carries the seed; nothing else is random. |
| `apply(state, actor, intent): Applied` | The reducer. Never throws on bad input, never mutates `state`. |
| `view(state, viewer): View` | What one viewer may see. Never includes the RNG state or anything hidden from them. |

### `Applied<State, Event, Reason>`

`{ ok: true; state; events }` or `{ ok: false; reason }`. A refusal is an ordinary value with a typed reason, so a host can tell the player why without a try/catch.

### `SaveFile<Init, Actor, Intent>` and `replay(rules, save)`

`{ version, init, log }`, where `log` is the list of accepted `[actor, intent]` pairs. `replay` rebuilds the final state. It throws if the save's version differs from the rules' (an old save would silently diverge otherwise), or if any entry is refused, naming the entry, since a log only ever holds accepted intents, so a refusal means corruption or a rules change.

### RNG: `seedRng`, `nextU32`, `nextInt`, `roll`, `pickWeighted`, `shuffle`

sfc32: four uint32s of state, fast, statistically strong (passes PractRand), and small enough to live in the game state as a tuple.
- `seedRng(seed)` discards early outputs so nearby seeds diverge at once.
- `nextInt(rng, n)` is uniform in `[0, n)` without modulo bias, and returns the advanced RNG; the pure, value-style call. `n` is a whole number from 1 to 2^32; anything else throws a `RangeError` (0 looped forever until 2026-12-14). The stream for every good `n` is unchanged.
- `roll(holder, n)`, `pickWeighted(holder, weights)` and `shuffle(holder, items)` advance a holder's `rng` field in place, for use on a draft (or a bot's private stream).
- Gives one engine-wide generator; Spellbox had seven copies of two different ones.

### `draft(state)` and `Draft<T>`

A private, mutable deep copy for one reducer call. Mutate the draft, return it; on refusal just drop it, so a half-applied intent can never leak. `Draft<T>` strips `readonly` recursively, so the game's state types can stay `readonly` everywhere else.

It is a JSON round trip: correct by the plain-data contract, and cheap at turn-based sizes. **Measure before using it at 60 Hz on a large world** (an overworld); a structural-sharing approach may be needed there, and that decision belongs to M2.

### `stateHash(state)`

FNV-1a over `JSON.stringify(state)`, as 8 hex digits. Equal states hash equal across runtimes provided records are built in a deterministic key order (fill maps in sorted-id order). Used to compare a live game against its replay at every step.

## Writing a game against it

The test fixture `test/fixtures/tally.ts` is a complete example in 43 lines: two players roll a die and bank points, first to 20 wins. Its pattern:

```ts
export const tally: GameRules<{ seed: number }, TallyState, 0 | 1, TallyIntent, TallyEvent, TallyReason, 0 | 1, TallyView> = {
  version: 1,
  create: ({ seed }) => ({ rng: seedRng(seed), turn: 0, scores: [0, 0], winner: null }),
  apply(state, actor, intent) {
    if (state.winner !== null) return { ok: false, reason: 'game-over' }   // refuse first, on the original
    if (actor !== state.turn) return { ok: false, reason: 'not-your-turn' }
    const next = draft(state)                                              // then mutate a private copy
    const value = roll(next, 6) + 1                                        // randomness from the state's rng
    ...
    return { ok: true, state: next, events }
  },
  view: ({ rng: _rng, ...visible }, viewer) => ({ ...visible, viewer }),   // never show the rng
}
```

Rules of thumb, from Churn:
- Validate, then route, then draft. Refuse before copying.
- Intents and events are discriminated unions, switched exhaustively with a `never` check.
- Every tunable number lives in one rules table, not inline.
- The host's clock reaches the rules only as system intents (`tick`, `advance`), so the rules never read time.

## Tests

`test/kernel.test.ts`: the RNG is repeatable and diverges by seed, `nextInt` is even over 60,000 draws, `pickWeighted` never picks a zero weight, `shuffle` is a permutation; drafts are deep; hashes are stable; 50 seeded tally games replay to the identical hash; neither a refusal nor an acceptance mutates its input; replay refuses a wrong version and names a bad entry; the view hides the RNG.

## Not here yet

The host that runs `GameRules` (Churn's `Authority`: seats, bots on a clock, deadlines, per-seat views, the intent log) and the online room. They are M1, extracted with Churn as their first consumer. See ROADMAP.md.
