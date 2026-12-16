import { describe, expect, test } from 'vitest'
import { capeMotion, CAPE_AXIS_Z, CAPE_VERTEX } from '../src/art/cape'
import { bake, BODY, BONE, BUILD, figurePieces, JOINT, template, type Build, type Ring, type Template } from '../src/art/figure'
import { CLOTH_VERTEX, HEM_STIFFNESS, hemPieces, hemSag, pushHem, type HemStiffness } from '../src/art/hem'
import { frameOf, limbsOf, type Gait, type Vec3 } from '../src/art/limbs'

/**
 * Hems (`hem.ts`): skirts and robes swung clear of the legs as they stride. Measured as the eye sees
 * it: each vertex of the drawn legs, posed as the cast poses them, against the hem's own triangles,
 * and counted only past what the same vertex shows standing (a leg's top sits outside a skirt at the
 * hips today, inside the body).
 */

const [, HIPS, WAIST] = BODY.torso as readonly Ring[]
const over = (r: Ring, by: number): Ring => ({ ...r, rx: r.rx + by, rz: r.rz + by })
/** Ensonya's garments (`life/clothes.ts`) at the time of writing. */
const GARMENTS: Record<string, { readonly rings: Ring[]; readonly stiffness: HemStiffness }> = {
  robe: { rings: [{ y: 0.05, rx: 0.3, rz: 0.27 }, { y: 0.62, rx: 0.22, rz: 0.18 }, over(WAIST!, 0.008)], stiffness: 'cloth' },
  skirt: { rings: [{ y: 0.42, rx: 0.24, rz: 0.2 }, over(HIPS!, 0.012), over(WAIST!, 0.006)], stiffness: 'cloth' },
  tunic: { rings: [{ y: 0.7, rx: HIPS!.rx + 0.03, rz: HIPS!.rz + 0.024 }, over(HIPS!, 0.016), over(WAIST!, 0.018)], stiffness: 'cloth' },
  mail: { rings: [{ y: 0.6, rx: HIPS!.rx + 0.04, rz: HIPS!.rz + 0.032 }, over(HIPS!, 0.018), over(WAIST!, 0.032)], stiffness: 'metal' },
}
const LEVELS = { street: { sides: 8, bands: 4 }, local: { sides: 5, bands: 1 } } as const
type Level = keyof typeof LEVELS

const hemOf = (name: string, level: Level) => {
  const g = GARMENTS[name]!
  const { sides, bands } = LEVELS[level]
  return {
    t: template(hemPieces({ rings: g.rings, sides, bands, colour: 'shirt', stiffness: g.stiffness })),
    cloth: { hang: g.rings[g.rings.length - 1]!.y, sag: hemSag({ sides }), stiffness: g.stiffness },
  }
}
const gaitOf = (phase: number, stride: number, act = 0): Gait => ({ phase, stride, armR: 0, armL: 0, turn: 0, act, beat: 1.3, hip: JOINT.hip })
const motionOf = (g: Gait, time: number) => capeMotion({ x: time * 1.2, z: 0, heading: 0, phase: g.phase, stride: g.stride, beat: g.beat, cloth: [-1, -9, 0, 0] }, time, [0, 1, 0, 0])

/** A hem's vertices where the cast draws them for a pose. */
function posed(t: Template, cloth: ReturnType<typeof hemOf>['cloth'], g: Gait, time: number): Vec3[] {
  const limbs = limbsOf(g, frameOf(BUILD), time)
  const motion = motionOf(g, time)
  const out: Vec3[] = []
  for (let i = 0; i < t.bone.length; i++) {
    const q: Vec3 = [t.position[i * 3]!, t.position[i * 3 + 1]!, t.position[i * 3 + 2]!]
    const n: Vec3 = [t.normal[i * 3]!, t.normal[i * 3 + 1]!, t.normal[i * 3 + 2]!]
    out.push(pushHem(q, n, t.bend[i * 3 + 1]!, cloth, limbs, g.hip, motion))
  }
  return out
}

