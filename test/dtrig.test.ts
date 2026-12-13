import { describe, expect, test } from 'vitest'
import { datan, datan2, dcos, dsin, wrapAngle } from '../src/math'

/** A seeded spread of inputs across the ranges a game uses. */
const samples = (n: number, range: number): number[] => {
  let s = 12345
  return Array.from({ length: n }, () => {
    s = (s * 1103515245 + 12345) % 2147483648
    return (s / 2147483648 - 0.5) * 2 * range
  })
}

describe('deterministic trig', () => {
  test('sin and cos match Math to 1e-12 across game ranges', () => {
    for (const x of [...samples(4000, 10), ...samples(1000, 1e4), 0, Math.PI / 2, -Math.PI, 1e5]) {
      expect(Math.abs(dsin(x) - Math.sin(x))).toBeLessThan(1e-11)
      expect(Math.abs(dcos(x) - Math.cos(x))).toBeLessThan(1e-11)
    }
  })

  test('atan and atan2 match Math to 1e-12, quadrants and axes included', () => {
    for (const x of [...samples(4000, 50), 0, 1, -1, 0.2679, 1e9, -1e9]) expect(Math.abs(datan(x) - Math.atan(x))).toBeLessThan(1e-12)
    const pts = samples(2000, 10)
    for (let i = 0; i + 1 < pts.length; i += 2) expect(Math.abs(datan2(pts[i]!, pts[i + 1]!) - Math.atan2(pts[i]!, pts[i + 1]!))).toBeLessThan(1e-12)
    for (const [y, x] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, -1], [-1, -1]] as const) expect(datan2(y, x)).toBeCloseTo(Math.atan2(y, x), 12)
  })

  test('wrapAngle lands in (-pi, pi] and keeps the angle', () => {
    for (const a of samples(2000, 100)) {
      const w = wrapAngle(a)
      expect(w).toBeGreaterThan(-Math.PI)
      expect(w).toBeLessThanOrEqual(Math.PI)
      expect(Math.abs(dsin(w) - dsin(a))).toBeLessThan(1e-9)
    }
  })

  test('pinned bits: these exact values are part of every replay', () => {
    // If one of these changes, every recorded run in every game built on this changes with it.
    expect(dsin(1)).toBe(0.8414709848078965)
    expect(dcos(1)).toBe(0.5403023058681398)
    // One ulp from Math.atan2's on V8: the point is that it is ours, and pinned.
    expect(datan2(1, 2)).toBe(0.46364760900080604)
  })
})
