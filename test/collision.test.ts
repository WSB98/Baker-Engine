import { describe, expect, test } from 'vitest'
import {
  boxBrush,
  brushContains,
  brushFaces,
  CollisionWorld,
  emptyContacts,
  fits,
  groundTrace,
  prismBrush,
  slideMove,
  stepSlideMove,
  TRACE_EPSILON,
  type Body,
} from '../src/physics'

const hull = { x: 0.4, y: 0.9, z: 0.4 }
const floor = boxBrush({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 }, 1)
const wall = boxBrush({ x: 5, y: 0, z: -50 }, { x: 6, y: 10, z: 50 }, 2)
const body = (b: Partial<Body>): Body => ({ x: 0, y: 0.9, z: 0, vx: 0, vy: 0, vz: 0, ...b })

describe('brushes', () => {
  test('a box has six faces and no bevels; a ramp gains its missing axial bevels', () => {
    expect(floor.planes.length).toBe(6)
    expect(floor.faces).toBe(6)
    // A wedge rising along +z: bottom, slope, back. Extruded along x it has 5 faces; its bounds add a +y and a -z bevel.
    const ramp = prismBrush('x', [[0, 0], [4, 0], [4, 2]], -1, 1)
    expect(ramp.faces).toBe(5)
    expect(ramp.planes.length).toBeGreaterThan(5)
    expect(ramp.min).toEqual({ x: -1, y: 0, z: 0 })
    expect(ramp.max).toEqual({ x: 1, y: 2, z: 4 })
  })

  test('profile winding does not matter', () => {
    const a = prismBrush('z', [[0, 0], [2, 0], [0, 2]], 0, 1)
    const b = prismBrush('z', [[0, 2], [2, 0], [0, 0]], 0, 1)
    expect(brushContains(a, { x: 0.5, y: 0.5, z: 0.5 })).toBe(true)
    expect(brushContains(b, { x: 0.5, y: 0.5, z: 0.5 })).toBe(true)
    expect(brushContains(a, { x: 1.5, y: 1.5, z: 0.5 })).toBe(false)
  })

  test('faces come out as closed convex polygons, wound outward', () => {
    for (const f of brushFaces(prismBrush('x', [[0, 0], [4, 0], [4, 2]], -1, 1))) {
      expect(f.points.length).toBeGreaterThanOrEqual(3)
      // Newell normal of the polygon agrees with the plane's.
      let nx = 0, ny = 0, nz = 0
      f.points.forEach((p, i) => {
        const q = f.points[(i + 1) % f.points.length]!
        nx += (p.y - q.y) * (p.z + q.z); ny += (p.z - q.z) * (p.x + q.x); nz += (p.x - q.x) * (p.y + q.y)
      })
      expect(nx * f.plane.nx + ny * f.plane.ny + nz * f.plane.nz).toBeGreaterThan(0)
    }
  })
})

describe('traces', () => {
  const world = new CollisionWorld([floor, wall])

  test('a box falling onto the floor stops a millimeter above it, normal up', () => {
    const t = world.trace({ x: 0, y: 3, z: 0 }, { x: 0, y: -3, z: 0 }, hull)
    expect(t.fraction).toBeLessThan(1)
    expect(t.endY).toBeCloseTo(0.9, 2)
    expect(t.endY).toBeGreaterThan(0.9)
    expect([t.nx, t.ny, t.nz]).toEqual([0, 1, 0])
    expect(t.surface).toBe(1)
  })

  test('placement: a zero-length trace inside a brush is solid', () => {
    expect(fits(world, { x: 0, y: 0.95, z: 0 }, hull)).toBe(true)
    expect(fits(world, { x: 5.5, y: 2, z: 0 }, hull)).toBe(false)
    expect(world.trace({ x: 5.5, y: 2, z: 0 }, { x: 5.5, y: 2, z: 0 }, hull).allSolid).toBe(true)
  })

  // Quake's rule, and a trap: a body placed exactly on the floor is stuck. Place it a hair above.
  test('a box exactly touching a brush counts as inside it; a hair off, it is clear', () => {
    expect(fits(world, { x: 0, y: 0.9, z: 0 }, hull)).toBe(false)
    expect(world.trace({ x: 0, y: 0.9, z: 0 }, { x: 0, y: 0.9, z: -1 }, hull).startSolid).toBe(true)
    expect(fits(world, { x: 0, y: 0.9 + TRACE_EPSILON, z: 0 }, hull)).toBe(true)
  })

  // Found in Wave Dash: the grid let a hull get 0.2 mm from a face, then a slow creep into it passed
  // the face (its entering fraction was below -1) and the hull stuck inside for good.
  test('a box closer than the epsilon to a face, creeping into it, stops and stays out', () => {
    const near = { x: 5 - hull.x - 0.0002, y: 2, z: 0 }
    const t = world.trace(near, { x: near.x + 0.0004, y: 2, z: 0.01 }, hull)
    expect(t.fraction).toBe(0)
    expect(t.nx).toBe(-1)
    expect(fits(world, { x: t.endX, y: t.endY, z: t.endZ }, hull)).toBe(true)
  })

  test('the grid finds brushes far from the origin and across cell edges', () => {
    const far = new CollisionWorld([boxBrush({ x: 1000, y: -1, z: -1000 }, { x: 1010, y: 0, z: -990 })], 4)
    const t = far.trace({ x: 1004, y: 2, z: -995 }, { x: 1004, y: -2, z: -995 }, hull)
    expect(t.fraction).toBeLessThan(1)
  })
})