/** The drawn legs' vertices posed as the cast poses them: the knee's bend, then the hip's swing. */
function legVertices(level: Level, g: Gait): Vec3[] {
  const legs = template(figurePieces({}, level).filter((p) => p.bone === BONE.legR || p.bone === BONE.legL))
  const swing = Math.sin(g.phase) * g.stride
  const c = Math.cos(g.phase + 0.35)
  const turn = (y: number, z: number, a: number, at: number): [number, number] => [(y - at) * Math.cos(a) - z * Math.sin(a) + at, (y - at) * Math.sin(a) + z * Math.cos(a)]
  const out: Vec3[] = []
  for (let i = 0; i < legs.bone.length; i++) {
    const right = legs.bone[i] === BONE.legR
    const u = Math.max(0, right ? -c : c)
    let y = legs.position[i * 3 + 1]!
    let z = legs.position[i * 3 + 2]!
    ;[y, z] = turn(y, z, 1.8 * g.stride * u * Math.sqrt(u) * legs.bend[i * 3 + 1]!, JOINT.knee)
    ;[y, z] = turn(y, z, right ? swing : -swing, JOINT.hip)
    out.push([legs.position[i * 3]!, y, z])
  }
  return out
}

/** How far a point is outside the hem, along the level line from the body's middle (null where no cloth is). */
function outside(p: Vec3, hem: readonly Vec3[], index: Uint32Array): number | null {
  const far = Math.hypot(p[0], p[2] - CAPE_AXIS_Z) || 1e-6
  const o: Vec3 = [0, p[1], CAPE_AXIS_Z]
  const d: Vec3 = [p[0] / far, 0, (p[2] - CAPE_AXIS_Z) / far]
  let hit = Infinity
  for (let i = 0; i < index.length; i += 3) {
    const a = hem[index[i]!]!
    const e1 = [hem[index[i + 1]!]![0] - a[0], hem[index[i + 1]!]![1] - a[1], hem[index[i + 1]!]![2] - a[2]]
    const e2 = [hem[index[i + 2]!]![0] - a[0], hem[index[i + 2]!]![1] - a[1], hem[index[i + 2]!]![2] - a[2]]
    const pv = [d[1] * e2[2]! - d[2] * e2[1]!, d[2] * e2[0]! - d[0] * e2[2]!, d[0] * e2[1]! - d[1] * e2[0]!]
    const det = e1[0]! * pv[0]! + e1[1]! * pv[1]! + e1[2]! * pv[2]!
    if (Math.abs(det) < 1e-12) continue
    const tv = [o[0] - a[0], o[1] - a[1], o[2] - a[2]]
    const u = (tv[0]! * pv[0]! + tv[1]! * pv[1]! + tv[2]! * pv[2]!) / det
    if (u < 0 || u > 1) continue
    const qv = [tv[1]! * e1[2]! - tv[2]! * e1[1]!, tv[2]! * e1[0]! - tv[0]! * e1[2]!, tv[0]! * e1[1]! - tv[1]! * e1[0]!]
    const v = (d[0] * qv[0]! + d[1] * qv[1]! + d[2] * qv[2]!) / det
    if (v < 0 || u + v > 1) continue
    const t = (e2[0]! * qv[0]! + e2[1]! * qv[1]! + e2[2]! * qv[2]!) / det
    if (t > 0) hit = Math.min(hit, t)
  }
  return hit === Infinity ? null : far - hit
}

/** The share of drawn leg vertices more than 5 mm further outside the hem than standing, and the most, over a stride. */
function through(name: string, level: Level, stride: number, phases = 32): { readonly share: number; readonly most: number } {
  const { t, cloth } = hemOf(name, level)
  const still = posed(t, cloth, gaitOf(0, 0), 0)
  const standing = legVertices(level, gaitOf(0, 0)).map((p) => Math.max(0, outside(p, still, t.index) ?? 0))
  let count = 0
  let samples = 0
  let most = 0
  for (let k = 0; k < phases; k++) {
    const g = gaitOf((k / phases) * Math.PI * 2, stride)
    const hem = posed(t, cloth, g, k * 0.05)
    legVertices(level, g).forEach((p, i) => {
      const out = outside(p, hem, t.index)
      if (out === null) return
      samples++
      const past = out - standing[i]!
      if (past > 0.005) count++
      most = Math.max(most, past)
    })
  }
  return { share: count / samples, most }
}

