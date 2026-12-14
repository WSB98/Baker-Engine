import { describe, expect, test } from 'vitest'
import { walkGridOf, type Triangles, type WalkGround, type WalkScale } from '../src/nav'

/** A scale for a person about 1 unit tall on cells of 0.25. */
const SCALE: WalkScale = { cell: 0.25, stands: 0.35, overhead: 1.2, steep: 0.9, greed: 1.6, budget: 20_000 }
const FLAT: WalkGround = { heightAt: () => 0, dry: () => true }

/** A box's twelve triangles: `size` x, y, z, standing on y = `base` at (x, z). */
function box(sx: number, sy: number, sz: number, x: number, z: number, base = 0): number[] {
  const [x0, x1, y0, y1, z0, z1] = [x - sx / 2, x + sx / 2, base, base + sy, z - sz / 2, z + sz / 2]
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d]
  return [
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
  ]
}
const tris = (...parts: number[][]): Triangles => ({ position: Float32Array.from(parts.flat()) })

describe('walking grid', () => {
  test('a house shuts its cells; a plate on the ground and a roof overhead leave them open', () => {
    const g = walkGridOf(tris(box(1, 2, 1, -2, 0), box(1, 0.1, 1, 0, 0), box(1, 0.1, 1, 2, 0, 1.5)), FLAT, { reach: 4, floating: false, scale: SCALE })
    expect(g.isOpen(-2, 0)).toBe(false)
    expect(g.isOpen(0, 0)).toBe(true)
    expect(g.isOpen(2, 0)).toBe(true)
    expect(g.isOpen(0, 3)).toBe(true)
  })

  test('a route goes round a house in straight legs, every one clear of it', () => {
    const g = walkGridOf(tris(box(2, 2, 2, 0, 0)), FLAT, { reach: 4, floating: false, scale: SCALE })
    const route = g.path({ x: -3, z: 0.1 }, { x: 3, z: -0.1 })!
    expect(route).not.toBeNull()
    expect(route.length).toBeLessThanOrEqual(5)
    for (let k = 1; k < route.length; k++) expect(g.clear(route[k - 1]!, route[k]!)).toBe(true)
  })

  test('a line past the corner of a shut cell is not clear, though points half a cell apart along it all are', () => {
    // One post, a cell wide; the line clips its corner by a tenth of a cell.
    const g = walkGridOf(tris(box(0.2, 2, 0.2, 0.125, 0.125)), FLAT, { reach: 2, floating: false, scale: SCALE })
    const shut = g.cellAt(0.125, 0.125)
    expect(g.open[shut]).toBe(0)
    // z = x + 0.225: inside the post's cell, [0, 0.25] each way, only for x from 0 to 0.025.
    const a = { x: -0.6, z: -0.375 }
    const b = { x: 0.4, z: 0.625 }
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (SCALE.cell / 2))
    const samples = Array.from({ length: steps + 1 }, (_, k) => g.cellAt(a.x + ((b.x - a.x) * k) / steps, a.z + ((b.z - a.z) * k) / steps))
    expect(samples.every((c) => g.open[c] === 1)).toBe(true)
    expect(g.clear(a, b)).toBe(false)
  })

  test('a walled yard is open to the grid but not to anyone walking', () => {
    const walls = [box(2.2, 2, 0.2, 0, -1), box(2.2, 2, 0.2, 0, 1), box(0.2, 2, 2.2, -1, 0), box(0.2, 2, 2.2, 1, 0)]
    const g = walkGridOf(tris(...walls), FLAT, { reach: 4, floating: false, scale: SCALE })
    expect(g.open[g.cellAt(0, 0)]).toBe(1)
    expect(g.isOpen(0, 0)).toBe(false)
    expect(g.isOpen(3, 3)).toBe(true)
    expect(g.nearestOpen({ x: 0, z: 0 }, 0.5)).toBeNull()
  })

  test('a walkway joins two islands in the air, and the route crosses it end to end', () => {
    const islands = tris(box(2, 0.2, 2, -2.5, 0, -0.2), box(2, 0.2, 2, 2.5, 0, 0.4))
    const apart = walkGridOf(islands, FLAT, { reach: 4, floating: true, scale: SCALE })
    expect(apart.path({ x: -2.5, z: 0 }, { x: 2.5, z: 0 })).toBeNull()
    const bridge = { from: [-1.5, 0, 0], to: [1.5, 0.6, 0], sag: 0.2 } as const
    const joined = walkGridOf(islands, FLAT, { reach: 4, floating: true, scale: SCALE, walkways: [bridge] })
    const route = joined.path({ x: -2.5, z: 0 }, { x: 2.5, z: 0 })!
    expect(route).toContainEqual({ x: -1.5, z: 0 })
    expect(route).toContainEqual({ x: 1.5, z: 0 })
    // The deck's own curve, below its straight line at the middle.
    expect(joined.heightAt(0, 0)).toBeCloseTo(0.3 - 0.2, 5)
  })

  test('indexed triangles read the same as the same triangles unrolled', () => {
    const flat = Float32Array.from(box(1, 2, 1, 0, 0))
    const index = Array.from({ length: flat.length / 3 }, (_, k) => k)
    const a = walkGridOf({ position: flat }, FLAT, { reach: 2, floating: false, scale: SCALE })
    const b = walkGridOf({ position: flat, index }, FLAT, { reach: 2, floating: false, scale: SCALE })
    expect(b.open).toEqual(a.open)
  })
})
