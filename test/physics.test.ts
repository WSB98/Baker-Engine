import { describe, expect, test } from 'vitest'
import { bakeFlight, sampleFlight, type FlightOptions } from '../src/physics'

const throwing: FlightOptions = {
  from: { x: 3.5, y: 0.6, z: 3.9 },
  to: { x: -2.5, y: 0, z: -2.5 },
  apex: 4,
  gravity: 60,
  drag: 0.4,
  boost: { seconds: 0.08, accel: 40 },
  lean: 0.6,
  spin: 9,
  bounce: 0.3,
}
const { boost: _, ...unboosted } = throwing
const at = (f: ReturnType<typeof bakeFlight>, t: number) => {
  const out = new Array<number>(7)
  sampleFlight(f, t, out)
  return out
}

describe('baked flights', () => {
  test('a settled spin comes to rest facing the way it set out', () => {
    for (const spin of [4, -7, 9.3]) {
      const f = bakeFlight({ ...throwing, spin, settle: true })
      const [start, end] = [at(f, 0), at(f, f.duration)]
      // The quaternion at rest equals the start's (or its negative: the same turn).
      const dot = Math.abs(start[3]! * end[3]! + start[4]! * end[4]! + start[5]! * end[5]! + start[6]! * end[6]!)
      expect(dot).toBeCloseTo(1, 4)
    }
  })

  test('lands exactly where it is sent, whatever the drag and the kick do', () => {
    for (const o of [throwing, { ...throwing, drag: 1.2 }, unboosted, { ...throwing, to: { x: 3.4, y: 0.5, z: 3.2 }, apex: 1 }]) {
      const f = bakeFlight(o)
      // At the moment it touches down, to within a sample's travel; at rest, exactly.
      const land = at(f, f.contacts[0]!.t)
      expect(Math.hypot(land[0]! - o.to.x, land[2]! - o.to.z)).toBeLessThan(0.05)
      expect(Math.abs(land[1]! - o.to.y)).toBeLessThan(0.12)
      const rest = at(f, f.duration)
      expect(Math.hypot(rest[0]! - o.to.x, rest[1]! - o.to.y, rest[2]! - o.to.z)).toBeLessThan(1e-3)
    }
  })

  test('rises to its apex and starts where it is launched from', () => {
    const f = bakeFlight({ ...unboosted, drag: 0 })
    expect(at(f, 0).slice(0, 3)).toEqual([expect.closeTo(3.5, 3), expect.closeTo(0.6, 3), expect.closeTo(3.9, 3)])
    let top = -Infinity
    for (let t = 0; t < f.contacts[0]!.t; t += 0.01) top = Math.max(top, at(f, t)[1]!)
    expect(top).toBeCloseTo(4.6, 1)
  })

  test('bounces lower each time, then settles upright', () => {
    const f = bakeFlight(throwing)
    const times = f.contacts.map((c) => c.t)
    const speeds = f.contacts.map((c) => c.speed)
    expect(f.contacts.length).toBeGreaterThan(1)
    for (let i = 1; i < times.length; i++) {
      expect(times[i]!).toBeGreaterThan(times[i - 1]!)
      expect(speeds[i]!).toBeLessThan(speeds[i - 1]!)
    }
    const [, , , qx, , qz] = at(f, f.duration)
    // Upright: no tip about x or z left, only its turn about its own up axis.
    expect(Math.hypot(qx!, qz!)).toBeLessThan(0.02)
  })

  test('leans along its path in the air', () => {
    const f = bakeFlight({ ...throwing, spin: 0 })
    const [, , , qx, , qz] = at(f, f.contacts[0]!.t * 0.5)
    expect(Math.hypot(qx!, qz!)).toBeGreaterThan(0.05)
  })

  test('the same throw bakes the same flight', () => {
    expect(bakeFlight(throwing).samples).toEqual(bakeFlight(throwing).samples)
  })
})
