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

  test('a walkway with a width lays its deck across, at the height square across from its line, and is still crossed end to end', () => {
    const islands = tris(box(2, 0.2, 2, -2.5, 0, -0.2), box(2, 0.2, 2, 2.5, 0, 0.4))
    const line = walkGridOf(islands, FLAT, { reach: 4, floating: true, scale: SCALE, walkways: [{ from: [-1.5, 0, 0], to: [1.5, 0.6, 0], sag: 0.2 }] })
    const wide = walkGridOf(islands, FLAT, { reach: 4, floating: true, scale: SCALE, walkways: [{ from: [-1.5, 0, 0], to: [1.5, 0.6, 0], sag: 0.2, width: 1 }] })
    // The line's own cells only, without it: off to the side is air.
    expect(line.isOpen(0.1, 0.4)).toBe(false)
    // With it: every cell whose middle is within 0.5 of the line, none past.
    expect(wide.isOpen(0.1, 0.4)).toBe(true)
    expect(wide.isOpen(0.1, -0.4)).toBe(true)
    expect(wide.isOpen(0.1, 0.65)).toBe(false)
    expect(wide.onWalkway(0.1, 0.4)).toBe(true)
    expect(wide.heightAt(0.1, 0.4)).toBeCloseTo(wide.heightAt(0.1, 0), 5)
    // A line along the deck's side is clear; a route still goes on and off at the ends.
    expect(wide.clear({ x: -1.2, z: 0.37 }, { x: 1.2, z: 0.37 })).toBe(true)
    const route = wide.path({ x: -2.5, z: 0.3 }, { x: 2.5, z: 0.3 })!
    expect(route).toContainEqual({ x: -1.5, z: 0 })
    expect(route).toContainEqual({ x: 1.5, z: 0 })
  })

  test('a walkway at a slant lays every cell its line passes through', () => {
    // Over air between two islands, so the walkway's own cells are all there is: a walker on its line
    // is never in a shut cell. Before 2026-12-17 a cell the line clipped at a corner was left shut.
    const islands = tris(box(2, 0.2, 2, -2.5, 0, -0.2), box(2, 0.2, 2, 2.5, 0, -0.2))
    // Slants that pass a cell's corner by a few thousandths, up and down, each found leaving a cell shut.
    for (const [z0, z1] of [
      [0.3541, -0.2574],
      [-0.7918, 0.9853],
      [1.0623, -0.7721],
      [1.3328, -0.5589],
      [-0.2508, 1.4117],
    ] as const) {
      const deck = { from: [-1.5, 0, z0], to: [1.5, 0, z1], sag: 0 } as const
      const g = walkGridOf(islands, FLAT, { reach: 4, floating: true, scale: SCALE, walkways: [deck] })
      for (let t = 0; t <= 1; t += 0.0005) {
        const x = -1.5 + 3 * t
        const z = z0 + (z1 - z0) * t
        expect(g.open[g.cellAt(x, z)], `from z ${z0} to ${z1}, at (${x.toFixed(3)}, ${z.toFixed(3)})`).toBe(1)
      }
    }
  })

  test("a route that only passes over a walkway's end stays on the ground, not down the walkway and back", () => {
    // A walkway on the ground from (0, 0) away to (0, -2); a route along z = 0.1 passes over its first
    // cell. Before 2026-12-17 it went on at (0, 0), off at (0, -2), and back up to its line.
    const stair = { from: [0, 0, 0], to: [0, 0, -2], sag: 0 } as const
    const g = walkGridOf(tris(), FLAT, { reach: 4, floating: false, scale: SCALE, walkways: [stair] })
    expect(g.onWalkway(0.1, 0.1)).toBe(true)
    const route = g.path({ x: -2, z: 0.1 }, { x: 2, z: 0.1 })!
    expect(Math.min(...route.map((p) => p.z))).toBeGreaterThan(-0.3)
    // And a route that does go along it, on at one end and off at the other, still takes it end to end.
    const down = g.path({ x: 0.1, z: 0.6 }, { x: 0.1, z: -2.6 })!
    expect(down).toContainEqual({ x: 0, z: 0 })
    expect(down).toContainEqual({ x: 0, z: -2 })
  })

  test('a route goes onto a walkway at the end it reaches first, though the other end is nearer where it began', () => {
    // A walkway on the ground from x = 0 to 2, a wall north of it as far as x = 1.5: from (0, 1.5) the
    // way to (-1, 0) goes round the wall's end and comes onto the walkway at x = 2, though the route
    // began nearer x = 0. Before 2026-12-17 it went to x = 0 first, through the wall, and back.
    const deck = { from: [0, 0, 0], to: [2, 0, 0], sag: 0 } as const
    const g = walkGridOf(tris(box(6, 2, 0.2, -1.5, 0.75)), FLAT, { reach: 4, floating: false, scale: SCALE, walkways: [deck] })
    const route = g.path({ x: 0, z: 1.5 }, { x: -1, z: 0 })!
    const onto = route.findIndex((p) => p.x === 2 && p.z === 0)
    const off = route.findIndex((p) => p.x === 0 && p.z === 0)
    expect(onto).toBeGreaterThan(0)
    expect(off).toBeGreaterThan(onto)
    for (let k = 1; k <= onto; k++) expect(g.clear(route[k - 1]!, route[k]!)).toBe(true)
  })

  test('with a climbing cost, a route goes round a walkable ridge by the level way and stays off its slope', () => {
    // A ridge across the straight line, a grade of 0.8 either side (walkable: steep is 0.9), 3 long;
    // the level ground round its ends is the way round.
    const ridge: WalkGround = { heightAt: (x, z) => (Math.abs(z) < 1.5 ? Math.max(0, 0.6 - 0.8 * Math.abs(x)) : 0), dry: () => true }
    const from = { x: -3, z: 0 }
    const to = { x: 3, z: 0 }
    const over = walkGridOf(tris(), ridge, { reach: 4, floating: false, scale: SCALE }).path(from, to)!
    expect(Math.max(...over.map((p) => Math.abs(p.z)))).toBeLessThan(1.5)
    const priced = walkGridOf(tris(), ridge, { reach: 4, floating: false, scale: { ...SCALE, climb: 20, gentle: 0.3 } })
    const round = priced.path(from, to)!
    expect(Math.max(...round.map((p) => Math.abs(p.z)))).toBeGreaterThan(1.5)
    // Walked every 0.05, it never climbs more than a cell's worth of the ridge's foot: the pulled legs
    // keep to ground no steeper than `gentle` rather than cutting back across the slope.
    let highest = 0
    for (let k = 1; k < round.length; k++) {
      const [p, q] = [round[k - 1]!, round[k]!]
      const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.05)
      for (let i = 0; i <= n; i++) highest = Math.max(highest, ridge.heightAt(p.x + ((q.x - p.x) * i) / n, p.z + ((q.z - p.z) * i) / n))
    }
    expect(highest).toBeLessThanOrEqual(0.8 * SCALE.cell)
  })

  test('with a climbing cost, a stair over the ridge is walked at its length alone, so the route takes it', () => {
    // The ridge above, and a stair up each side of it along the straight line: as steep as the ground
    // it lies on, but built to be climbed.
    const ridge: WalkGround = { heightAt: (x, z) => (Math.abs(z) < 1.5 ? Math.max(0, 0.6 - 0.8 * Math.abs(x)) : 0), dry: () => true }
    const stairs = [
      { from: [-0.75, 0, 0], to: [0, 0.6, 0], sag: 0 },
      { from: [0.75, 0, 0], to: [0, 0.6, 0], sag: 0 },
    ] as const
    const g = walkGridOf(tris(), ridge, { reach: 4, floating: false, scale: { ...SCALE, climb: 20, gentle: 0.3 }, walkways: stairs })
    const route = g.path({ x: -3, z: 0 }, { x: 3, z: 0 })!
    expect(Math.max(...route.map((p) => Math.abs(p.z)))).toBeLessThan(0.5)
    expect(route).toContainEqual({ x: -0.75, z: 0 })
  })

  test('indexed triangles read the same as the same triangles unrolled', () => {
    const flat = Float32Array.from(box(1, 2, 1, 0, 0))
    const index = Array.from({ length: flat.length / 3 }, (_, k) => k)
    const a = walkGridOf({ position: flat }, FLAT, { reach: 2, floating: false, scale: SCALE })
    const b = walkGridOf({ position: flat, index }, FLAT, { reach: 2, floating: false, scale: SCALE })
    expect(b.open).toEqual(a.open)
  })
})
