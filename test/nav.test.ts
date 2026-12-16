import { describe, expect, test } from 'vitest'
import { ellipseLoop, Facings, findPath, flight, headingTo, Heap, hopChain, hopPose, nearestNode, Route, type PathGraph } from '../src/nav'
import { seedRng, roll } from '../src/kernel'

describe('Heap', () => {
  test('pops ids in key order, ties and duplicates included, and is reusable after clear', () => {
    const heap = new Heap()
    const rolls = { rng: seedRng(11) }
    const keys = Array.from({ length: 500 }, () => roll(rolls, 50))
    keys.forEach((k, id) => heap.push(id, k))
    const popped: number[] = []
    while (heap.size) popped.push(keys[heap.pop()]!)
    expect(popped).toEqual([...keys].sort((a, b) => a - b))
    heap.push(3, 1)
    heap.clear()
    expect(heap.size).toBe(0)
    heap.push(7, 2)
    heap.push(8, 1)
    expect(heap.pop()).toBe(8)
  })
})

// A square with one diagonal shortcut, and a node cut off from the rest.
const GRAPH: PathGraph = {
  nodes: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }, { x: 50, z: 50 }],
  edges: [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2]],
}

describe('findPath', () => {
  test('takes the shortest way, ends included', () => {
    expect(findPath(GRAPH, 0, 2)).toEqual([0, 2])
    expect(findPath(GRAPH, 1, 3)).toEqual([1, 0, 3])
    expect(findPath(GRAPH, 3, 3)).toEqual([3])
  })

  test('is null when the goal is unreachable', () => {
    expect(findPath(GRAPH, 0, 4)).toBeNull()
  })

  test('nearestNode finds the closest node', () => {
    expect(nearestNode(GRAPH, { x: 9, z: 1 })).toBe(1)
  })
})

