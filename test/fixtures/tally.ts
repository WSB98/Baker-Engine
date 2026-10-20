import { draft, roll, seedRng, type Applied, type GameRules, type Rng } from '../../src/kernel'

/**
 * The smallest game that exercises the kernel contract: two players take turns rolling a die and
 * banking points; first to 20 wins. It has a seeded RNG in state, a refusal, events, and a view
 * that hides the RNG, which is everything a host, a replay, or a bot needs to be tested against.
 */
export interface TallyState {
  readonly rng: Rng
  readonly turn: 0 | 1
  readonly scores: readonly [number, number]
  readonly winner: 0 | 1 | null
}

export type TallyIntent = { readonly type: 'roll' } | { readonly type: 'pass' }
export type TallyEvent = { readonly type: 'rolled'; readonly seat: 0 | 1; readonly value: number } | { readonly type: 'won'; readonly seat: 0 | 1 }
export type TallyReason = 'not-your-turn' | 'game-over' | 'unknown-intent'
export type TallyView = Omit<TallyState, 'rng'> & { readonly viewer: 0 | 1 }

const GOAL = 20

export const tally: GameRules<{ seed: number }, TallyState, 0 | 1, TallyIntent, TallyEvent, TallyReason, 0 | 1, TallyView> = {
  version: 1,
  create: ({ seed }) => ({ rng: seedRng(seed), turn: 0, scores: [0, 0], winner: null }),
  apply(state, actor, intent): Applied<TallyState, TallyEvent, TallyReason> {
    if (state.winner !== null) return { ok: false, reason: 'game-over' }
    if (actor !== state.turn) return { ok: false, reason: 'not-your-turn' }
    const next = draft(state)
    const events: TallyEvent[] = []
    if (intent.type === 'roll') {
      const value = roll(next, 6) + 1
      next.scores[actor] += value
      events.push({ type: 'rolled', seat: actor, value })
      if (next.scores[actor] >= GOAL) {
        next.winner = actor
        events.push({ type: 'won', seat: actor })
      }
    } else if (intent.type !== 'pass') return { ok: false, reason: 'unknown-intent' }
    next.turn = actor === 0 ? 1 : 0
    return { ok: true, state: next, events }
  },
  view: ({ rng: _rng, ...visible }, viewer) => ({ ...visible, viewer }),
}
