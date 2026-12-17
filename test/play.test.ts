import { describe, expect, test } from 'vitest'
import { EventStream, Reaction, type ReactionProfile } from '../src/play'

const DT = 1 / 60
const CART: ReactionProfile = {
  threshold: 0.05,
  shake: 0.12,
  shakeHz: 6,
  shakeDamping: 0.25,
  hop: 1.2,
  gravity: 9.8,
  sway: 0.3,
  swayHz: 2,
  swayDamping: 0.35,
  stagger: 1,
  staggerMost: 1.2,
  control: 0.35,
  wobble: 0.6,
  wobbleHz: 2.5,
  flinch: 0.8,
  flinchMost: 1,
}

describe('Reaction', () => {
  test('a hit shakes, hops and sways the body, and it all settles', () => {
    const r = new Reaction(CART, 3)
    expect(r.hit(1, 1, 0)).toBe(true)
    let roll = 0
    let hop = 0
    let sway = 0
    for (let i = 0; i < 30; i++) {
      r.step(DT)
      roll = Math.max(roll, Math.abs(r.roll))
      hop = Math.max(hop, r.hop)
      sway = Math.max(sway, Math.abs(r.sway))
    }
    expect(roll).toBeGreaterThan(CART.shake * 0.5)
    expect(roll).toBeLessThan(CART.shake * 1.5)
    // Rises v^2 / 2g.
    expect(hop).toBeCloseTo((CART.hop * CART.hop) / (2 * CART.gravity), 1)
    expect(sway).toBeGreaterThan(CART.sway * 0.3)
    for (let i = 0; i < 60 * 6; i++) r.step(DT)
    expect(r.still).toBe(true)
  })

  test('shoved to its left, the body leans right and its driver lurches right', () => {
    const r = new Reaction(CART)
    r.hit(1, 1, 0)
    r.step(DT)
    expect(r.roll).toBeLessThan(0)
    expect(r.sway).toBeLessThan(0)
  })

  test('control is lost at the hit and given back along the curve, the steering swerving meanwhile', () => {
    const r = new Reaction(CART, 5)
    r.hit(1, -1, 0)
    expect(r.control).toBeCloseTo(CART.control, 6)
    let swerved = 0
    const controls: number[] = []
    for (let i = 0; i < 60 * 2; i++) {
      r.step(DT)
      controls.push(r.control)
      swerved = Math.max(swerved, Math.abs(r.wobble))
    }
    expect(swerved).toBeGreaterThan(0.1)
    // Never worse than it was, and whole again once the stagger has run out (1 s for strength 1).
    for (let i = 1; i < controls.length; i++) expect(controls[i]!).toBeGreaterThanOrEqual(controls[i - 1]! - 1e-12)
    expect(controls[59]!).toBeCloseTo(1, 6)
    expect(r.wobble).toBe(0)
  })

  test('a brush under the threshold does nothing; a harder hit is capped', () => {
    const r = new Reaction(CART)
    expect(r.hit(0.01, 1, 0)).toBe(false)
    expect(r.still).toBe(true)
    r.hit(10, 1, 0)
    expect(r.stagger).toBe(CART.staggerMost)
    expect(r.flinch).toBe(1)
  })

  test('a push in the world is turned into the body frame', () => {
    // Facing +x (heading pi/2), the body's left is -z.
    const r = new Reaction(CART)
    r.hitWorld(1, 0, -1, Math.PI / 2)
    r.step(DT)
    expect(r.roll).toBeLessThan(0)
    expect(Math.abs(r.pitch)).toBeLessThan(1e-9)
  })

  test('the same hits give the same reaction', () => {
    const run = () => {
      const r = new Reaction(CART, 11)
      const out: number[] = []
      r.hit(0.7, 0.6, 0.8)
      for (let i = 0; i < 90; i++) {
        if (i === 40) r.hit(0.4, -1, 0)
        r.step(DT)
        out.push(r.roll, r.pitch, r.hop, r.sway, r.control, r.wobble)
      }
      return out
    }
    expect(run()).toEqual(run())
  })
})

describe('EventStream', () => {
  test('readers each see what is new, and a reader left far behind is told what it missed', () => {
    const s = new EventStream<{ kind: 'bump'; n: number }>(4)
    let seen: number[] = []
    let cursor = 0
    for (let n = 0; n < 3; n++) s.emit({ kind: 'bump', n })
    cursor = s.read(cursor, (e) => seen.push(e.n)).cursor
    expect(seen).toEqual([0, 1, 2])
    seen = []
    for (let n = 3; n < 10; n++) s.emit({ kind: 'bump', n })
    const r = s.read(cursor, (e) => seen.push(e.n))
    expect(seen).toEqual([6, 7, 8, 9])
    expect(r.missed).toBe(3)
    expect(s.read(r.cursor, () => expect.unreachable()).missed).toBe(0)
  })
})
