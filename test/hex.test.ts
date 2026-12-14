import { describe, expect, test } from 'vitest'
import { hexAt, hexDistance, hexFromOffset, hexIndexOf, hexNeighborIndices, hexNeighbors, hexOf, hexRing, hexSpiral, hexToOffset } from '../src/math'

// From Ensonya RTS's `test/hex.test.ts`, moved with `math/hex.ts` (2026-12-14).
describe('hex grid', () => {
  test('every neighbour is one step away, and there are six', () => {
    const h = hexOf(3, -2)
    const around = hexNeighbors(h)
    expect(around).toHaveLength(6)
    for (const n of around) expect(hexDistance(h, n)).toBe(1)
  })

  test('a ring of radius k has 6k hexes, all exactly k away', () => {
    const c = hexOf(0, 0)
    for (const k of [1, 2, 5]) {
      const r = hexRing(c, k)
      expect(r).toHaveLength(6 * k)
      for (const h of r) expect(hexDistance(c, h)).toBe(k)
      expect(new Set(r.map((h) => `${h.q},${h.r}`)).size).toBe(6 * k)
    }
  })

  test('a spiral of radius k covers 1 + 3k(k + 1) hexes', () => {
    expect(hexSpiral(hexOf(0, 0), 3)).toHaveLength(1 + 3 * 3 * 4)
  })

  test('offset and axial coordinates round-trip', () => {
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 7; col++) expect(hexToOffset(hexFromOffset(col, row))).toEqual({ col, row })
    }
  })

  test('grid indices round-trip, and out-of-bounds hexes have none', () => {
    const grid = { width: 9, height: 5 }
    for (let i = 0; i < 45; i++) expect(hexIndexOf(grid, hexAt(grid, i))).toBe(i)
    expect(hexIndexOf(grid, hexFromOffset(-1, 0))).toBe(-1)
    expect(hexIndexOf(grid, hexFromOffset(0, 5))).toBe(-1)
  })

  test('corner hexes have fewer in-bounds neighbours than interior ones', () => {
    const grid = { width: 9, height: 5 }
    expect(hexNeighborIndices(grid, 0).length).toBeLessThan(6)
    expect(hexNeighborIndices(grid, 2 * 9 + 4)).toHaveLength(6)
  })
})
