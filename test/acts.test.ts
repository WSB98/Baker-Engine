import { describe, expect, test } from 'vitest'
import { ACTS } from '../src/art/cast'
import { SHUT_EYES_BIT } from '../src/art/face'
import { DETAILS, figurePieces, template, trianglesOf, type FigurePlan } from '../src/art/figure'
import { actPoseOf } from '../src/art/limbs'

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
    // Radians, from what the acts before these use: an elbow never bends backward, a knee only folds.
    const RANGE = { raise: [-0.4, 2.7], elbow: [0, 2.6], turnIn: [-0.65, 0.6], bend: [-0.15, 0.4], lean: [-0.1, 0.1], knees: [0, 1.3], legs: [0, 1.8] } as const
    const within = (v: number, [lo, hi]: readonly [number, number], label: string) => {
      expect(v, label).toBeGreaterThanOrEqual(lo)
      expect(v, label).toBeLessThanOrEqual(hi)
    }
    ACTS.forEach((name, act) => {
      for (const beat of [0, 1.3, -40]) {
        for (let t = 0; t <= 12; t += 0.02) {
          const p = actPoseOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act, beat, hip: 0.86 }, t)
          const label = `${name} at ${t.toFixed(2)} s, beat ${beat}`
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
    expect(ACTS.slice(18)).toEqual(['reel', 'juggle', 'tumble'])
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