describe('hems', () => {
  test('a hem is a loft on the hem bone with its place, stiffness and hang', () => {
    const [outside, ...rest] = hemPieces({ rings: GARMENTS.robe!.rings, sides: 8, bands: 4, colour: 'shirt', stiffness: 'leather' })
    expect(rest).toHaveLength(0)
    expect(outside!.bone).toBe(BONE.hem)
    expect(outside!.pivot).toEqual([WAIST!.y, hemSag({ sides: 8 })])
    const uv = outside!.geometry.attributes.uv!
    const stiff = outside!.geometry.attributes.stiff!
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getY(i)).toBeGreaterThanOrEqual(0)
      expect(uv.getY(i)).toBeLessThanOrEqual(1)
      expect(stiff.getX(i)).toBe(HEM_STIFFNESS.leather.index)
    }
    // An arc's inside shows as it swings: lined by default, as a cape is.
    expect(hemPieces({ rings: GARMENTS.robe!.rings, arc: [-0.2, 0.2], sides: 4, bands: 2, colour: 'shirt', stiffness: 'cloth' })).toHaveLength(2)
    expect(hemSag({ sides: 8 })).toBeCloseTo(1 / Math.cos(Math.PI / 8) - 1, 6)
  })

  test('bake gives a hem vertex its frame: sag, hang and leg line; stiffness and girth', () => {
    const b: Build = { ...BUILD, legs: 1.1, girth: 1.2 }
    const t = template(hemPieces({ rings: GARMENTS.skirt!.rings, sides: 5, bands: 1, colour: 'shirt', stiffness: 'metal' }))
    const g = bake([t], b, { skin: [1, 1, 1], hair: [1, 1, 1], shirt: [1, 0, 0], legs: [1, 1, 1], shoes: [1, 1, 1], horn: [1, 1, 1], eye: [1, 1, 1], white: [1, 1, 1], lip: [1, 1, 1], accent: [1, 1, 1], metal: [1, 1, 1] })
    const pivot = g.attributes.aPivot!
    const print = g.attributes.aPrint!
    expect(g.attributes.aBone!.getX(0)).toBe(BONE.hem)
    expect(pivot.getX(0)).toBeCloseTo(hemSag({ sides: 5 }), 6)
    expect(pivot.getY(0)).toBeCloseTo(JOINT.hip * b.legs + (WAIST!.y - JOINT.hip) * b.torso, 5)
    expect(print.getX(0)).toBe(HEM_STIFFNESS.metal.index)
    expect(print.getY(0)).toBeCloseTo(b.girth, 6)
  })

  test('the cloth hook is the cape hook and the hem after it', () => {
    expect(CLOTH_VERTEX.head!.startsWith(CAPE_VERTEX.head!)).toBe(true)
    expect(CLOTH_VERTEX.body!.startsWith(CAPE_VERTEX.body!)).toBe(true)
    expect(CLOTH_VERTEX.body).toContain('if (bone == 10 && gait.w < 0.5) {')
  })

  test('standing still, a hem hangs as it was made', () => {
    for (const name of Object.keys(GARMENTS))
      for (const level of Object.keys(LEVELS) as Level[]) {
        const { t, cloth } = hemOf(name, level)
        const hem = posed(t, cloth, gaitOf(0, 0), 0)
        hem.forEach((p, i) => {
          for (let k = 0; k < 3; k++) expect(p[k]!, `${name} ${level} vertex ${i}`).toBeCloseTo(t.position[i * 3 + k]!, 6)
        })
      }
  })

  // Measured 2026-12-15. At a walk (a stride of 0.3) a robe lets through 0.2% of the drawn legs' vertices
  // at the street level and 0.8% at the local level, none past 1.3 cm: the trailing sole's back edge.
  // At a run (0.6) the trailing shin kicks past the 0.45 radians a cloth hem swings at most (decision 2
  // of Ensonya's cloth phase 2 note): 4.4% of the street level's, 10.8% of the local level's.
  test('walking, the legs stay in a skirt, a tunic and mail', () => {
    for (const name of ['skirt', 'tunic', 'mail'])
      for (const level of Object.keys(LEVELS) as Level[])
        for (const stride of [0.3, 0.6]) {
          const { share, most } = through(name, level, stride)
          expect(share, `${name} ${level} ${stride}`).toBeLessThan(0.01)
          expect(most, `${name} ${level} ${stride}`).toBeLessThan(0.012)
        }
  })

  test('walking, the legs stay in a robe but for a sole at a walk and the trailing kick at a run', () => {
    for (const level of Object.keys(LEVELS) as Level[]) {
      const walk = through('robe', level, 0.3)
      expect(walk.share, level).toBeLessThan(0.01)
      expect(walk.most, level).toBeLessThan(0.015)
    }
    expect(through('robe', 'street', 0.6).share).toBeLessThan(0.05)
    expect(through('robe', 'local', 0.6).share).toBeLessThan(0.12)
  })

  test('a hem moves smoothly at a walk: its movement changes by under 4 cm a frame at 60 a second', () => {
    for (const name of ['robe', 'skirt', 'tunic']) {
      const { t, cloth } = hemOf(name, 'street')
      let a: Vec3[] | null = null
      let b: Vec3[] | null = null
      let most = 0
      for (let f = 0; f < 180; f++) {
        const time = f / 60
        const c = posed(t, cloth, gaitOf(time * Math.PI * 1.8, 0.3), time)
        if (a && b) c.forEach((p, i) => (most = Math.max(most, Math.hypot(p[0] - 2 * b![i]![0] + a![i]![0], p[1] - 2 * b![i]![1] + a![i]![1], p[2] - 2 * b![i]![2] + a![i]![2]))))
        a = b
        b = c
      }
      expect(most, name).toBeLessThan(0.04)
    }
  })

  test('a hem swings on after its wearer stops, and settles under 1 cm within 2 s', () => {
    const { t, cloth } = hemOf('robe', 'street')
    const limbs = limbsOf(gaitOf(0, 0), frameOf(BUILD), 0)
    // Stopped from 1.4 m a second forward at time 0: the cape's ring (`capeMotion`), a share of it.
    const at = (time: number) => {
      const motion = capeMotion({ x: 0, z: 0, heading: 0, phase: 0, stride: 0, beat: 1.3, cloth: [-1, 0, -1.4, 0] }, time, [0, 1, 0, 0])
      let most = 0
      for (let i = 0; i < t.bone.length; i++) {
        const q: Vec3 = [t.position[i * 3]!, t.position[i * 3 + 1]!, t.position[i * 3 + 2]!]
        const p = pushHem(q, [t.normal[i * 3]!, t.normal[i * 3 + 1]!, t.normal[i * 3 + 2]!], t.bend[i * 3 + 1]!, cloth, limbs, JOINT.hip, motion)
        most = Math.max(most, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]))
      }
      return most
    }
    expect(at(0.3)).toBeGreaterThan(0.02)
    expect(at(2)).toBeLessThan(0.01)
  })

  test('sitting, a robe lifts with the thighs to its most, a lap, and no further', () => {
    const { t, cloth } = hemOf('robe', 'street')
    const sit = posed(t, cloth, gaitOf(0, 0, 8), 0)
    // The front of the hem, lifted forward by the cloth's most swing about the waist: no more.
    const reach = (WAIST!.y - 0.05) * Math.sin(HEM_STIFFNESS.cloth.most)
    let front = 0
    sit.forEach((p, i) => {
      if (t.position[i * 3 + 2]! > 0.25) front = Math.max(front, p[2] - t.position[i * 3 + 2]!)
    })
    expect(front).toBeGreaterThan(0.25)
    expect(front).toBeLessThan(reach + 0.05)
    // The skirt over a seated figure's level thighs is laid over them, not pushed down their length.
    const tunic = hemOf('tunic', 'street')
    const lap = posed(tunic.t, tunic.cloth, gaitOf(0, 0, 8), 0)
    lap.forEach((p, i) => expect(Math.hypot(p[0] - tunic.t.position[i * 3]!, p[2] - tunic.t.position[i * 3 + 2]!), `${i}`).toBeLessThan(0.2))
  })
})