describe('Route', () => {
  test('samples by distance, clamping open routes and wrapping loops', () => {
    const open = new Route([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 5 }])
    expect(open.length).toBe(15)
    expect(open.at(12)).toMatchObject({ x: 10, z: 2 })
    expect(open.at(99)).toMatchObject({ x: 10, z: 5 })
    expect(open.at(5).heading).toBeCloseTo(Math.PI / 2)
    const loop = new Route([{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }, { x: 0, z: 4 }], true)
    expect(loop.length).toBe(16)
    expect(loop.at(17)).toMatchObject({ x: 1, z: 0 })
    expect(loop.at(-1)).toMatchObject({ x: 0, z: 1 })
  })

  test('an ellipse loop is about its perimeter long', () => {
    expect(ellipseLoop(0, 0, 10, 10, 64).length).toBeCloseTo(2 * Math.PI * 10, 0)
  })

  // A right angle, a slant, a short leg and a turn straight back, open and as a loop.
  const zigzag = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 6 }, { x: 13, z: 9 }, { x: 13, z: 9.8 }, { x: 13, z: 4 }]
  const off = new Route(zigzag, false, 2)
  const on = new Route(zigzag, false, 2, true)
  const loop = new Route(zigzag, true, 2, true)
  const sharp = (d: number) => {
    // The polyline by hand: where an unrounded route must be.
    let left = d
    for (let i = 1; i < zigzag.length; i++) {
      const a = zigzag[i - 1]!
      const b = zigzag[i]!
      const leg = Math.hypot(b.x - a.x, b.z - a.z)
      if (left <= leg) return { x: a.x + ((b.x - a.x) * left) / leg, z: a.z + ((b.z - a.z) * left) / leg }
      left -= leg
    }
    return zigzag[zigzag.length - 1]!
  }

  /** Two headings apart, the short way round (a heading may come a whole turn on from its leg's). */
  const apart = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b))

  test('unrounded, the default, keeps to the sharp polyline', () => {
    for (let d = 0; d <= off.length; d += 0.05) {
      const p = off.at(d)
      expect(p.x).toBeCloseTo(sharp(d).x, 9)
      expect(p.z).toBeCloseTo(sharp(d).z, 9)
      expect(new Route(zigzag, false, 2, false).at(d)).toEqual(p)
    }
  })

  test('rounded, it keeps to the legs away from corners and cuts a right angle by 0.35 of its span', () => {
    expect(on.length).toBe(off.length)
    expect(on.at(5)).toEqual(off.at(5))
    expect(on.at(0)).toEqual(off.at(0))
    expect(on.at(on.length)).toEqual(off.at(on.length))
    // The right angle at (10, 0), 10 along: its middle is inside the point by 2·√2/4.
    const mid = on.at(10)
    expect(Math.hypot(mid.x - 10, mid.z)).toBeCloseTo((2 * Math.SQRT2) / 4, 9)
    expect(mid.heading).toBeCloseTo(Math.PI / 4, 9)
  })

  test('a check rounds only the corners it allows, given the curve the corner would take', () => {
    const asked: string[] = []
    const some = new Route(zigzag, false, 2, (from, at, to) => {
      const near = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(2)
      asked.push(`${near(from.x)},${near(from.z)} ${at.x},${at.z} ${near(to.x)},${near(to.z)}`)
      return at.x === 10 && at.z === 0
    })
    expect(asked).toHaveLength(zigzag.length - 2)
    expect(asked[0]).toBe('8.00,0.00 10,0 10.00,2.00')
    expect(some.at(10)).toEqual(on.at(10))
    // The slant at (10, 6), 16 along, is left sharp.
    expect(some.at(16)).toEqual(off.at(16))
  })

  test('rounded, place and heading run on unbroken and the heading is the way it moves', () => {
    // The turn straight back (0.4 either side of 21.04 along) eases its heading on the spot, as do
    // the loop's corners past 120 degrees.
    const back = 10 + 6 + Math.hypot(3, 3) + 0.8
    for (const route of [on, loop]) {
      const step = 0.002
      let last = route.at(0)
      for (let d = step; d <= route.length; d += step) {
        const p = route.at(d)
        expect(Number.isFinite(p.heading)).toBe(true)
        const moved = Math.hypot(p.x - last.x, p.z - last.z)
        expect(moved).toBeLessThanOrEqual(step * 1.0001)
        expect(Math.abs(apart(p.heading, last.heading))).toBeLessThan(0.05)
        // Facing where it goes.
        if (route === on && Math.abs(d - back) > 0.4 + step) expect(Math.abs(apart(Math.atan2(p.x - last.x, p.z - last.z), p.heading))).toBeLessThan(0.01)
        last = p
      }
    }
  })
})

describe('hopPose', () => {
  test('starts and ends at rest, so hops chain seamlessly', () => {
    for (const p of [hopPose(0), hopPose(0.9999)]) {
      expect(p.lift).toBeCloseTo(0, 3)
      expect(p.squash).toBeCloseTo(1, 2)
      expect(p.ears).toBeCloseTo(0, 2)
    }
    expect(hopPose(1.25)).toEqual(hopPose(0.25))
  })

  test('anticipates, flies, lands', () => {
    expect(hopPose(0.16).squash).toBeLessThan(0.9)
    expect(hopPose(0.48).lift).toBeCloseTo(1, 2)
    expect(hopPose(0.8).squash).toBeLessThan(0.9)
    expect(hopPose(0.9).advance).toBe(1)
  })
})

describe('hopChain', () => {
  test('runs hops back to back, cutting each settle into the next crouch, and settles at the end', () => {
    const seconds = 0.5
    expect(hopChain(0, 3, seconds).hops).toBe(0)
    const one = 0.86 * seconds
    // The first hop's cut-out lands it a whole hop along, and the next is already crouching.
    expect(hopChain(one - 1e-6, 3, seconds).hops).toBeCloseTo(1, 2)
    // The next hop's crouch fades in over the landing, so it creeps on from there.
    expect(hopChain(one + 0.02, 3, seconds).hops).toBeGreaterThan(1)
    const total = one + 0.74 * seconds + 0.88 * seconds
    expect(hopChain(total - 1e-3, 3, seconds).done).toBe(false)
    const end = hopChain(total + 1e-3, 3, seconds)
    expect(end.done).toBe(true)
    expect(end.hops).toBeCloseTo(3, 2)
    // Distance never runs backwards.
    let last = 0
    for (let t = 0; t < total; t += 0.01) {
      const h = hopChain(t, 3, seconds).hops
      expect(h).toBeGreaterThanOrEqual(last - 1e-9)
      last = h
    }
  })
})

