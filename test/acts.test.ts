import { describe, expect, test } from 'vitest'
import { ACTS } from '../src/art/cast'
import { SHUT_EYES_BIT } from '../src/art/face'
import { BUILD, DETAILS, figurePieces, template, trianglesOf, type FigurePlan } from '../src/art/figure'
import { HandClips, packHand, REACH } from '../src/art/hands'
import { ACT_FADE, actPoseOf, frameOf, LIMB, limbsOf, RISE_SEAT, RISE_SECONDS, type ActFade, type ActPose } from '../src/art/limbs'

const HUMAN: FigurePlan = { ears: 'round' }

describe("a portrait's idle acts (Ensonya's ruler cameo, 2026-12-15)", () => {
  test('scratch and sneeze are appended: every act a game stored keeps its index', () => {
    expect(ACTS.slice(0, 11)).toEqual(['none', 'idle', 'hammer', 'carry', 'pray', 'read', 'hoe', 'look', 'sit', 'lean', 'talk'])
    expect(ACTS.indexOf('scratch')).toBe(11)
    expect(ACTS.indexOf('sneeze')).toBe(12)
  })

  test('shut eyes are the portrait only, shown under their own bit, which fits the shown byte', () => {
    expect(SHUT_EYES_BIT).toBeLessThan(256)
    for (const d of DETAILS) {
      const shut = figurePieces(HUMAN, d).filter((p) => p.shown === SHUT_EYES_BIT)
      // A lid for each eye.
      expect(shut.length, d).toBe(d === 'portrait' ? 2 : 0)
    }
    const t = template(figurePieces(HUMAN, 'portrait'))
    const shutVertices = t.shown.filter((s) => s === SHUT_EYES_BIT).length
    expect(shutVertices).toBeGreaterThan(0)
    // The lids cost 24 triangles of a game's portrait budget (Ensonya's 4,000, a dressed dwarf 6 under
    // it), and none is drawn while the eyes are open.
    const lids = figurePieces(HUMAN, 'portrait').filter((p) => p.shown === SHUT_EYES_BIT)
    expect(trianglesOf(template(lids))).toBeLessThanOrEqual(24)
    expect(trianglesOf(t)).toBeLessThan(3000)
  })
})

