import { describe, expect, it } from 'vitest'
import { Solid, type V3 } from '../src/art'
import { crank, crankGrip, crankOar, crankPin, MATERIALS, oar, paint, STROKE, strokeAt, type CrankSizes, type OarSizes } from '../src/world'

/** A skiff's crank in metres, as Ensonya RTS's marsh skiffs are rigged (tholes on short outriggers): the water at 0. */
const OAR: OarSizes = { length: 2.2, loom: 0.025, handle: 0.06, blade: 0.25, width: 0.14, thick: 0.015 }
const RIG: CrankSizes = { shaft: [0.76, 0.3], span: 0.3, throw: 0.12, grip: 0.1, bar: 0.2, thole: [0.8, 0.6, 0.3], oar: OAR }
const TURN = 2 * Math.PI
const STEPS = 720

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
const crossLen = (a: V3, b: V3) => len([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]])

describe('the stroke', () => {
  it('runs from the catch to the finish in the drive and back over the recovery, smooth through the turn', () => {
    let worstSweep = 0
    let worstLift = 0
    let prev = strokeAt(-TURN / STEPS)
    for (let k = 0; k <= STEPS * 2; k++) {
      const s = strokeAt((k / STEPS) * TURN)
      worstSweep = Math.max(worstSweep, Math.abs(s.sweep - prev.sweep))
      worstLift = Math.max(worstLift, Math.abs(s.lift - prev.lift))
      prev = s
    }
    // No jump anywhere, the turn's wrap included: at most a few hundredths a step of 1/720.
    expect(worstSweep).toBeLessThan(0.02)
    expect(worstLift).toBeLessThan(0.03)
    expect(strokeAt(0).sweep).toBeCloseTo(STROKE.reach, 6)
    expect(strokeAt(STROKE.drive * TURN).sweep).toBeCloseTo(-STROKE.finish, 6)
    expect(strokeAt(TURN).sweep).toBeCloseTo(strokeAt(0).sweep, 9)
  })

  it('pulls with the blade in the water, swinging aft, and recovers with it clear, swinging forward', () => {
    for (let k = 0; k < STEPS; k++) {
      const u = k / STEPS
      const s = strokeAt(u * TURN)
      const next = strokeAt((u + 1 / STEPS) * TURN)
      // Well inside the drive: dipped, pulling, the blade going aft.
      if (u > 0.06 && u < STROKE.drive - 0.06) {
        expect(s.lift).toBeLessThan(0)
        expect(s.pull).toBe(1)
        expect(next.sweep).toBeLessThan(s.sweep)
      }
      // Well inside the recovery: lifted clear, not pulling, the blade coming forward.
      if (u > STROKE.drive + 0.06 && u < 0.94) {
        expect(s.lift).toBeGreaterThan(0)
        expect(s.pull).toBe(0)
        expect(next.sweep).toBeGreaterThan(s.sweep)
      }
    }
  })
})

