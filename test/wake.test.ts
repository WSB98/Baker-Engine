import { describe, expect, test } from 'vitest'
import { CUSP, cuspOf, KELVIN, STRIP, wakeBuffers, wakeStrips, WakeTrail, type WakeMoment, type WakeStyle } from '../src/physics'

const moment = (): WakeMoment => ({ t: 0, x: 0, z: 0, heading: 0, speed: 0 })
const moments = (trail: WakeTrail): WakeMoment[] => Array.from({ length: trail.size }, (_, i) => trail.at(i, moment()))

/** Records a hull at 60 Hz from `from` to `to` seconds, `pose(t)` giving where its bow is. */
function sail(trail: WakeTrail, from: number, to: number, pose: (t: number) => readonly [x: number, z: number, heading: number, speed: number]): void {
  for (let f = Math.round(from * 60); f <= Math.round(to * 60); f++) trail.record(f / 60, ...pose(f / 60))
}

/** A straight course along +z at `u` units a second. */
const straight = (u: number) => (t: number) => [0, u * t, 0, u] as const

/** Along +z for 5 s, then a quarter turn to +x over `over` seconds, then on along +x, at 0.6 units a second. */
const turn =
  (over: number) =>
  (t: number): readonly [number, number, number, number] => {
    const u = 0.6
    if (t <= 5) return [0, u * t, 0, u]
    const r = (u * over) / (Math.PI / 2)
    if (t <= 5 + over) {
      const a = ((t - 5) / over) * (Math.PI / 2)
      return [r - r * Math.cos(a), 3 + r * Math.sin(a), a, u]
    }
    return [r + u * (t - 5 - over), 3 + r, Math.PI / 2, u]
  }
const turning = turn(2)

describe('the Kelvin numbers', () => {
  test('the arms lie at 19.47 degrees, from where the cusps travel', () => {
    expect(Math.atan(KELVIN) * (180 / Math.PI)).toBeCloseTo(19.47, 2)
    expect(CUSP.out / (1 - CUSP.ahead)).toBeCloseTo(KELVIN, 12)
  })
})

describe('WakeTrail', () => {
  test('keeps a moment every `every` seconds for `life` seconds, the moment now first', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 20, straight(0.6))
    const ms = moments(trail)
    expect(ms[0]!.t).toBeCloseTo(20, 9)
    expect(ms.length).toBeLessThanOrEqual(trail.most)
    for (let i = 1; i < ms.length; i++) {
      expect(ms[i - 1]!.t - ms[i]!.t).toBeGreaterThanOrEqual(i === 1 ? 0 : 0.5 - 1e-9)
      expect(20 - ms[i]!.t).toBeLessThanOrEqual(8)
    }
    // About 16 kept over 8 s at one each half second, and the moment now.
    expect(ms.length).toBeGreaterThanOrEqual(16)
  })

  test('on a straight course the cusps lie on the Kelvin lines from the bow', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 10, straight(0.6))
    const now = trail.at(0, moment())
    const p = { x: 0, z: 0 }
    for (const m of moments(trail).slice(1)) {
      for (const side of [1, -1] as const) {
        cuspOf(m, side, 0, now.t, p)
        const astern = now.z - p.z
        expect(astern).toBeGreaterThan(0)
        expect(Math.abs(p.x) / astern).toBeCloseTo(KELVIN, 6)
        expect(Math.sign(p.x)).toBe(side)
      }
    }
  })

  test('a turn bends the arms: they follow the path, not the heading now', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 9, turning)
    const ms = moments(trail)
    // Each kept moment is where the bow was then, so the path through them turns.
    for (const m of ms) {
      const [x, z] = turning(m.t)
      expect(Math.hypot(m.x - x, m.z - z)).toBeLessThan(1e-9)
    }
    // The oldest moments were sailing +z: their cusps lie off that old course, not on a wedge about +x.
    const oldest = ms.at(-1)!
    expect(oldest.heading).toBe(0)
    const p = cuspOf(oldest, 1, 0, 9, { x: 0, z: 0 })
    const now = ms[0]!
    // A wedge about the heading now (+x) would put this cusp astern, at x < now.x and |z - now.z| <= KELVIN * astern.
    const astern = now.x - p.x
    expect(Math.abs(p.z - now.z)).toBeGreaterThan(KELVIN * astern)
  })

  test('a hull that stops keeps no new moments, and its old ones age out', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 5, straight(0.6))
    const moving = trail.size
    sail(trail, 5 + 1 / 60, 9, () => [0, 3, 0, 0])
    expect(trail.size).toBeLessThanOrEqual(moving + 1)
    expect(trail.alive(9)).toBe(true)
    sail(trail, 9 + 1 / 60, 14, () => [0, 3, 0, 0])
    expect(trail.alive(14)).toBe(false)
    expect(trail.size).toBe(1)
  })

  test('a hull lying still makes no wake', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 10, () => [1, 2, 0.3, 0])
    expect(trail.size).toBe(1)
    expect(trail.alive(10)).toBe(false)
  })

  test('a frozen clock changes nothing; a clock gone back or a jump starts again', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8, jump: 2 })
    sail(trail, 0, 4, straight(0.6))
    const before = moments(trail)
    for (let i = 0; i < 30; i++) trail.record(4, 0, 2.4, 0, 0.6)
    expect(moments(trail)).toEqual(before)
    trail.record(3, 0, 1.8, 0, 0.6)
    expect(trail.size).toBe(1)
    sail(trail, 3, 6, straight(0.6))
    trail.record(6 + 1 / 60, 10, 10, 0, 0.6)
    expect(trail.size).toBe(1)
  })
})