describe("a battle's acts (Ensonya's step 6, 2026-12-15)", () => {
  test('thrust, shoot, cast, fall and guard are appended after sneeze', () => {
    expect(ACTS.slice(0, 13)).toEqual(['none', 'idle', 'hammer', 'carry', 'pray', 'read', 'hoe', 'look', 'sit', 'lean', 'talk', 'scratch', 'sneeze'])
    expect(ACTS.slice(13, 18)).toEqual(['thrust', 'shoot', 'cast', 'fall', 'guard'])
  })

  test('reel is appended after guard, and settles back into the guard by 0.62 s', () => {
    expect(ACTS[18]).toBe('reel')
    const at = (act: number, t: number) => actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act, beat: -5, hip: 0.86 }, t)
    const reel = ACTS.indexOf('reel')
    // Jolted back at the blow: leaning back where the guard leans in.
    expect(at(reel, 5.12).bend).toBeLessThan(0)
    // Then the guard's arms and lean again (the guard's own sway aside).
    const held = at(reel, 5.7)
    const guard = at(ACTS.indexOf('guard'), 5.7)
    for (const k of ['raiseR', 'raiseL', 'elbowR', 'elbowL', 'inR', 'inL', 'knees'] as const) expect(held[k], k).toBeCloseTo(guard[k], 6)
    expect(Math.abs(held.bend - guard.bend)).toBeLessThan(0.02)
  })

  test("every act keeps each joint within its range, over 12 s and from any beat", () => {
    // Radians, from what the acts before these use: an elbow never bends backward, a knee only folds,
    // as far as a right angle (a rider's, 2026-12-17) and a little past.
    const STANDING = { raise: [-0.4, 2.7], elbow: [0, 2.6], turnIn: [-0.65, 0.6], bend: [-0.15, 0.4], lean: [-0.1, 0.1], knees: [0, 1.6], legs: [0, 1.8] } as const
    // Getting up from the ground (rise) folds further than any act on the feet: the knees to about
    // 135 degrees, and the hips' fold (legs and bend together) to 2.7, where a body curls its back too
    // and the cast bends at the hips alone.
    const FOLDED = { ...STANDING, bend: [-0.15, 2.1], knees: [0, 2.4] } as const
    const FOLD = [-0.15, 2.7] as const
    // Out-of-range values are gathered and checked once: an `expect` for each of half a million
    // samples took 2.4 s alone, over the 5 s timeout on a machine shared with other sessions' runs.
    const outside: string[] = []
    const within = (v: number, [lo, hi]: readonly [number, number], label: string) => {
      if (!(v >= lo && v <= hi)) outside.push(`${label} ${v.toFixed(3)} outside ${lo} to ${hi}`)
    }
    ACTS.forEach((name, act) => {
      for (const beat of [0, 1.3, -40]) {
        for (let t = 0; t <= 12; t += 0.02) {
          const p = actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act, beat, hip: 0.86 }, t)
          const label = `${name} at ${t.toFixed(2)} s, beat ${beat}`
          const RANGE = name === 'rise' ? FOLDED : STANDING
          within(p.legs + p.bend, FOLD, `${label}: the hips' fold`)
          for (const v of [p.raiseR, p.raiseL]) within(v, RANGE.raise, `${label}: raise`)
          for (const v of [p.elbowR, p.elbowL]) within(v, RANGE.elbow, `${label}: elbow`)
          for (const v of [p.inR, p.inL]) within(v, RANGE.turnIn, `${label}: turn in`)
          within(p.bend, RANGE.bend, `${label}: bend`)
          within(p.lean, RANGE.lean, `${label}: lean`)
          within(p.knees, RANGE.knees, `${label}: knees`)
          within(p.legs, RANGE.legs, `${label}: legs`)
        }
      }
    })
    expect(outside.slice(0, 10)).toEqual([])
  })

  test('each thrust is high or low, and the fallen lie in more than one way (2026-12-17)', () => {
    const at = (act: number, beat: number, t: number) => actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act, beat, hip: 0.86 }, t)
    // One fighter's thrusts over 8 s: the arm's height at each drive, to 0.05 rad.
    const thrust = ACTS.indexOf('thrust')
    const peaks: number[] = []
    let last = 0
    for (let t = 0; t <= 8; t += 0.01) {
      const r = at(thrust, 2.3, t).raiseR
      if (r < last && last > 1.1 && !peaks.some((p) => Math.abs(p - last) < 0.05)) peaks.push(last)
      last = r
    }
    expect(peaks.length).toBeGreaterThanOrEqual(3)
    // Lying, by the moment each fell: an arm flung out to either side, knees drawn up or the legs out.
    const fall = ACTS.indexOf('fall')
    const ways = new Set<string>()
    for (let i = 0; i < 12; i++) {
      const beat = -3.1 * i
      const p = at(fall, beat, 2 - beat)
      ways.add(`${p.inR < 0 ? 'right' : 'left'} out, ${p.knees > 0.5 ? 'knees up' : 'legs out'}`)
    }
    expect(ways.size).toBeGreaterThanOrEqual(3)
  })

  test('the fallen crumple, then lie still: from 0.9 s on the pose no longer moves', () => {
    const fall = ACTS.indexOf('fall')
    const at = (t: number) => actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: fall, beat: -5, hip: 0.86 }, t)
    expect(at(5.45).knees).toBeGreaterThan(1)
    expect(at(6)).toEqual(at(60))
  })
})

describe("a carnival's acts (Ensonya's Fey carnival, 2026-12-17)", () => {
  test('juggle and tumble are appended after reel', () => {
    expect(ACTS.slice(18, 21)).toEqual(['reel', 'juggle', 'tumble'])
  })

  test('a juggler tosses with one hand, then the other', () => {
    const at = (t: number) => actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: ACTS.indexOf('juggle'), beat: 0, hip: 0.86 }, t)
    // A quarter of a toss after it begins the right hand is up and the left at rest; half a toss on, the other way.
    const r = at(Math.PI / 14)
    const l = at((3 * Math.PI) / 14)
    expect(r.raiseR).toBeGreaterThan(r.raiseL + 0.25)
    expect(l.raiseL).toBeGreaterThan(l.raiseR + 0.25)
  })

  test('a tumbler keeps its arms up through the turn and bends its knees only on its hands', () => {
    const at = (t: number) => actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: ACTS.indexOf('tumble'), beat: 0, hip: 0.86 }, t)
    for (let t = 0; t < 6; t += 0.1) expect(at(t).raiseR).toBeCloseTo(2.6)
    expect(at(6 * 0.83).knees).toBeCloseTo(0.25)
    expect(at(6 * 0.2).knees).toBe(0)
  })
})

