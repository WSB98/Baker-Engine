import { describe, expect, test } from 'vitest'
import { PLATE, renderStrike, scale, semitone } from '../src/audio'
import { seedRng, nextU32, type Rng } from '../src/kernel'

/** A seeded random source in [0, 1), so rendered strikes are repeatable in tests. */
function seeded(seed: number): () => number {
  let rng: Rng = seedRng(seed)
  return () => {
    const [v, next] = nextU32(rng)
    rng = next
    return v / 0x1_0000_0000
  }
}

describe('scale', () => {
  test('degree 0 is the root, and degrees past the steps climb octaves', () => {
    const deg = scale(220, [0, 2, 4, 7, 9])
    expect(deg(0)).toBeCloseTo(220)
    expect(deg(5)).toBeCloseTo(440)
    expect(deg(-5)).toBeCloseTo(110)
    expect(deg(3)).toBeCloseTo(semitone(220, 7))
  })
})

describe('renderStrike', () => {
  const strike = { f: 440, ratios: PLATE, life: 0.4, force: 0.8, pos: 0.3, peak: 0.5, contact: 3000 }

  test('renders a finite, normalized buffer as long as its decay', () => {
    const out = renderStrike(strike, 48_000, seeded(1))
    expect(out.length).toBeGreaterThan(48_000 * 0.4)
    let max = 0
    for (const v of out) {
      expect(Number.isFinite(v)).toBe(true)
      max = Math.max(max, Math.abs(v))
    }
    expect(max).toBeLessThanOrEqual(0.5 * 1.2)
    expect(max).toBeGreaterThan(0.1)
  })

  test('every strike is re-rolled: two hits never render identical samples', () => {
    const rand = seeded(2)
    const a = renderStrike(strike, 48_000, rand)
    const b = renderStrike(strike, 48_000, rand)
    expect(a.slice(100, 200)).not.toEqual(b.slice(100, 200))
  })
})
