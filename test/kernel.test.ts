import { describe, expect, test } from 'vitest'
import { draft, nextInt, pickWeighted, replay, seedRng, shuffle, stateHash, type LogEntry, type Rolls, type SaveFile } from '../src/kernel'
import { tally, type TallyIntent } from './fixtures/tally'

describe('rng', () => {
  test('the same seed gives the same stream; nearby seeds diverge at once', () => {
    const take = (seed: number) => {
      let rng = seedRng(seed)
      return Array.from({ length: 8 }, () => {
        const [v, next] = nextInt(rng, 1000)
        rng = next
        return v
      })
    }
    expect(take(7)).toEqual(take(7))
    expect(take(7)[0]).not.toEqual(take(8)[0])
  })

  test('nextInt stays in range and covers it evenly', () => {
    let rng = seedRng(1)
    const counts = new Array(6).fill(0)
    for (let i = 0; i < 60_000; i++) {
      const [v, next] = nextInt(rng, 6)
      rng = next
      counts[v]++
    }
    for (const c of counts) expect(Math.abs(c - 10_000)).toBeLessThan(400)
  })

  test('nextInt refuses a range it cannot draw from, rather than looping forever', () => {
    for (const n of [0, -1, 2.5, Number.NaN, 2 ** 32 + 1]) expect(() => nextInt(seedRng(1), n)).toThrow(RangeError)
    // The top of the range still draws (Wave Dash's and Churn's replays pin the stream for the rest).
    expect(nextInt(seedRng(7), 2 ** 32)[0]).toBeLessThan(2 ** 32)
  })

  test('pickWeighted never picks a zero weight, and -1 when all are zero', () => {
    const holder: Rolls = { rng: seedRng(3) }
    for (let i = 0; i < 500; i++) expect([0, 2]).toContain(pickWeighted(holder, [1, 0, 3]))
    expect(pickWeighted(holder, [0, 0])).toBe(-1)
  })

  test('shuffle is a permutation and leaves its input alone', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8]
    const out = shuffle({ rng: seedRng(9) }, items)
    expect([...out].sort((a, b) => a - b)).toEqual(items)
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
})

describe('draft and hash', () => {
  test('a draft is a deep copy: mutating it never touches the original', () => {
    const state = { a: { b: [1, 2] } }
    const copy = draft(state)
    copy.a.b[0] = 9
    expect(state.a.b[0]).toBe(1)
  })

  test('equal states hash equal; any change changes the hash', () => {
    expect(stateHash({ x: 1, y: [2] })).toBe(stateHash({ x: 1, y: [2] }))
    expect(stateHash({ x: 1, y: [2] })).not.toBe(stateHash({ x: 1, y: [3] }))
  })
})

/** Plays a whole tally game with a seeded "policy", logging every accepted intent. */
function play(seed: number): { save: SaveFile<{ seed: number }, 0 | 1, TallyIntent>; hash: string } {
  const policy: Rolls = { rng: seedRng(seed * 31 + 1) }
  let state = tally.create({ seed })
  const log: LogEntry<0 | 1, TallyIntent>[] = []
  while (state.winner === null) {
    const intent: TallyIntent = pickWeighted(policy, [3, 1]) === 0 ? { type: 'roll' } : { type: 'pass' }
    const r = tally.apply(state, state.turn, intent)
    if (!r.ok) throw new Error(r.reason)
    log.push([state.turn, intent])
    state = r.state
  }
  return { save: { version: tally.version, init: { seed }, log }, hash: stateHash(state) }
}

describe('the game contract', () => {
  test('replay rebuilds the identical final state from the intent log', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { save, hash } = play(seed)
      expect(stateHash(replay(tally, save))).toBe(hash)
    }
  })

  test('a refusal is a value, and the input state is never mutated', () => {
    const state = tally.create({ seed: 1 })
    const before = stateHash(state)
    expect(tally.apply(state, 1, { type: 'roll' })).toEqual({ ok: false, reason: 'not-your-turn' })
    tally.apply(state, 0, { type: 'roll' })
    expect(stateHash(state)).toBe(before)
  })

  test('replay refuses a save from another rules version, and names a bad entry', () => {
    const { save } = play(2)
    expect(() => replay(tally, { ...save, version: 99 })).toThrow(/save is rules v99, rules are v1/)
    const tampered = { ...save, log: [[1, { type: 'roll' }] as const, ...save.log] }
    expect(() => replay(tally, tampered)).toThrow(/log entry 0/)
  })

  test('the view hides the rng', () => {
    const view = tally.view(tally.create({ seed: 4 }), 1)
    expect(view).not.toHaveProperty('rng')
    expect(view.viewer).toBe(1)
  })
})
