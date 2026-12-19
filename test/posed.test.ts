import { describe, expect, test } from 'vitest'
import { ACTS } from '../src/art/cast'
import { BUILD, type Build } from '../src/art/figure'
import { armFrameOf, heightsOf } from '../src/art'
import { frameOf, LIMB, limbsOf, reachTo, type Gait, type Limbs, type PosedArms } from '../src/art/limbs'

type Placed = Gait & { readonly x: number; readonly y: number; readonly z: number; readonly heading: number; readonly scale: number }

const RIDE = ACTS.indexOf('ride')

/** A figure built `b`, placed and turned, seated or walking. */
const placed = (b: Build, over: Partial<Placed> = {}): Placed => ({
  x: 3.2, y: 0.4, z: -1.7, heading: 2.1, scale: 1.08,
  phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: RIDE, beat: 0.6,
  hip: heightsOf(b).hip, reach: armFrameOf(b),
  ...over,
})

/** A point of a figure's limbs in the world, as `handAt` places the fist. */
function world(a: Placed, limbs: Limbs, q: readonly number[]): [number, number, number] {
  const [x, y, z] = [q[0]! * a.scale, (q[1]! - limbs.sink) * a.scale, q[2]! * a.scale]
  const c = Math.cos(a.heading)
  const s = Math.sin(a.heading)
  return [a.x + c * x + s * z, a.y + y, a.z - s * x + c * z]
}

/** How far `p` is from the segment `a` to `b`. */
function off(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!]
  const t = Math.min(1, Math.max(0, ((p[0]! - a[0]!) * d[0]! + (p[1]! - a[1]!) * d[1]! + (p[2]! - a[2]!) * d[2]!) / (d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2)))
  return Math.hypot(p[0]! - a[0]! - t * d[0]!, p[1]! - a[1]! - t * d[1]!, p[2]! - a[2]! - t * d[2]!)
}

const BUILDS: Record<string, Build> = {
  reference: BUILD,
  'broad, long-armed and short-legged': { ...BUILD, girth: 1.3, arms: 1.15, legs: 0.85, shoulders: 1.2 },
}