describe('flight', () => {
  test('leaves from a, arrives at b, peaks in between', () => {
    const a = { x: 0, y: 1, z: 0 }
    const b = { x: 10, y: 1, z: 0 }
    expect(flight(a, b, 2, 1, 0)).toEqual({ x: 0, y: 1, z: 0 })
    expect(flight(a, b, 2, 1, 1)).toMatchObject({ x: 10, y: 1 })
    const mid = flight(a, b, 2, 1, 0.5)
    expect(mid.y).toBe(3)
    expect(mid.z).toBeCloseTo(1)
  })
})

describe('Facings', () => {
  const rate = Math.PI * 4
  const make = () => new Facings({ rate, hold: 1 })

  test('headingTo turns a body authored facing +z to look at a point', () => {
    expect(headingTo({ x: 0, z: 0 }, { x: 0, z: 5 })).toBeCloseTo(0)
    expect(headingTo({ x: 0, z: 0 }, { x: 0, z: -5 })).toBeCloseTo(Math.PI)
    expect(headingTo({ x: 0, z: 0 }, { x: 3, z: 0 })).toBeCloseTo(Math.PI / 2)
  })

  test('a body never told to look anywhere stays at rest, and nothing is busy', () => {
    const f = make()
    expect(f.heading(1, Math.PI, 5)).toBe(Math.PI)
    expect(f.busy(5)).toBe(false)
  })

  test('it turns the short way at its rate, holds, then turns back to rest', () => {
    const f = make()
    // At rest facing pi; told to look at -pi/2 + 2pi turns a quarter turn, not three.
    f.look(1, Math.PI, (3 * Math.PI) / 2 + 2 * Math.PI, 10)
    const quarter = Math.PI / 2 / rate
    expect(f.heading(1, Math.PI, 10)).toBeCloseTo(Math.PI)
    expect(f.heading(1, Math.PI, 10 + quarter / 2)).toBeCloseTo(Math.PI * 1.25)
    expect(f.heading(1, Math.PI, 10 + quarter)).toBeCloseTo(Math.PI * 1.5)
    expect(f.aim(1, 10.5)).toBeCloseTo(Math.PI * 1.5)
    expect(f.heading(1, Math.PI, 10 + quarter + 0.9)).toBeCloseTo(Math.PI * 1.5)
    expect(f.busy(10 + quarter + 0.9)).toBe(true)
    // The hold over, it turns home, and is idle again.
    expect(f.aim(1, 10 + quarter + 1.01)).toBeNull()
    expect(f.heading(1, Math.PI, 10 + 2 * quarter + 1.01)).toBeCloseTo(Math.PI)
    expect(f.busy(20)).toBe(false)
  })

  test('a new look mid-turn carries on from wherever the body has got to', () => {
    const f = make()
    f.look(1, 0, Math.PI / 2, 0)
    const mid = f.heading(1, 0, Math.PI / 4 / rate)
    f.look(1, 0, -Math.PI / 2, Math.PI / 4 / rate)
    expect(f.heading(1, 0, Math.PI / 4 / rate)).toBeCloseTo(mid)
    expect(f.heading(1, 0, 0.5)).toBeCloseTo(-Math.PI / 2)
  })

  test('a new look mid-turn keeps the speed it was turning at, so the turn bends instead of stopping dead', () => {
    const f = make()
    f.look(1, 0, 3, 0)
    const at = 1.5 / rate
    const h = 1e-4
    const before = (f.heading(1, 0, at) - f.heading(1, 0, at - h)) / h
    f.look(1, 0, Math.PI / 2 + 0.3, at)
    const after = (f.heading(1, 0, at + h) - f.heading(1, 0, at)) / h
    expect(before).toBeGreaterThan(rate)
    expect(after).toBeCloseTo(before, 0)
    // And it still gets there, and holds.
    expect(f.heading(1, 0, at + 0.5)).toBeCloseTo(Math.PI / 2 + 0.3)
  })
})