describe('wakeStrips', () => {
  const style: WakeStyle = { arm: [0.4, 0.075], churn: [0.25, 0.06, 0.025] }
  const hull = [0.39, 0.14] as const
  const lay = (trail: WakeTrail, t: number, rows = 1, stride = 1) => {
    const out = wakeBuffers(rows, trail.most)
    const laid = wakeStrips(Array.from({ length: rows }, () => ({ trail, beam: 0.084, hull, stride })), t, style, out, trail.most)
    return { out, laid }
  }
  const vertex = (out: ReturnType<typeof wakeBuffers>, v: number) => ({
    x: out.position[v * 3]!,
    kind: out.position[v * 3 + 1]!,
    z: out.position[v * 3 + 2]!,
    across: out.a[v * 4]!,
    age: out.a[v * 4 + 1]!,
    speed: out.a[v * 4 + 2]!,
    along: out.a[v * 4 + 3]!,
    dx: out.b[v * 4]!,
    dz: out.b[v * 4 + 1]!,
    hl: out.b[v * 4 + 2]!,
    hb: out.b[v * 4 + 3]!,
  })

  test('lays four strips, two vertices a moment each, joined by quads', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 10, straight(0.6))
    const n = trail.size
    const { laid } = lay(trail, 10)
    expect(laid).toEqual({ vertices: 8 * n, indices: 4 * (n - 1) * 6, rows: 1 })
  })

  test('the arms straddle the cusps, as wide as the style says and turned outward; the fill spans them; the churn straddles the bow', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 10, straight(0.6))
    const n = trail.size
    const { out } = lay(trail, 10)
    const p = { x: 0, z: 0 }
    let along = 0
    for (let j = 0; j < n; j++) {
      const m = trail.at(j, moment())
      if (j > 0) along += Math.hypot(m.x - trail.at(j - 1, moment()).x, m.z - trail.at(j - 1, moment()).z)
      const astern = (2 / 3) * m.speed * (10 - m.t)
      for (const [strip, side] of [[0, 1], [1, -1]] as const) {
        const [a, b] = [vertex(out, strip * 2 * n + 2 * j), vertex(out, strip * 2 * n + 2 * j + 1)]
        cuspOf(m, side, 0.084, 10, p)
        expect((a.x + b.x) / 2).toBeCloseTo(p.x, 5)
        expect((a.z + b.z) / 2).toBeCloseTo(p.z, 5)
        const half = style.arm[0] + style.arm[1] * astern
        expect([a.across, b.across]).toEqual([-half, half].map(Math.fround))
        expect(a.kind).toBe(STRIP.arm)
        // Outward: the hull's right is +x on this course.
        expect(Math.sign(a.dx)).toBe(side)
        expect(Math.hypot(a.dx, a.dz)).toBeCloseTo(1, 5)
        expect(b.x - a.x).toBeCloseTo(2 * half * a.dx, 5)
        expect([a.age, a.speed, a.along, a.hl, a.hb]).toEqual([10 - m.t, m.speed, along, ...hull].map(Math.fround))
      }
      const [l, r] = [vertex(out, 4 * n + 2 * j), vertex(out, 4 * n + 2 * j + 1)]
      expect([l.kind, l.across, r.across]).toEqual([STRIP.fill, -1, 1])
      expect([l.x, l.z]).toEqual([cuspOf(m, -1, 0.084, 10, p).x, p.z].map(Math.fround))
      expect([r.x, r.z]).toEqual([cuspOf(m, 1, 0.084, 10, p).x, p.z].map(Math.fround))
      const [c0, c1] = [vertex(out, 6 * n + 2 * j), vertex(out, 6 * n + 2 * j + 1)]
      expect(c0.kind).toBe(STRIP.churn)
      expect((c0.x + c1.x) / 2).toBeCloseTo(m.x, 5)
      expect((c0.z + c1.z) / 2).toBeCloseTo(m.z, 5)
      const width = style.churn[0] + style.churn[1] * Math.max(0, along - 2 * hull[0]) + style.churn[2] * (10 - m.t)
      expect(Math.hypot(c1.x - c0.x, c1.z - c0.z)).toBeCloseTo(2 * width, 5)
      expect([c0.across, c1.across]).toEqual([-1, 1])
    }
  })

  test('through a hard turn the inner arm kinks, as the water does, and every vertex stays finite', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 9, turning)
    const { out, laid } = lay(trail, 9)
    expect(laid.rows).toBe(1)
    for (const a of [out.position, out.a, out.b]) expect(a.slice(0, laid.vertices * 3).every(Number.isFinite)).toBe(true)
  })

  test.each([
    ['a ship at sea', 6, 0.02],
    ['a ship turning out of its berth', 2, 0.03],
  ])('through a quarter turn as %s makes (%d s), a strip folds over itself by at most a sliver', (_, over, sliver) => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 6 + over, turn(over))
    const n = trail.size
    const { out, laid } = lay(trail, 6 + over)
    // Each triangle's winding, by strip: the area wound the other way is a quad turned inside out. The
    // inner arm kinks where the turn began; its strip pinches there and leaves slivers.
    for (let s = 0; s < 4; s++) {
      const area = { [1]: 0, [-1]: 0 } as Record<number, number>
      for (let i = s * (n - 1) * 6; i < (s + 1) * (n - 1) * 6; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => vertex(out, out.index[i + k]!))
        const twice = (b!.x - a!.x) * (c!.z - a!.z) - (c!.x - a!.x) * (b!.z - a!.z)
        area[Math.sign(twice) || 1]! += Math.abs(twice)
      }
      expect(Math.min(area[1]!, area[-1]!) / (area[1]! + area[-1]!), `strip ${s}`).toBeLessThanOrEqual(sliver)
    }
    expect(laid.rows).toBe(1)
  })

  test('a stride keeps the moment now and the oldest, and every stride-th between', () => {
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 10, straight(0.6))
    const { out, laid } = lay(trail, 10, 1, 2)
    const n = 1 + Math.ceil((trail.size - 1) / 2)
    expect(laid.vertices).toBe(8 * n)
    // The churn's last pair straddles the oldest moment.
    const oldest = trail.at(trail.size - 1, moment())
    const [c0, c1] = [vertex(out, 6 * n + 2 * (n - 1)), vertex(out, 6 * n + 2 * (n - 1) + 1)]
    expect((c0.z + c1.z) / 2).toBeCloseTo(oldest.z, 5)
  })

  test('leaves out a trail of one moment, and rows past the buffers', () => {
    const still = new WakeTrail({ every: 0.5, life: 8 })
    still.record(0, 0, 0, 0, 0)
    expect(lay(still, 0).laid).toEqual({ vertices: 0, indices: 0, rows: 0 })
    const trail = new WakeTrail({ every: 0.5, life: 8 })
    sail(trail, 0, 10, straight(0.6))
    const out = wakeBuffers(1, trail.most)
    expect(wakeStrips([{ trail, beam: 0, hull }, { trail, beam: 0, hull }], 10, style, out, trail.most).rows).toBe(1)
  })

  test('the same records lay the same strips', () => {
    const strips = () => {
      const trail = new WakeTrail({ every: 0.4, life: 6 })
      sail(trail, 0, 12, (t) => [Math.sin(t * 0.3) * 4, t * 0.5, Math.cos(t * 0.3) * 0.6, 0.5])
      const { out } = lay(trail, 12)
      return [...out.position, ...out.a, ...out.b, ...out.index]
    }
    expect(strips()).toEqual(strips())
  })
})
