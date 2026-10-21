import { describe, expect, test } from 'vitest'
import { idlePose, Rabbit, toonLook, type RabbitPose } from '../src/art'
import { seedRng } from '../src/kernel'
import { chainSeconds, ellipseLoop, Facings, flight, hopChain, hopPose, Route } from '../src/nav'
import { bakeFlight, sampleFlight } from '../src/physics'
import { canopySway, catchAt, leafFall } from '../src/scenes/central-park'
import { BackdropClock } from '../src/world/backdrop'
import { member } from '../src/world/crowd'
import { Hopper } from '../src/world/hopper'
import { walk } from '../src/world/spawner'

/**
 * Seams and pops: every animation cycle checked for discontinuities. A loop must end where it starts,
 * a handover must start where the last motion ended, and a one-shot must end at rest.
 *
 * A pop is told from fast motion by bisection: within each 144 Hz frame, keep halving toward the
 * bigger change. A smooth curve's change shrinks with the interval; a jump stays the size of the jump.
 *
 * Five of these began as known defects (Churn's docs/research/visual-performance-pass.md) recorded with
 * `test.fails`, and became plain tests when Phase 3 fixed them: the hop chain's cut, route corners, the
 * frisbee's handover, Bun's heading, and Bun between sitting and hopping. A new known defect goes in the
 * same way, as an expected failure that its fix flips.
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
/** A heading as a direction, so a whole turn (pi to -pi) isn't read as a jump. */
const direction = (heading: number): number[] => [Math.sin(heading), Math.cos(heading)]

describe('a hop', () => {
  const seconds = 0.5

  test('loops seamlessly: the pose at the end of a hop is the pose at its start', () => {
    const [a, b] = [channels(hopPose(0)), channels(hopPose(1 - 1e-9))]
    a.forEach((v, i) => expect(b[i]!).toBeCloseTo(v, 3))
  })

  test('never pops within one hop', () => {
    expect(pop((t) => channels(hopPose(t / seconds)), 0, seconds).size).toBeLessThan(SMOOTH)
  })

  test('knows how long a run takes: done exactly then', () => {
    for (const count of [1, 2, 3, 5]) {
      const end = chainSeconds(count, seconds)
      expect(hopChain(end - 1e-6, count, seconds).done).toBe(false)
      expect(hopChain(end + 1e-6, count, seconds).done).toBe(true)
    }
  })

  test('runs hop into hop without popping: each settle crossfades into the next crouch', () => {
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

  test('an ellipse turns continuously, across the wrap too', () => {
    // A 32-gon's corners are 11.25 degrees each; drawn as the curve it stands for, it never snaps.
    expect(pop((t) => direction(loop.at(t * 1.4).heading), 0, loop.length / 1.4 + 1).size).toBeLessThan(SMOOTH)
  })

  test('a path turns through each corner rather than snapping at it, and runs straight between', () => {
    const path = new Route([{ x: 0, z: 0 }, { x: 0, z: 10 }, { x: 10, z: 10 }, { x: 10, z: 0 }])
    expect(pop((t) => direction(path.at(t * 1.4).heading), 0, path.length / 1.4).size).toBeLessThan(SMOOTH)
    // A metre either side of the corner it is turning; outside that, it faces along its leg.
    expect(path.at(5).heading).toBe(0)
    expect(path.at(10).heading).toBeCloseTo(Math.PI / 4)
    expect(path.at(15).heading).toBeCloseTo(Math.PI / 2)
    // The ends of an open path have no corner to turn.
    expect(path.at(0).heading).toBe(0)
  })
})

describe('a passer-by', () => {
  test('grows in at the gate and shrinks out at the other, without a jump', () => {
    const route = new Route([{ x: 0, z: 0 }, { x: 20, z: 0 }])
    const body = member([0, 0, 0, 0])
    const w = { body, route, speed: 1.4, start: 0, size: 1.02 }
    const scale = (t: number) => (walk(w, t), [body.scale])
    expect(scale(0)[0]).toBe(0)
    expect(scale(10)[0]).toBe(1.02)
    expect(scale(20 / 1.4)[0]).toBeCloseTo(0)
    expect(pop(scale, 0, 20 / 1.4).size).toBeLessThan(SMOOTH)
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

  test('the frisbee never jumps, handovers included: it leaves from where the catch held it', () => {
    expect(pop(at, 0, 5.2).size).toBeLessThan(SMOOTH)
  })
})

describe('the great tree', () => {
  test('stands still and whole when it has never been shaken, or long after', () => {
    for (const u of [Infinity, -Infinity, -1, 2.4, 1e9]) expect(canopySway(u)).toEqual([0, 0])
  })

  test('rings down from a shake without a jump, and ends still', () => {
    expect(pop((t) => canopySway(t), 0.001, 3).size).toBeLessThan(SMOOTH)
    const [x, z] = canopySway(2.4 - 1e-6)
    expect(Math.abs(x) + Math.abs(z)).toBeLessThan(0.001)
  })
})

describe('a falling leaf', () => {
  test('is a metre down in 0.6 s, and slows to a flutter without braking all at once', () => {
    expect(leafFall(0)).toBe(0)
    expect(leafFall(0.6)).toBeCloseTo(1, 1)
    // Its speed, as a curve of time, has no jumps.
    const speed = (t: number) => [(leafFall(t + 1e-4) - leafFall(t)) / 1e-4]
    expect(pop(speed, 0, 4).size).toBeLessThan(SMOOTH)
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
  const STEP = 1 / 4000
  /**
   * A rabbit hopping about for `seconds`: its heading and pose at each step. The hopper keeps a plan, so
   * it can't be bisected; it's stepped at 4 kHz instead, where a smooth pose moves under 0.01 a step.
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

  test('turns to a new heading in the crouch rather than snapping to it', () => {
    // Half a turn in the 0.12 s crouch is the fastest it turns: under 0.01 a step.
    expect(worst((f) => direction(f.heading))).toBeLessThan(0.03)
  })

  test('never pops between sitting and hopping: idle life fades into the hop and back', () => {
    expect(worst((f) => f.pose)).toBeLessThan(0.02)
  })

  test('told to sit, lands the run it is on, then stays put', () => {
    const rabbit = new Rabbit(toonLook(), { quality: 'low', ink: 0 })
    const hopper = new Hopper(rabbit, { x: 0, z: 0 }, { allowed: () => true, rolls: { rng: seedRng(3) } })
    // Find a moment mid-run.
    let t = 0
    let last = rabbit.object.position.clone()
    for (; t < 30; t += STEP * 20) {
      hopper.update(t)
      if (rabbit.object.position.distanceTo(last) > 0) break
      last = rabbit.object.position.clone()
    }
    hopper.sit(true)
    const rests = t + hopper.restsIn(t)
    for (; t < rests; t += STEP * 20) hopper.update(t)
    hopper.update(rests)
    const at = rabbit.object.position.clone()
    for (let u = rests; u < rests + 10; u += 0.05) hopper.update(u)
    expect(rabbit.object.position.distanceTo(at)).toBe(0)
  })
})

describe('a backdrop going still', () => {
  test('runs on for the time it was given, then stops', () => {
    const clock = new BackdropClock()
    // Steps under a tenth of a second: longer gaps count as a tenth.
    for (let t = 0; t <= 1; t += 0.05) clock.advance(t)
    const still = clock.now
    clock.liveliness = 'still'
    clock.settle(0.25)
    expect(clock.settling).toBe(true)
    for (let t = 1.05; t <= 2; t += 0.05) clock.advance(t)
    expect(clock.now).toBeCloseTo(still + 0.25)
    expect(clock.settling).toBe(false)
  })
})