describe('the crank', () => {
  it('keeps each oar on its pin and through its thole, at its full length, mirrored port and starboard', () => {
    for (let k = 0; k < STEPS; k++) {
      const a = (k / STEPS) * TURN
      for (const side of [1, -1] as const) {
        const o = crankOar(RIG, a, side)
        expect(o.pin).toEqual(crankPin(RIG, a, side))
        expect(len(sub(o.tip, o.pin))).toBeCloseTo(OAR.length, 9)
        // The thole lies on the oar's line, between the pin and the tip.
        const thole: V3 = [side * RIG.thole[0], RIG.thole[1], RIG.thole[2]]
        const at = sub(thole, o.pin)
        expect(crossLen(at, o.along)).toBeLessThan(1e-9)
        const out = at[0] * o.along[0] + at[1] * o.along[1] + at[2] * o.along[2]
        expect(out).toBeGreaterThan(0)
        expect(out).toBeLessThan(OAR.length)
      }
      const [s, p] = [crankOar(RIG, a, 1), crankOar(RIG, a, -1)]
      expect(p.tip[0]).toBeCloseTo(-s.tip[0], 9)
      expect([p.tip[1], p.tip[2]]).toEqual([s.tip[1], s.tip[2]])
    }
  })

  it('digs in and pulls aft with the pin over the shaft, lifts clear and comes forward under it', () => {
    let inWater = 0
    let pulling = 0
    for (let k = 0; k < STEPS; k++) {
      const a = (k / STEPS) * TURN
      const o = crankOar(RIG, a, 1)
      const next = crankOar(RIG, a + TURN / STEPS, 1)
      const over = crankPin(RIG, a, 1)[1] > RIG.shaft[0]
      // The pin goes forward over the top, aft under it.
      const ahead = crankPin(RIG, a + TURN / STEPS, 1)[2] - crankPin(RIG, a, 1)[2]
      if (Math.abs(a - Math.PI) < Math.PI / 2 - 0.02) expect(ahead).toBeGreaterThan(0)
      if (Math.abs(a - Math.PI) > Math.PI / 2 + 0.02) expect(ahead).toBeLessThan(0)
      if (o.tip[1] < 0) {
        inWater++
        // Under water the blade only ever goes aft: it pushes the boat forward.
        expect(next.tip[2]).toBeLessThan(o.tip[2])
        if (over) pulling++
      } else if (Math.abs(a - Math.PI) > Math.PI * 0.6) {
        // Well under the shaft the blade is clear of the water.
        expect(o.tip[1]).toBeGreaterThan(0.05)
      }
    }
    // In the water for a good part of the turn, and only while the pin is over the shaft.
    expect(inWater / STEPS).toBeGreaterThan(0.3)
    expect(inWater / STEPS).toBeLessThan(0.55)
    expect(pulling).toBe(inWater)
  })

  it('puts the grip amidships on the end cranks line, and draws its pins where crankPin says once turned', () => {
    const solid = new Solid()
    const [wood, iron] = [paint(MATERIALS.spar), paint(MATERIALS.iron)]
    crank(solid, RIG, wood, iron)
    const pos = solid.geometry().getAttribute('position')
    // At angle 0 its pins hang straight under the shaft, `throw` down, at either end.
    let lowest = Infinity
    let widest = 0
    for (let i = 0; i < pos.count; i++) {
      lowest = Math.min(lowest, pos.getY(i))
      widest = Math.max(widest, Math.abs(pos.getX(i)))
    }
    expect(lowest).toBeLessThan(-RIG.throw)
    expect(lowest).toBeGreaterThan(-RIG.throw - 0.1)
    expect(widest).toBeGreaterThan(RIG.span)
    const a = 1.1
    const [pin, grip] = [crankPin(RIG, a, 1), crankGrip(RIG, a)]
    // A quarter turn's rotation about x of the drawn pin (0, -throw, 0) lands where crankPin puts it.
    expect(pin[1] - RIG.shaft[0]).toBeCloseTo(-RIG.throw * Math.cos(a), 12)
    expect(pin[2] - RIG.shaft[1]).toBeCloseTo(-RIG.throw * Math.sin(a), 12)
    expect(grip[0]).toBe(0)
    expect((grip[1] - RIG.shaft[0]) / RIG.grip).toBeCloseTo((pin[1] - RIG.shaft[0]) / RIG.throw, 12)
  })
})

describe('the oar', () => {
  it('runs from its handle at the origin out along z to its tip, the blade broad across y', () => {
    const solid = new Solid()
    oar(solid, OAR, paint(MATERIALS.spar))
    const pos = solid.geometry().getAttribute('position')
    let [z0, z1, y0, y1, x1] = [Infinity, -Infinity, Infinity, -Infinity, 0]
    for (let i = 0; i < pos.count; i++) {
      z0 = Math.min(z0, pos.getZ(i))
      z1 = Math.max(z1, pos.getZ(i))
      y0 = Math.min(y0, pos.getY(i))
      y1 = Math.max(y1, pos.getY(i))
      x1 = Math.max(x1, Math.abs(pos.getX(i)))
    }
    expect(z0).toBeCloseTo(0, 6)
    expect(z1).toBeCloseTo(OAR.length, 6)
    expect(y1 - y0).toBeCloseTo(OAR.width, 6)
    expect(x1).toBeLessThan(OAR.width / 2)
  })
})
