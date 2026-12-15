import { describe, expect, test } from 'vitest'
import { ACTS } from '../src/art/cast'
import { SHUT_EYES_BIT } from '../src/art/face'
import { DETAILS, figurePieces, template, trianglesOf, type FigurePlan } from '../src/art/figure'

const HUMAN: FigurePlan = { ears: 'round' }

describe("a portrait's idle acts (Ensonya's ruler cameo, 2026-12-15)", () => {
  test('scratch and sneeze are appended: every act a game stored keeps its index', () => {
    expect(ACTS.slice(0, 11)).toEqual(['none', 'idle', 'hammer', 'carry', 'pray', 'read', 'hoe', 'look', 'sit', 'lean', 'talk'])
    expect(ACTS.indexOf('scratch')).toBe(11)
    expect(ACTS.indexOf('sneeze')).toBe(12)
  })

  test('shut eyes are the portrait only, shown under their own bit, which fits the shown byte', () => {
    expect(SHUT_EYES_BIT).toBeLessThan(256)
    for (const d of DETAILS) {
      const shut = figurePieces(HUMAN, d).filter((p) => p.shown === SHUT_EYES_BIT)
      // A lid for each eye.
      expect(shut.length, d).toBe(d === 'portrait' ? 2 : 0)
    }
    const t = template(figurePieces(HUMAN, 'portrait'))
    const shutVertices = t.shown.filter((s) => s === SHUT_EYES_BIT).length
    expect(shutVertices).toBeGreaterThan(0)
    // The lids cost 24 triangles of a game's portrait budget (Ensonya's 4,000, a dressed dwarf 6 under
    // it), and none is drawn while the eyes are open.
    const lids = figurePieces(HUMAN, 'portrait').filter((p) => p.shown === SHUT_EYES_BIT)
    expect(trianglesOf(template(lids))).toBeLessThanOrEqual(24)
    expect(trianglesOf(t)).toBeLessThan(3000)
  })
})