describe("a cart's act (Ensonya's cart race, 2026-12-17)", () => {
  const RIDE = ACTS.indexOf('ride')
  const still = (act: number, hands: readonly number[] = [0, 0, 0, 0]) => ({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act, beat: 0, hip: 0.86, hands, reach: REACH })
  const along = (c: { readonly a: readonly number[]; readonly b: readonly number[] }) => {
    const d = [c.b[0]! - c.a[0]!, c.b[1]! - c.a[1]!, c.b[2]! - c.a[2]!]
    const n = Math.hypot(d[0]!, d[1]!, d[2]!)
    return d.map((v) => v / n)
  }

  test('ride is appended after tumble', () => {
    expect(RIDE).toBe(21)
    expect(ACTS.slice(20, 22)).toEqual(['tumble', 'ride'])
  })

  test('seated: the thighs level and forward, the knees at a right angle, the shins straight down', () => {
    const f = frameOf(BUILD)
    for (const t of [0, 1.7, 9.3]) {
      const { capsules } = limbsOf(still(RIDE), f, t)
      for (const [thigh, shin] of [
        [LIMB.thighR, LIMB.shinR],
        [LIMB.thighL, LIMB.shinL],
      ] as const) {
        const up = along(capsules[thigh]!)
        const down = along(capsules[shin]!)
        // Level to within 3 degrees, pointing forward (+z).
        expect(Math.abs(up[1]!)).toBeLessThan(0.05)
        expect(up[2]!).toBeGreaterThan(0.99)
        // The knee's angle between the two: a right angle to within 3 degrees.
        expect(Math.abs(up[0]! * down[0]! + up[1]! * down[1]! + up[2]! * down[2]!)).toBeLessThan(0.05)
        expect(down[1]!).toBeLessThan(-0.99)
      }
    }
  })

  test('the arms are left free: a held thing poses them from the seat, where sitting on the ground keeps them in the lap', () => {
    const f = frameOf(BUILD)
    const clips = new HandClips(4)
    const ready = [packHand(0, 'ready', 1, 1), 0, 0, 0]
    const fist = (act: number, hands?: readonly number[]) => limbsOf(still(act, hands), f, 0, clips).capsules[LIMB.foreR]!.b
    expect(actPoseOf(still(RIDE), 0).free).toBe(1)
    const moved = (act: number) => Math.hypot(...fist(act, ready).map((v, i) => v - fist(act)[i]!))
    expect(moved(RIDE)).toBeGreaterThan(0.1)
    expect(moved(ACTS.indexOf('sit'))).toBeLessThan(0.001)
  })
})

describe("a change of act eases in (Ensonya's sports match, 2026-12-17)", () => {
  const pose = (act: number, beat: number, t: number, was: ActFade | null = null) =>
    actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act, beat, hip: 0.86, was }, t)

  test(`every pair of acts goes from the old pose to the new over ${ACT_FADE} s, each joint between the two`, () => {
    const off: string[] = []
    const T = 7.3
    ACTS.forEach((_, from) =>
      ACTS.forEach((__, to) => {
        // The old act on its own clock (struck or fallen a second before), the new one from the change.
        const was = { act: from, beat: 1 - T, since: T }
        const old = pose(from, was.beat, T)
        const label = `${ACTS[from]} to ${ACTS[to]}`
        for (const [key, v] of Object.entries(pose(to, -T, T, was))) if (Math.abs(v - old[key as keyof ActPose]) > 1e-9) off.push(`${label} at 0: ${key}`)
        for (const [key, v] of Object.entries(pose(to, -T, T + ACT_FADE, was))) {
          if (Math.abs(v - pose(to, -T, T + ACT_FADE)[key as keyof ActPose]) > 1e-9) off.push(`${label} at the end: ${key}`)
        }
        // Halfway the clocks have moved on too, so the bounds are the two poses at that time.
        const t = T + ACT_FADE / 2
        const [a, b, mid] = [pose(from, was.beat, t), pose(to, -T, t), pose(to, -T, t, was)]
        for (const key of Object.keys(mid) as (keyof ActPose)[]) {
          if (mid[key] < Math.min(a[key], b[key]) - 1e-9 || mid[key] > Math.max(a[key], b[key]) + 1e-9) off.push(`${label} halfway: ${key}`)
        }
      }),
    )
    expect(off).toEqual([])
  })

  test('without a change the pose is the act alone, at any time after the last', () => {
    const was = { act: ACTS.indexOf('fall'), beat: -3, since: 3 }
    expect(pose(1, 0, 3 + ACT_FADE + 0.01, was)).toEqual(pose(1, 0, 3 + ACT_FADE + 0.01))
    expect(pose(1, 0, 20, null)).toEqual(pose(1, 0, 20))
  })
})

