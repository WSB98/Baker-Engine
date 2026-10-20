import { describe, expect, test } from 'vitest'
import { idlePose, Rabbit, toonLook, type RabbitPose } from '../src/art'
import { seedRng } from '../src/kernel'
import { ellipseLoop, Facings, flight, hopChain, hopPose } from '../src/nav'
import { bakeFlight, sampleFlight } from '../src/physics'
import { catchAt } from '../src/scenes/central-park'
import { Hopper } from '../src/world/hopper'

/**
 * Seams and pops: every animation cycle checked for discontinuities. A loop must end where it starts,
 * a handover must start where the last motion ended, and a one-shot must end at rest.
 *
 * A pop is told from fast motion by bisection: within each 144 Hz frame, keep halving toward the
 * bigger change. A smooth curve's change shrinks with the interval; a jump stays the size of the jump.
 *
 * Tests marked `fails` are known defects (Churn's docs/research/visual-performance-pass.md, Phase 3):
 * they pass while the defect is there and fail once it's fixed, so the fix flips them to plain tests.
 */

const FRAME = 1 / 144
/** Bisections per frame: a frame cut into 4096 slices. */
const DEPTH = 12

/** The largest discontinuity in any channel of `f` over [from, to], and when. */
function pop(f: (t: number) => readonly number[], from: number, to: number): { size: number; at: number } {
  const change = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))
  let worst = { size: 0, at: from }
  for (let t = from; t < to; t += FRAME) {
    let [lo, hi] = [t, Math.min(to, t + FRAME)]
    let [flo, fhi] = [f(lo), f(hi)]
    for (let d = 0; d < DEPTH; d++) {
      const mid = (lo + hi) / 2
      const fm = f(mid)
      if (change(flo, fm) >= change(fm, fhi)) [hi, fhi] = [mid, fm]
      else [lo, flo] = [mid, fm]
    }
    const size = change(flo, fhi)
    if (size > worst.size) worst = { size, at: lo }
  }
  return worst
}

/** A smooth curve moves this little across a 1/4096 slice of a frame; anything bigger is a jump. */
const SMOOTH = 1e-2

const channels = (p: RabbitPose | ReturnType<typeof hopPose>): number[] => [p.lift, p.squash, p.pitch, p.arch, p.ears, p.hind, p.fore]

describe('a hop', () => {
  const seconds = 0.5

  test('loops seamlessly: the pose at the end of a hop is the pose at its start', () => {
    const [a, b] = [channels(hopPose(0)), channels(hopPose(1 - 1e-9))]
    a.forEach((v, i) => expect(b[i]!).toBeCloseTo(v, 3))
  })

  test('never pops within one hop', () => {
    expect(pop((t) => channels(hopPose(t / seconds)), 0, seconds).size).toBeLessThan(SMOOTH)
  })

  test.fails('runs hop into hop without popping at the cuts (Phase 3: cut at 0.78, not 0.86)', () => {
    const total = (0.86 + 0.74 + 0.88) * seconds
    expect(pop((t) => channels(hopChain(t, 3, seconds).pose), 0, total).size).toBeLessThan(SMOOTH)
  })
})

describe('routes', () => {
  const loop = ellipseLoop(0, 0, 20, 12, 32)

  test('a loop wraps where it started', () => {
    const [end, start] = [loop.at(loop.length - 1e-6), loop.at(0)]
    expect(end.x).toBeCloseTo(start.x, 4)
    expect(end.z).toBeCloseTo(start.z, 4)
  })

  test('position never jumps, across the wrap too', () => {
    expect(pop((t) => [loop.at(t * 1.4).x, loop.at(t * 1.4).z], 0, loop.length / 1.4 + 1).size).toBeLessThan(SMOOTH)
  })

  test.fails('heading turns through a corner rather than snapping at it (Phase 3: blend headings over a corner window)', () => {
    // A 32-gon turns 11.25 degrees at every vertex.
    expect(pop((t) => [loop.at(t * 1.4).heading], 0, 5).size).toBeLessThan(SMOOTH)
  })
})

