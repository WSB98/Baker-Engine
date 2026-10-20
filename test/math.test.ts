import { describe, expect, test } from 'vitest'
import { cssTokens, easeOutBack, nearestAngle, oklchToLinear, outBack, progress, smoothstep } from '../src/math'

describe('ease', () => {
  test('curves start at 0 and end at 1', () => {
    for (const ease of [smoothstep, easeOutBack]) {
      expect(ease(0)).toBeCloseTo(0)
      expect(ease(1)).toBeCloseTo(1)
    }
  })

  test("outBack(1.2) is Churn's landing curve exactly", () => {
    const churn = (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2
    for (const k of [0, 0.25, 0.5, 0.8, 1]) expect(outBack(1.2)(k)).toBeCloseTo(churn(k), 12)
  })

  test('progress is 0 before the start, 1 after the end, eased between', () => {
    const tween = { start: 10, seconds: 2 }
    expect(progress(tween, 9)).toBe(0)
    expect(progress(tween, 11)).toBeCloseTo(0.5)
    expect(progress(tween, 13)).toBe(1)
    expect(progress({ start: 1, seconds: 0 }, 1)).toBe(1)
  })

  test('nearestAngle turns the short way round', () => {
    expect(nearestAngle(0.1, 2 * Math.PI)).toBeCloseTo(0)
    expect(nearestAngle(3, -3)).toBeCloseTo(2 * Math.PI - 3)
  })
})

describe('color', () => {
  test('OKLCH white and black map to linear white and black', () => {
    oklchToLinear([1, 0, 0]).forEach((v) => expect(v).toBeCloseTo(1, 3))
    oklchToLinear([0, 0, 0]).forEach((v) => expect(v).toBeCloseTo(0, 5))
  })

  test('out-of-gamut colors are clamped, never negative', () => {
    for (const v of oklchToLinear([0.7, 0.4, 145])) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  test('palette names become kebab-case CSS properties', () => {
    expect(cssTokens({ navy700: [0.3, 0.06, 260] })).toEqual([['--navy-700', 'oklch(0.3 0.06 260)']])
  })
})