describe("getting up (Ensonya's sports match, 2026-12-17)", () => {
  const RISE = ACTS.indexOf('rise')
  const at = (act: number, t: number, armR = 0) => actPoseOf({ phase: 0, stride: 0, armR, armL: 0, turn: 0, act, beat: 0, hip: 0.86 }, t)

  test('rise is appended after ride', () => {
    expect(RISE).toBe(22)
    expect(ACTS.slice(21)).toEqual(['ride', 'rise'])
  })

  test('it starts flat on the back, as the fallen lie, and ends as one standing, the arms free', () => {
    const first = at(RISE, 0)
    expect(first.lie).toBeCloseTo(Math.PI / 2, 6)
    expect(at(ACTS.indexOf('fall'), 30).lie).toBeCloseTo(Math.PI / 2, 6)
    for (const key of ['legs', 'knees', 'sink', 'bend', 'free'] as const) expect(first[key], key).toBeCloseTo(0, 6)
    // From RISE_SECONDS on it is `none` exactly, so going on to it has nothing to ease.
    for (const t of [RISE_SECONDS, RISE_SECONDS + 5]) {
      const [rose, none] = [at(RISE, t, 0.3), at(0, t, 0.3)]
      for (const key of Object.keys(none) as (keyof ActPose)[]) expect(rose[key], `${key} at ${t}`).toBeCloseTo(none[key], 9)
    }
  })

  test('getting up as a person does: feet planted, the seat down while the trunk is back, the weight over the feet once it is up, nothing in the ground', () => {
    const f = frameOf(BUILD)
    const g = { phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: RISE, beat: 0, hip: 0.86 }
    const off: string[] = []
    let planted: readonly [number, number] | null = null
    for (let t = 0; t <= RISE_SECONDS + 0.001; t += 0.01) {
      const { lie } = actPoseOf(g, t)
      const limbs = limbsOf(g, f, t)
      // As the shader places a point: the hips' sink, then over backward about the feet, lifted by the back's depth.
      const world = (q: readonly number[]) =>
        [Math.cos(lie) * (q[1]! - limbs.sink) + Math.sin(lie) * q[2]! + (RISE_SEAT * lie) / (Math.PI / 2), -Math.sin(lie) * (q[1]! - limbs.sink) + Math.cos(lie) * q[2]!] as const
      const at = `${t.toFixed(2)} s`
      limbs.capsules.forEach((c, i) => {
        for (const q of [c.a, c.b]) if (world(q)[0] - c.radius < -0.03) off.push(`${at}: capsule ${i} ${(world(q)[0] - c.radius).toFixed(3)} m in the ground`)
      })
      const hips = world(limbs.capsules[LIMB.thighR]!.a)
      const shoulders = world(limbs.capsules[LIMB.armR]!.a)
      const feet = world(limbs.capsules[LIMB.shinR]!.b)
      const trunk = Math.atan2(shoulders[0] - hips[0], shoulders[1] - hips[1])
      const seat = hips[0] - RISE_SEAT
      // Once drawn in (the first 0.3 of the way), the feet stay where they planted.
      if (t >= 0.3 * RISE_SECONDS) {
        planted ??= feet
        if (Math.hypot(feet[0] - planted[0], feet[1] - planted[1]) > 0.03) off.push(`${at}: the feet moved ${Math.hypot(feet[0] - planted[0], feet[1] - planted[1]).toFixed(3)} m`)
      }
      // Lying or leaning back past 45 degrees, the seat is on the ground: no plank tipped up off it.
      if (trunk > (3 * Math.PI) / 4 && seat > 0.04) off.push(`${at}: the trunk back ${((trunk * 180) / Math.PI).toFixed(0)} degrees, the seat ${seat.toFixed(3)} m up`)
      // With the seat up, the body's middle (between hips and shoulders) is over the feet, within 30 cm.
      const middle = (hips[1] + shoulders[1]) / 2
      if (seat > 0.04 && Math.abs(middle - feet[1]) > 0.3) off.push(`${at}: the seat ${seat.toFixed(3)} m up, the weight ${(middle - feet[1]).toFixed(3)} m from the feet`)
    }
    expect(off).toEqual([])
  })
})