describe('a game of catch', () => {
  const [a, b] = [{ x: 0, z: 0 }, { x: 8, z: 0 }]
  const at = (t: number) => {
    const p = catchAt(t, a, b)
    return [p.x, p.y, p.z]
  }

  test('a throw leaves the thrower and reaches the catcher', () => {
    expect(catchAt(0, a, b)).toMatchObject({ x: 0, z: 0.3, fromA: true })
    expect(catchAt(1.1, a, b)).toMatchObject({ x: 8, fromA: true })
  })

  test.fails('the frisbee never jumps between frames, handovers included (Phase 3: one release and catch height)', () => {
    expect(pop(at, 0, 5.2).size).toBeLessThan(SMOOTH)
  })
})

describe('a thrown arc', () => {
  test('leaves from its start and lands on its end exactly', () => {
    const [from, to] = [{ x: 0, y: 1, z: 0 }, { x: 10, y: 1.2, z: 2 }]
    expect(flight(from, to, 2, 1, 0)).toMatchObject(from)
    const end = flight(from, to, 2, 1, 1)
    expect(end.x).toBeCloseTo(to.x)
    expect(end.y).toBeCloseTo(to.y)
    expect(end.z).toBeCloseTo(to.z)
  })
})

describe('a baked flight', () => {
  const f = bakeFlight({ from: { x: 3.5, y: 0.6, z: 3.9 }, to: { x: -2.5, y: 0, z: -2.5 }, apex: 4, gravity: 60, lean: 0.6, spin: 9, bounce: 0.3 })
  const at = (t: number) => {
    const out = new Array<number>(7)
    sampleFlight(f, t, out)
    return out
  }

  test('is continuous, and holds its last pose once it has settled', () => {
    expect(pop((t) => at(t).slice(0, 3), 0, f.duration).size).toBeLessThan(SMOOTH)
    const [settled, later] = [at(f.duration), at(f.duration + 1)]
    settled.forEach((v, i) => expect(later[i]!).toBe(v))
  })
})

describe('facing', () => {
  test('a second look turns on from wherever the first had got to, without a jump', () => {
    const facings = new Facings({ rate: Math.PI * 4, hold: 0.5 })
    facings.look(1, 0, Math.PI / 2, 0)
    // Re-aimed mid-turn, the other way.
    facings.look(1, 0, -Math.PI / 2, 0.06)
    expect(pop((t) => [facings.heading(1, 0, t)], 0, 2).size).toBeLessThan(SMOOTH)
  })
})

describe('Bun', () => {
  const STEP = 1 / 2000
  /**
   * A rabbit hopping about for `seconds`: its heading and pose at each step. The hopper keeps a plan, so
   * it can't be bisected; it's stepped at 2 kHz instead, where a smooth pose moves under 0.02 a step.
   */
  function live(seconds: number) {
    const rabbit = new Rabbit(toonLook(), { quality: 'low', ink: 0 })
    let pose: RabbitPose = idlePose(0)
    const apply = rabbit.apply.bind(rabbit)
    rabbit.apply = (p: RabbitPose) => {
      pose = p
      apply(p)
    }
    const hopper = new Hopper(rabbit, { x: 0, z: 0 }, { allowed: () => true, rolls: { rng: seedRng(7) } })
    const frames: { heading: number; pose: number[] }[] = []
    for (let t = 0; t < seconds; t += STEP) {
      hopper.update(t)
      frames.push({ heading: rabbit.object.rotation.y, pose: [...channels(pose), pose.headYaw] })
    }
    return frames
  }
  const frames = live(12)
  const worst = (pick: (f: (typeof frames)[number]) => number[]) =>
    Math.max(...frames.slice(1).map((f, i) => Math.max(...pick(f).map((v, j) => Math.abs(v - pick(frames[i]!)[j]!)))))

  test('hops at all in twelve seconds', () => {
    expect(new Set(frames.map((f) => f.heading.toFixed(3))).size).toBeGreaterThan(1)
  })

  test.fails('turns to a new heading rather than snapping to it (Phase 3: ease the heading through the crouch)', () => {
    expect(worst((f) => [f.heading])).toBeLessThan(0.02)
  })

  test.fails('never pops between sitting and hopping (Phase 3: blend idle into the hop, and the chain cut)', () => {
    expect(worst((f) => f.pose)).toBeLessThan(0.02)
  })
})