describe('arms the game poses (Actor.posed, 2026-12-18: a rower on an oar or a crank)', () => {
  test('reachTo puts each fist on its point: seated, walking, any build, place, heading and scale', () => {
    const missed: string[] = []
    for (const [name, b] of Object.entries(BUILDS)) {
      const f = frameOf(b)
      for (const over of [{}, { act: 0, stride: 0.6, phase: 1.2 }, { heading: -0.7, scale: 0.8 }]) {
        const a0 = placed(b, over)
        const rest = limbsOf(a0, f, 2)
        // An oar's stroke and a crank's turn in front of the chest, in reach: forward 0.2 to 0.44 m of
        // each shoulder (an oar's handle travels 0.25 m), 0.1 to 0.34 m under it, 0 to 0.15 m in toward
        // the middle.
        for (const hand of ['right', 'left'] as const) {
          const shoulder = rest.capsules[hand === 'right' ? LIMB.armR : LIMB.armL]!.a
          const inward = hand === 'right' ? 1 : -1
          for (let k = 0; k < 24; k++) {
            const t = (k / 24) * 2 * Math.PI
            const local = [shoulder[0]! + inward * 0.075 * (1 + Math.sin(t)), shoulder[1]! - 0.22 - 0.12 * Math.cos(t), shoulder[2]! + 0.32 + 0.12 * Math.sin(t)]
            const target = world(a0, rest, local)
            const arm = reachTo(a0, f, 2, target, hand)
            const posed: PosedArms = hand === 'right' ? { right: arm } : { left: arm }
            const a = { ...a0, posed }
            const limbs = limbsOf(a, f, 2)
            const fore = limbs.capsules[hand === 'right' ? LIMB.foreR : LIMB.foreL]!
            // The grip is in the fist, on the forearm's line, 6 cm from the fist's far end (the capsule's
            // end, `limbsOf`): each within a centimetre. A straight arm at its best raise misses these
            // points by up to 33 cm.
            const [e, h] = [world(a, limbs, fore.a), world(a, limbs, fore.b)]
            const line = off(target, e, h) / a.scale
            const end = Math.hypot(target[0] - h[0], target[1] - h[1], target[2] - h[2]) / a.scale
            if (line > 0.01 || Math.abs(end - 0.06) > 0.01) missed.push(`${name} ${JSON.stringify(over)} ${hand} ${k}: ${line.toFixed(3)} m off the forearm, ${end.toFixed(3)} m from the fist's end`)
          }
        }
      }
    }
    expect(missed).toEqual([])
  })

  test('a point out of reach is reached toward: the arm straight at it, the fist nearer than at rest', () => {
    const f = frameOf(BUILD)
    const a = placed(BUILD)
    const rest = limbsOf(a, f, 2)
    const shoulder = rest.capsules[LIMB.armR]!.a
    // 0.9 m ahead of the shoulder and a little down: past the arm's 0.56 m to the grip.
    const target = world(a, rest, [shoulder[0], shoulder[1] - 0.2, shoulder[2] + 0.9])
    const arm = reachTo(a, f, 2, target, 'right')
    const limbs = limbsOf({ ...a, posed: { right: arm } }, f, 2)
    const fist = world(a, limbs, limbs.capsules[LIMB.foreR]!.b)
    const shoulderAt = world(a, limbs, limbs.capsules[LIMB.armR]!.a)
    const towards = (p: readonly number[]) => Math.hypot(p[0]! - target[0], p[1]! - target[1], p[2]! - target[2])
    // Nearly straight (an elbow never locked), and the fist's far end as near as the arm's whole length
    // allows: the target less the shoulder's distance, within 5 cm.
    expect(arm[2]).toBeLessThan(0.2)
    expect(towards(fist)).toBeLessThan(towards(shoulderAt) - 0.6 * a.scale + 0.05)
    expect(towards(fist)).toBeLessThan(towards(world(a, rest, rest.capsules[LIMB.foreR]!.b)) - 0.3)
  })

  test('a figure with no arm posed, or an empty posing, is as it was; an act that owns the arms ignores it', () => {
    const f = frameOf(BUILD)
    const a = placed(BUILD)
    for (const time of [0, 1.7, 5.2]) {
      const plain = limbsOf(a, f, time)
      expect(limbsOf({ ...a, posed: null }, f, time)).toEqual(plain)
      expect(limbsOf({ ...a, posed: {} }, f, time)).toEqual(plain)
      const thrust = { ...a, act: ACTS.indexOf('thrust') }
      expect(limbsOf({ ...thrust, posed: { right: [1.2, 0.3, 0.8] } }, f, time)).toEqual(limbsOf(thrust, f, time))
    }
  })

  test("a posed arm keeps no walk's swing; the other arm still swings", () => {
    const f = frameOf(BUILD)
    const walking = placed(BUILD, { act: 0, stride: 0.6 })
    const posed: PosedArms = { right: [0.5, 0.2, 0.9] }
    const fistAt = (phase: number, hand: 0 | 1) => limbsOf({ ...walking, phase, posed }, f, 1).capsules[hand === 0 ? LIMB.foreR : LIMB.foreL]!.b
    const [r0, r1] = [fistAt(0.3, 0), fistAt(0.3 + Math.PI, 0)]
    const [l0, l1] = [fistAt(0.3, 1), fistAt(0.3 + Math.PI, 1)]
    // Half a stride apart the posed fist is where it was (the torso's turn with the walk aside, a few
    // centimetres); the free one has swung through its arc.
    expect(Math.hypot(r0[0] - r1[0], r0[2] - r1[2])).toBeLessThan(0.08)
    expect(Math.hypot(l0[0] - l1[0], l0[2] - l1[2])).toBeGreaterThan(0.2)
  })
})