describe('slide moves', () => {
  const world = new CollisionWorld([floor, wall])

  test('running diagonally into a wall slides along it, keeping the parallel speed', () => {
    const b = body({ x: 3, y: 1, vx: 10, vz: 10 })
    const contacts = emptyContacts()
    slideMove(world, b, hull, 0.5, contacts)
    expect(b.x).toBeLessThan(5 - hull.x + 0.01)
    // Overclip leaves a hair of speed away from the wall (Quake's 1.001), so the next trace starts clear.
    expect(b.vx).toBeLessThanOrEqual(0)
    expect(b.vx).toBeGreaterThan(-0.05)
    expect(b.vz).toBeCloseTo(10, 6)
    expect(contacts.count).toBe(1)
    expect(contacts.nx[0]).toBe(-1)
  })

  test('a steep ramp is surfed: speed along it is kept, not stopped', () => {
    // A 60-degree ramp face pointing -x: too steep to stand on.
    const ramp = prismBrush('z', [[0, 0], [4, 0], [4, 6.93]], -20, 20, 3)
    const w = new CollisionWorld([ramp])
    const b = body({ x: -2, y: 2, z: 0, vx: 8, vy: -2, vz: 12 })
    slideMove(w, b, hull, 0.25)
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz)
    // Only the part into the ramp is lost; the 12 m/s along z survives whole.
    expect(b.vz).toBeCloseTo(12, 6)
    expect(speed).toBeGreaterThan(12)
  })

  test('stepping: a 30 cm curb is walked up, a 1 m wall is not', () => {
    const curb = boxBrush({ x: 2, y: 0, z: -5 }, { x: 10, y: 0.3, z: 5 })
    const w = new CollisionWorld([floor, curb])
    const b = body({ x: 0, y: 0.9 + 0.001, vx: 6 })
    for (let i = 0; i < 60; i++) stepSlideMove(w, b, hull, 1 / 60, 0.45, 0.7)
    expect(b.x).toBeGreaterThan(4)
    expect(b.y).toBeCloseTo(1.2, 1)

    const high = new CollisionWorld([floor, boxBrush({ x: 2, y: 0, z: -5 }, { x: 10, y: 1, z: 5 })])
    const c = body({ x: 0, y: 0.901, vx: 6 })
    for (let i = 0; i < 60; i++) stepSlideMove(high, c, hull, 1 / 60, 0.45, 0.7)
    expect(c.x).toBeLessThan(2 - hull.x + 0.01)
  })

  // Found 2026-11-18 in Wave Dash: falling at a ledge with the feet just under its top, the move met
  // the face at its end, before the stepped move was over the top to land; Source's rule threw the step
  // away and kept the flat move, whose speed the face had clipped to nothing.
  test('stepping in the air: a low obstacle is stepped over though nothing is below to land on', () => {
    // A 30 cm rail in mid-air and nothing past it; a long move carries the hull clean over.
    const w = new CollisionWorld([boxBrush({ x: 2, y: 0, z: -5 }, { x: 2.1, y: 0.3, z: 5 })])
    const start = () => body({ x: 1, y: 0.1 + 0.9, vx: 12 })
    const air = start()
    stepSlideMove(w, air, hull, 0.2, 0.5, 0.7, null, false)
    expect(air.x).toBeCloseTo(1 + 12 * 0.2, 3)
    expect(air.vx).toBeCloseTo(12, 6)
    // On the ground's rule the step needs ground to land on, so the rail stops it.
    const ground = start()
    stepSlideMove(w, ground, hull, 0.2, 0.5, 0.7)
    expect(ground.x).toBeLessThan(2 - hull.x + 0.01)
    expect(ground.vx).toBeCloseTo(0, 6)
  })

  test('stepping in the air never climbs a slope too steep to stand on (a surf ramp moves the same)', () => {
    // A 56-degree ramp rising toward +x; a body in the air beside it pushing into it and along it.
    const ramp = new CollisionWorld([prismBrush('z', [[2, 0], [10, 0], [10, 12]], -50, 50)])
    const plain = body({ x: 2.5, y: 2.5, vx: 6, vz: 12, vy: -3 })
    const stepped = body({ ...plain })
    for (let i = 0; i < 30; i++) {
      slideMove(ramp, plain, hull, 1 / 60)
      stepSlideMove(ramp, stepped, hull, 1 / 60, 0.5, 0.7, null, false)
    }
    expect(stepped.x).toBeCloseTo(plain.x, 6)
    expect(stepped.y).toBeCloseTo(plain.y, 6)
    expect(stepped.vz).toBeCloseTo(plain.vz, 6)
  })

  test('ground trace reports the floor within reach, nothing beyond', () => {
    expect(groundTrace(world, { x: 0, y: 0.92, z: 0 }, hull, 0.05).fraction).toBeLessThan(1)
    expect(groundTrace(world, { x: 0, y: 1.5, z: 0 }, hull, 0.05).fraction).toBe(1)
  })

  test('the same moves give the same bits, run after run', () => {
    const run = () => {
      const b = body({ x: 0, y: 3, vx: 7.3, vy: -1, vz: 3.1 })
      for (let i = 0; i < 300; i++) {
        b.vy -= 20 / 60
        slideMove(world, b, hull, 1 / 60)
      }
      return [b.x, b.y, b.z, b.vx, b.vy, b.vz]
    }
    expect(run()).toEqual(run())
  })
})
