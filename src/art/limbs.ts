import { BONE, deform, HAND, JOINT, type Build } from './figure'
import { gaitDrop, gaitElbow, gaitLean, gaitLeg, gaitSwing } from './gait'
import { handLayer, REACH, reachFor, type HandClips } from './hands'

const NO_HANDS = [0, 0, 0, 0] as const

/**
 * The cast's biped pose on the CPU (`cast.ts`, the vertex shader `POSE`): where a figure's shoulders,
 * elbows, hands, hips, knees and ankles are for a frame, as segments with a radius. A cape uses it two
 * ways: its simulation (`world/capes.ts`) keeps the hem off the legs, and a lab counts where an arm or
 * a leg passes through it. Every number here is the shader's, and the cape hook's rebuild of the limbs
 * (`CAPE_VERTEX`) is a third copy: `test/limbs.test.ts` runs the shader's own text in a small
 * interpreter and holds all three to the same limbs, every act, two builds.
 *
 * Space: the figure's own, before its heading and scale (a person 1.7 tall facing +z), and before the
 * walk's sink, which lowers every vertex alike and so moves nothing relative to anything else.
 */

/** What of an actor the pose reads: its gait, arms and act (`cast.ts` `Actor`). */
export interface Gait {
  readonly phase: number
  readonly stride: number
  /** Wading, 0 to 1 (`Actor.wade`); none without it. */
  readonly wade?: number
  readonly armR: number
  readonly armL: number
  readonly turn: number
  readonly act: number
  readonly beat: number
  /** The hips' height, built (`heightsOf`). */
  readonly hip: number
  /** Its hands' packs and clip starts (`Actor.hands`), and its arm frame (`Actor.reach`); none in hand without them. */
  readonly hands?: readonly number[]
  readonly reach?: readonly number[]
  /** The act it is fading from, if any (`Cast.actFadeOf`): without it, the act is posed as if it had always been. */
  readonly was?: ActFade | null
  /** Arms the game poses (`Actor.posed`); each arm without one is the act's. */
  readonly posed?: PosedArms | null
}

/** An arm as the cast poses it, radians: raised forward, turned in, bent at the elbow (`reachFor`'s answer). */
export type ArmReach = readonly [raise: number, turn: number, elbow: number]

/**
 * Arms a game poses itself, each frame, to put a hand on a point it moves (an oar's handle, a crank's
 * grip): `reachTo` works one out. Each arm given is the game's as far as the act leaves the arms free,
 * without the walk's swing or bend; a thing held in that hand still takes it over (`Hands`).
 */
export interface PosedArms {
  readonly right?: ArmReach | null
  readonly left?: ArmReach | null
}

/**
 * The cast's tenth texel for a figure's posed arms: each arm's elbow plus 1 (0 for an arm left to the
 * act, so a figure without any reads as before) and each arm's turn in. The raises ride in texel 2,
 * where `armR` and `armL` do (`raisesOf`).
 */
export function posedTexel(posed: PosedArms | null | undefined): [number, number, number, number] {
  const r = posed?.right
  const l = posed?.left
  return [r ? r[2] + 1 : 0, l ? l[2] + 1 : 0, r ? r[1] : 0, l ? l[1] : 0]
}

/** Each arm's raise as the cast's row carries it: the posed arm's, else `armR` or `armL`. */
export const raisesOf = (g: Pick<Gait, 'armR' | 'armL' | 'posed'>): [number, number] => [g.posed?.right?.[0] ?? g.armR, g.posed?.left?.[0] ?? g.armL]

/** How long a change of act takes to ease from the old pose to the new, seconds (`Cast` and the shader). */
export const ACT_FADE = 0.25

/** How long `rise` takes from lying on the back to standing, seconds: after it, a game may go on to `none` or `idle`. */
export const RISE_SECONDS = 1.2

/** How far the hips' joint is off the ground lying on the back (the back's depth): the shader's lift with `lie`, and the seat `rise` sits on, metres before the figure's scale. */
export const RISE_SEAT = 0.14

/** The act a figure had before its last change, that act's own beat, and when it changed (stage seconds). */
export interface ActFade {
  readonly act: number
  readonly beat: number
  readonly since: number
}

/** A figure's joints at rest, built (`deform`): what the pose turns. */
export interface Frame3 {
  /** Each arm's shoulder (the joint it turns about), right then left. */
  readonly shoulder: readonly [Vec3, Vec3]
  /** The elbows' height. */
  readonly elbow: number
  /** The middle of each fist at rest. */
  readonly hand: readonly [Vec3, Vec3]
  /** The hips' joint (legs turn about it), each leg's line (x), the knees' height, the ankles'. */
  readonly hip: number
  readonly legX: readonly [number, number]
  readonly knee: number
  readonly ankle: number
  /** How much broader than the reference body: limb radii scale by it. */
  readonly girth: number
}

export type Vec3 = [number, number, number]

/** A limb's piece as a capsule: its two ends and its radius. */
export interface Capsule {
  readonly a: Vec3
  readonly b: Vec3
  readonly radius: number
}

/** A posed figure: the upper body's turn about the hips, and its limbs as capsules. */
export interface Limbs {
  /** The upper body's rotation about the hips (row-major 3 by 3): bend, lean and twist. */
  readonly torso: Mat3
  /** Upper arms, forearms (to the fist's far end), thighs, shins: right then left of each. */
  readonly capsules: readonly Capsule[]
  /**
   * How far the shader lowers the whole figure after these, metres before its scale: the act's sink
   * (sitting, a crouch, a rider) and the walk's, so the planted foot stays down. The capsules are
   * before it, as the cape's hook is; a point in the world takes it off (`handAt`).
   */
  readonly sink: number
}

/** Row-major 3 by 3: m[r * 3 + c]. */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

/** Limb radii, metres, at a girth of 1: the widest ring of each (`BODY`), the fist's own half-length. */
const RADIUS = { upper: 0.05, fore: 0.04, fist: 0.05, thigh: 0.085, shin: 0.058 } as const

/** The reference body's joints, built: computed once per figure, when it is baked. */
export function frameOf(b: Build): Frame3 {
  const at = (bone: number, x: number, y: number, z: number): Vec3 => {
    const out = [0, 0, 0]
    deform(b, bone, x, y, z, out)
    return out as Vec3
  }
  const knee = at(BONE.legR, 0, JOINT.knee, 0)[1]
  const ankle = at(BONE.legR, 0, JOINT.ankle, 0)[1]
  return {
    shoulder: [at(BONE.armR, -JOINT.shoulderX, JOINT.shoulder, 0), at(BONE.armL, JOINT.shoulderX, JOINT.shoulder, 0)],
    elbow: at(BONE.armR, 0, JOINT.elbow, 0)[1],
    hand: [at(BONE.armR, -HAND.x, HAND.y, HAND.z), at(BONE.armL, HAND.x, HAND.y, HAND.z)],
    hip: JOINT.hip * b.legs,
    legX: [at(BONE.legR, -JOINT.hipX, JOINT.hip, 0)[0], at(BONE.legL, JOINT.hipX, JOINT.hip, 0)[0]],
    knee,
    ankle,
    girth: b.girth,
  }
}

const rotX = (a: number): Mat3 => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [1, 0, 0, 0, c, -s, 0, s, c]
}
const rotY = (a: number): Mat3 => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [c, 0, s, 0, 1, 0, -s, 0, c]
}
const rotZ = (a: number): Mat3 => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [c, -s, 0, s, c, 0, 0, 0, 1]
}
export const mul = (a: Mat3, b: Mat3): Mat3 => {
  const o = [0, 0, 0, 0, 0, 0, 0, 0, 0] as Mat3
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!
  return o
}
export const apply = (m: Mat3, v: readonly number[]): Vec3 => [
  m[0] * v[0]! + m[1] * v[1]! + m[2] * v[2]!,
  m[3] * v[0]! + m[4] * v[1]! + m[5] * v[2]!,
  m[6] * v[0]! + m[7] * v[1]! + m[8] * v[2]!,
]
/** The inverse of a rotation: its transpose. */
export const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]
/** `m` about a point: m (p - at) + at. */
const about = (m: Mat3, p: readonly number[], at: readonly number[]): Vec3 => {
  const q = apply(m, [p[0]! - at[0]!, p[1]! - at[1]!, p[2]! - at[2]!])
  return [q[0] + at[0]!, q[1] + at[1]!, q[2] + at[2]!]
}

/** What an act does to the arms, head and body (the shader's `ACTS` branches, biped only). */
export interface ActPose {
  raiseR: number
  raiseL: number
  inR: number
  inL: number
  elbowR: number
  elbowL: number
  bend: number
  lean: number
  legs: number
  knees: number
  free: number
  /** How far the act lowers the hips (sitting, a crouch, the fallen, a rider), metres before the figure's scale: the shader's `sink`. */
  sink: number
  /** The whole body's turn over backward about the feet, radians (the fallen, one getting up): the shader's `lie`, after the limbs and the sink. */
  lie: number
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const fract = (v: number) => v - Math.floor(v)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * `rise`'s legs, hips and trunk from where the hips go, seen from the planted feet (`hip` the hips'
 * height standing): the hips' path and the trunk's angle by the phases, the body's turn about the feet
 * as the hips' angle from them (less the lift the turn brings), the sink that brings the hips to them,
 * the legs as a two-bone reach from the hips to the feet, and the bend at the hips that holds the trunk
 * at its own angle against the turn. The shader's branch, line for line.
 */
function riseLegs(hip: number, draw: number, sit: number, over: number, up: number, stand: number): Pick<ActPose, 'legs' | 'knees' | 'sink' | 'bend' | 'lie'> {
  const H = hip
  const seat = RISE_SEAT
  const hy = seat + (0.6 * H - seat) * up + 0.4 * H * stand
  const hz = H * (-1 + 0.28 * draw + 0.32 * over + 0.3 * up + 0.1 * stand)
  const trunk = Math.PI - (Math.PI / 2 - 0.3) * sit - 0.6 * over + 0.3 * stand
  const right = Math.PI / 2
  let l = right
  for (let i = 0; i < 4; i++) l = Math.min(right, Math.max(0, Math.atan2(Math.max(hy - (seat * l) / right, 1e-9), hz) - right))
  const lifted = (seat * l) / right
  const d = Math.hypot(hy - lifted, hz)
  // The ankle: lying, along the ground from the turn's pivot; drawn in, planted over it.
  const a = H * (JOINT.ankle / JOINT.hip)
  const ankle = [mix(seat, a, draw) - lifted, mix(-a, 0, draw)] as const
  const v = [Math.cos(l) * ankle[0] - Math.sin(l) * ankle[1] - d, Math.sin(l) * ankle[0] + Math.cos(l) * ankle[1]] as const
  const thigh = H * (1 - JOINT.knee / JOINT.hip)
  const shin = H - thigh - a
  const D = Math.min(H - a, Math.hypot(v[0], v[1]))
  const clamp1 = (x: number) => Math.min(1, Math.max(-1, x))
  return {
    knees: Math.acos(clamp1((D * D - thigh * thigh - shin * shin) / (2 * thigh * shin))),
    legs: Math.max(0, Math.atan2(v[0], v[1]) + Math.acos(clamp1((thigh * thigh + D * D - shin * shin) / (2 * thigh * D))) + right),
    sink: H - d,
    bend: right + l - trunk,
    lie: l,
  }
}

/** The shader's act branches, as far as the arms, the body's bend and the legs go. */
function actPose(g: Gait, time: number): ActPose {
  const [armR, armL] = raisesOf(g)
  const p: ActPose = { raiseR: armR, raiseL: armL, inR: 0, inL: 0, elbowR: 0, elbowL: 0, bend: 0, lean: 0, legs: 0, knees: 0, free: 1, sink: 0, lie: 0 }
  const b = time + g.beat
  const what = Math.round(g.act)
  if (what === 0) {
    p.elbowR = 0.95 * smoothstep(0, 0.4, p.raiseR) * (1 - smoothstep(0.6, 1.2, p.raiseR))
    p.elbowL = 0.95 * smoothstep(0, 0.4, p.raiseL) * (1 - smoothstep(0.6, 1.2, p.raiseL))
  } else if (what === 1) {
    const r = 0.85 + 0.3 * fract(g.beat * 0.618)
    const s = b / 7.5
    const f = fract(s)
    const spell = fract((s - f) * 0.618 + g.beat * 0.37)
    const e = smoothstep(0, 0.15, f) * (1 - smoothstep(0.75, 0.9, f))
    p.bend = 0.02 * Math.sin(b * 1.4 * r)
    p.lean = 0.025 * Math.sin(b * 0.31)
    p.raiseR += 0.05 * Math.sin(b * 0.9 * r)
    p.raiseL += 0.05 * Math.sin(b * 0.9 * r + 1)
    p.elbowR = 0.12
    p.elbowL = 0.12
    // A gesture held through the spell (the look down moves only the head): clasped, folded, chin.
    if (spell > 0.4 && spell <= 0.8) {
      const to = spell > 0.55 ? [0.45, 1.9, 0.6] : [0.15, 0.5, 0.35]
      const toR = spell > 0.7 ? [0.75, 2.3, 0.45] : to
      Object.assign(p, {
        raiseL: mix(p.raiseL, to[0]!, e), elbowL: mix(p.elbowL, to[1]!, e), inL: mix(p.inL, to[2]!, e),
        raiseR: mix(p.raiseR, toR[0]!, e), elbowR: mix(p.elbowR, toR[1]!, e), inR: mix(p.inR, toR[2]!, e),
      })
    }
  } else if (what === 2) {
    const k = fract(b * 0.9)
    const up = (k < 0.7 ? smoothstep(0, 0.7, k) : 1 - smoothstep(0.7, 0.8, k)) * (0.85 + 0.3 * fract((b * 0.9 - k) * 0.618 + g.beat * 0.37))
    Object.assign(p, { raiseR: 0.4 + 1.8 * up, elbowR: 0.25 + 0.75 * up, raiseL: 0.45, elbowL: 0.75, inL: 0.3, bend: 0.1 + 0.12 * (1 - up), free: 0 })
  } else if (what === 3) {
    Object.assign(p, { raiseR: 0.4, raiseL: 0.4, elbowR: 0.95, elbowL: 0.95, inR: 0.12, inL: 0.12, bend: -0.04, free: 0 })
  } else if (what === 4) {
    const sky = smoothstep(0.2, 0.9, Math.sin(b * 0.21))
    const raise = mix(0.3, 2.6, sky)
    const elbow = mix(1.5, 0.1, sky)
    const turnIn = mix(0.54, 0.08, sky)
    Object.assign(p, { raiseR: raise, raiseL: raise, elbowR: elbow, elbowL: elbow, inR: turnIn, inL: turnIn, free: 0 })
  } else if (what === 5) {
    const page = fract(b * 0.16)
    const turnPage = smoothstep(0, 0.08, page) * (1 - smoothstep(0.08, 0.18, page))
    Object.assign(p, { raiseR: 0.3, elbowR: 0.8, raiseL: 0.3 + 0.3 * turnPage, elbowL: 0.8 + 0.2 * turnPage, inR: 0.25, inL: 0.25 - 0.2 * turnPage, free: 0 })
  } else if (what === 6) {
    const k = fract(b * 0.9)
    const up = (k < 0.75 ? k / 0.75 : 1 - (k - 0.75) / 0.25) * (0.85 + 0.3 * fract((b * 0.9 - k) * 0.618 + g.beat * 0.37))
    Object.assign(p, { raiseR: 0.3 + 1.4 * up, raiseL: 0.3 + 1.4 * up, elbowR: 0.35 * up, elbowL: 0.35 * up, bend: 0.08 + 0.25 * (1 - up), free: 0 })
  } else if (what === 7) {
    p.raiseR = Math.max(0, Math.sin(b * 0.6) - 0.6) * 2
    p.elbowR = 0.4 * p.raiseR
  } else if (what === 8) {
    Object.assign(p, { legs: 1.75, knees: 0.65, sink: g.hip - 0.13, bend: -0.12, raiseR: 0.3, raiseL: 0.3, elbowR: 0.7, elbowL: 0.7, inR: 0.3, inL: 0.3, free: 0 })
  } else if (what === 9) {
    Object.assign(p, { raiseR: -0.35, raiseL: -0.35, elbowR: 0.25, elbowL: 0.25, inR: -0.35, inL: -0.35, bend: -0.04, lean: 0.035, free: 0 })
  } else if (what === 10) {
    const speak = smoothstep(0.2, 0.9, Math.sin(b * 0.7))
    p.raiseR = 0.45 * speak * (0.7 + 0.3 * Math.sin(b * 3.1))
    p.elbowR = 0.12 + 0.8 * speak
    p.inR = 0.25 * speak
    p.elbowL = 0.12
  } else if (what === 11) {
    const rub = Math.sin(b * 14)
    Object.assign(p, { raiseR: 2.6 + 0.05 * rub, inR: -0.6, elbowR: 2.4 + 0.12 * rub, elbowL: 0.12, lean: -0.06, free: 0 })
  } else if (what === 12) {
    const k = fract(b * 0.4)
    const build = smoothstep(0, 0.6, k) * (1 - smoothstep(0.6, 0.66, k))
    const snap = smoothstep(0.6, 0.66, k) * (1 - smoothstep(0.72, 1, k))
    Object.assign(p, { bend: -0.05 * build + 0.16 * snap, raiseR: 0.9 * snap, elbowR: 1.7 * snap, inR: 0.45 * snap, elbowL: 0.12, free: 0 })
  } else if (what === 13) {
    // The crouch's sink (the hips lowered so the feet stay planted) comes after the limbs, as in the shader.
    const s = b * (0.72 + 0.18 * fract(g.beat * 0.618))
    const k = fract(s)
    const aim = fract((s - k) * 0.618 + g.beat * 0.37)
    const draw = smoothstep(0, 0.55, k) * (1 - smoothstep(0.55, 0.65, k))
    const drive = smoothstep(0.55, 0.65, k) * (1 - smoothstep(0.8, 1, k))
    const crouch = 0.25 + 0.3 * drive
    Object.assign(p, {
      raiseR: 0.35 - 0.45 * draw + (0.95 + 0.4 * aim) * drive, elbowR: 0.9 + 0.7 * draw - 0.8 * drive, inR: 0.15,
      raiseL: 0.5 + 0.2 * drive, elbowL: 0.95 - 0.2 * drive, inL: 0.3,
      legs: 0.5 * crouch, knees: crouch, sink: g.hip * (1 - Math.cos(0.5 * crouch)), bend: 0.06 - 0.06 * draw + 0.18 * drive, free: 0,
    })
  } else if (what === 14) {
    const k = fract(b * 0.6)
    const reach = smoothstep(0, 0.08, k) * (1 - smoothstep(0.12, 0.22, k))
    const draw = smoothstep(0.25, 0.55, k) * (1 - smoothstep(0.75, 0.8, k))
    const loose = smoothstep(0.75, 0.8, k) * (1 - smoothstep(0.85, 1, k))
    Object.assign(p, {
      raiseL: 1.5 - 0.15 * loose, elbowL: 0.05, inL: 0.2,
      raiseR: 1.45 - 1.75 * reach - 0.25 * loose, elbowR: 0.3 + 0.4 * reach + 2 * draw + 1.6 * loose, inR: 0.3 - 0.6 * reach,
      legs: 0.1, knees: 0.2, sink: g.hip * (1 - Math.cos(0.1)), bend: -0.02, lean: -0.03, free: 0,
    })
  } else if (what === 15) {
    const k = fract(b * 0.7)
    const gather = smoothstep(0, 0.3, k) * (1 - smoothstep(0.35, 0.5, k))
    const lift = smoothstep(0.35, 0.5, k) * (1 - smoothstep(0.58, 0.64, k))
    const thrown = smoothstep(0.6, 0.68, k) * (1 - smoothstep(0.85, 1, k))
    const crouch = 0.3 * gather
    const raise = 0.3 + 0.4 * gather + 1.1 * lift + 1.1 * thrown
    const elbow = 0.4 + 0.9 * gather + 0.9 * lift - 0.35 * thrown
    const turnIn = 0.5 * gather + 0.3 * lift - 0.25 * thrown
    Object.assign(p, {
      raiseR: raise, raiseL: raise, elbowR: elbow, elbowL: elbow, inR: turnIn, inL: turnIn,
      legs: 0.5 * crouch, knees: crouch, sink: g.hip * (1 - Math.cos(0.5 * crouch)), bend: 0.05 * gather - 0.1 * lift + 0.14 * thrown, free: 0,
    })
  } else if (what === 16) {
    // The figure's turn over onto its back and the hips' sink come after the limbs, as in the shader.
    const k = Math.min(1, Math.max(0, b / 0.9))
    const v = fract(g.beat * 0.618)
    const outR = v < 0.5 ? 0 : 1
    const up = fract(v * 2)
    const struck = smoothstep(0, 0.08, k) * (1 - smoothstep(0.08, 0.3, k))
    const crumple = smoothstep(0.05, 0.35, k) * (1 - smoothstep(0.5, 1, k))
    const down = smoothstep(0.5, 1, k)
    const arm = 0.6 * crumple + 0.25 * struck
    Object.assign(p, {
      knees: 1.2 * crumple + (0.15 + 0.7 * up) * down, legs: 0.35 * up * down, sink: 0.3 * crumple, bend: 0.25 * crumple - 0.12 * struck,
      raiseR: arm + down * mix(0.05, 2.7, outR), elbowR: 0.3 + down * mix(-0.3, 0.14, outR), inR: down * mix(0.1, -0.45, outR),
      raiseL: arm + down * mix(2.7, 0.05, outR), elbowL: 0.3 + down * mix(0.14, -0.3, outR), inL: down * mix(-0.45, 0.1, outR),
      free: 0, lie: (Math.PI / 2) * smoothstep(0.15, 0.85, k),
    })
  } else if (what === 17 || what === 18) {
    const r = 0.85 + 0.3 * fract(g.beat * 0.618)
    const f = fract(b * 0.33 * r + 0.5)
    const feint = smoothstep(0, 0.06, f) * (1 - smoothstep(0.06, 0.16, f))
    const crouch = 0.3 + 0.05 * Math.sin(b * 2.4 * r)
    Object.assign(p, {
      raiseL: 0.75, elbowL: 1.2, inL: 0.45, raiseR: 0.55 + 0.45 * feint, elbowR: 1 - 0.5 * feint, inR: 0.1,
      legs: 0.5 * crouch, knees: crouch, sink: g.hip * (1 - Math.cos(0.5 * crouch)), bend: 0.12 + 0.015 * Math.sin(b * 1.3) + 0.06 * feint, lean: 0.04 * Math.sin(b * 0.9 * r), free: 0,
    })
    if (what === 18) {
      const k = Math.min(1, Math.max(0, b / 0.62))
      const hit = smoothstep(0, 0.2, k) * (1 - smoothstep(0.2, 1, k))
      p.raiseL -= 0.3 * hit
      p.elbowL -= 0.5 * hit
      p.inL -= 0.35 * hit
      p.raiseR += 0.3 * hit
      p.elbowR -= 0.4 * hit
      p.inR -= 0.3 * hit
      p.bend -= 0.25 * hit
      p.knees += 0.3 * hit
    }
  } else if (what === 19) {
    const tossR = Math.max(0, Math.sin(b * 7))
    const tossL = Math.max(0, Math.sin(b * 7 + 3.14159))
    Object.assign(p, { raiseR: 0.35 + 0.3 * tossR, raiseL: 0.35 + 0.3 * tossL, elbowR: 1.25 - 0.3 * tossR, elbowL: 1.25 - 0.3 * tossL, inR: 0.25, inL: 0.25, bend: -0.03, free: 0 })
  } else if (what === 20) {
    // The whole body's turn (the cartwheel, the handstand) comes after the limbs, as in the shader.
    const k = fract(b / 6 + fract(g.beat * 0.618))
    const hand = smoothstep(0.68, 0.76, k) * (1 - smoothstep(0.9, 0.97, k))
    Object.assign(p, { raiseR: 2.6, raiseL: 2.6, elbowR: 0.1, elbowL: 0.1, inR: -0.2, inL: -0.2, knees: 0.25 * hand, free: 0 })
  } else if (what === 21) {
    // Seated: the hips' sink to the knees' height comes after the limbs, as in the shader; the arms free.
    Object.assign(p, { legs: Math.PI / 2, knees: Math.PI / 2, sink: g.hip * (1 - JOINT.knee / JOINT.hip), bend: -0.04 })
  } else if (what === 22) {
    // Getting up as a person does, worked from where the hips go seen from the planted feet: the
    // shader's branch, line for line (the turn about the feet and the hips' sink come after the limbs).
    const k = Math.min(1, Math.max(0, b / RISE_SECONDS))
    const [draw, sit, over] = [smoothstep(0, 0.3, k), smoothstep(0.12, 0.45, k), smoothstep(0.4, 0.68, k)]
    const [up, stand] = [smoothstep(0.55, 0.86, k), smoothstep(0.76, 1, k)]
    if (k < 1) Object.assign(p, riseLegs(g.hip, draw, sit, over, up, stand))
    // The hands push beside the seat as the trunk comes up, then reach forward as it comes over.
    const push = sit * (1 - over)
    const reach = over * (1 - stand)
    const arm = reach - 0.3 * push
    // Standing, the arms come to `none`'s: as the game holds them, bent as they are raised.
    const raiseR = mix(arm, p.raiseR, stand)
    const raiseL = mix(arm, p.raiseL, stand)
    const bent = (raise: number) => mix(0.3 * reach + 0.15 * push, 0.95 * smoothstep(0, 0.4, raise) * (1 - smoothstep(0.6, 1.2, raise)), stand)
    Object.assign(p, { raiseR, elbowR: bent(raiseR), inR: -0.25 * push, raiseL, elbowL: bent(raiseL), inL: -0.25 * push, free: stand })
  }
  return p
}

/**
 * An act's arms, legs and upper body at `time` (the shader's numbers, before the walk adds to them):
 * radians, for a test or a lab to hold within the joints' range.
 */
export const actPoseOf = (g: Gait, time: number): Readonly<ActPose> => fadedPose(g, time)

/**
 * The act's pose, eased from the act before it while within `ACT_FADE` of the change, as the shader
 * does: the old act on its own beat, mixed by a smoothstep. Every field mixes, `free` and `sink` too.
 */
function fadedPose(g: Gait, time: number): ActPose {
  const now = actPose(g, time)
  const since = g.was ? time - g.was.since : Infinity
  if (!g.was || since >= ACT_FADE) return now
  const before = actPose({ ...g, act: g.was.act, beat: g.was.beat }, time)
  const k = smoothstep(0, ACT_FADE, since)
  for (const key of Object.keys(now) as (keyof ActPose)[]) now[key] = mix(before[key], now[key], k)
  return now
}

/**
 * The game's posed arms over the act's, as the shader does after the act and its fade: each posed arm
 * taken to the game's raise, turn and elbow as far as the act leaves the arms free. Returns how far
 * each arm is the game's, which takes the walk's bend and swing off it.
 */
function posedOver(p: ActPose, g: Gait): [number, number] {
  if (!g.posed || p.free <= 0) return [0, 0]
  const [right, left] = posedTexel(g.posed)
  const [raiseR, raiseL] = raisesOf(g)
  const poseR = right > 0.5 ? p.free : 0
  const poseL = left > 0.5 ? p.free : 0
  if (poseR > 0) Object.assign(p, { raiseR: mix(p.raiseR, raiseR, poseR), inR: mix(p.inR, g.posed.right![1], poseR), elbowR: mix(p.elbowR, right - 1, poseR) })
  if (poseL > 0) Object.assign(p, { raiseL: mix(p.raiseL, raiseL, poseL), inL: mix(p.inL, g.posed.left![1], poseL), elbowL: mix(p.elbowL, left - 1, poseL) })
  return [poseR, poseL]
}

/**
 * A biped posed for a frame at the stage clock's `time`, seconds. Sitting lowers the hips in the
 * shader (`sink`) as it does the whole figure: the capsules here are before that, as the cape is.
 */
export function limbsOf(g: Gait, f: Frame3, time: number, clips: HandClips | null = null): Limbs {
  const p = fadedPose(g, time)
  const swing = gaitSwing(g.phase, g.stride)
  const [poseR, poseL] = posedOver(p, g)
  p.elbowR += p.free * (1 - poseR) * gaitElbow(g.phase, g.stride, 1) * (1 - Math.min(1, Math.abs(p.raiseR)))
  p.elbowL += p.free * (1 - poseL) * gaitElbow(g.phase, g.stride, -1) * (1 - Math.min(1, Math.abs(p.raiseL)))
  p.bend += gaitLean(g.stride)
  // Hand clips run on the stage clock itself, not the act's (`uTime`, not `uTime + beat`).
  const held = handLayer(p, g.hands ?? NO_HANDS, g.reach ?? REACH, g.hip, p.free, time, clips)
  p.raiseR = held.raiseR
  p.inR = held.inR
  p.elbowR = held.elbowR
  p.raiseL = held.raiseL
  p.inL = held.inL
  p.elbowL = held.elbowL
  const loose = [held.looseR * p.free * (1 - poseR), held.looseL * p.free * (1 - poseL)] as const
  const twist = 0.2 * swing * p.free
  const torso = mul(mul(rotX(p.bend), rotZ(p.lean)), rotY(twist))
  const hips: Vec3 = [0, g.hip, 0]
  const capsules: Capsule[] = []
  const g1 = f.girth
  for (const side of [0, 1] as const) {
    const right = side === 0
    const raise = right ? p.raiseR : p.raiseL
    const turnIn = right ? p.inR : -p.inL
    const arm = mul(rotY(turnIn), rotX((right ? -swing : swing) * 0.9 * loose[side] * (1 - Math.min(1, Math.abs(raise))) - raise))
    const flex = rotX(-(right ? p.elbowR : p.elbowL))
    const shoulder = f.shoulder[side]
    const joint: Vec3 = [0, f.elbow, shoulder[2]]
    // The elbow on the arm's line below the shoulder; the fist below it bent at the elbow, and past it
    // by the fist's own half-length, so the capsule reaches the fingers' ends.
    const elbowRest: Vec3 = [shoulder[0], f.elbow, shoulder[2]]
    const hand = f.hand[side]
    const tip: Vec3 = [hand[0], hand[1] - 0.06, hand[2]]
    const pose = (q: readonly number[]) => about(torso, about(arm, q, shoulder), hips)
    const s = pose(shoulder)
    const e = pose(elbowRest)
    const h = pose(about(flex, tip, joint))
    capsules.push({ a: s, b: e, radius: RADIUS.upper * g1 }, { a: e, b: h, radius: RADIUS.fist * g1 })
  }
  // Each leg on its own phase (`gait.ts`), the right half a cycle on from the left.
  const gaits = [gaitLeg(g.phase + Math.PI, g.stride, g.wade ?? 0), gaitLeg(g.phase, g.stride, g.wade ?? 0)] as const
  for (const side of [0, 1] as const) {
    const [thigh, bent] = gaits[side]
    const leg = rotX(-thigh - p.legs)
    const knee = rotX(p.knees + bent)
    const x = f.legX[side]
    const hip: Vec3 = [x, f.hip, 0]
    const kneeRest: Vec3 = [x, f.knee, 0]
    const ankleRest: Vec3 = [x, f.ankle, 0]
    const k = about(leg, kneeRest, [0, f.hip, 0])
    const a = about(leg, about(knee, ankleRest, [0, f.knee, 0]), [0, f.hip, 0])
    capsules.push({ a: hip, b: k, radius: RADIUS.thigh * g1 }, { a: k, b: a, radius: RADIUS.shin * g1 })
  }
  return { torso, capsules, sink: p.sink + gaitDrop(g.phase, g.stride, g.hip, gaits[0], gaits[1]) }
}

/** Index of each capsule in `Limbs.capsules`, by limb and side. */
export const LIMB = { armR: 0, foreR: 1, armL: 2, foreL: 3, thighR: 4, shinR: 5, thighL: 6, shinL: 7 } as const

/**
 * Where a figure's hand is in the world at stage time `time`: the fist's far end as `limbsOf` poses
 * it (acts, gait and the hands' clips), then the figure's scale, heading and place, as the cast sets
 * them, less the hips' sink (`Limbs.sink`: a rider's drop to the knees, a crouch, the walk's), so it
 * is where the drawn fist is. For a thing leaving the hand (a throw's `release`): a game starts what
 * it draws there and eases it onto its own arc. Left out: the fallen's turn onto their back and the
 * tumbler's cartwheel, which turn the whole body after the limbs.
 */
export function handAt(
  a: Gait & { readonly x: number; readonly y: number; readonly z: number; readonly heading: number; readonly scale: number },
  f: Frame3,
  time: number,
  clips: HandClips | null,
  hand: 'right' | 'left',
): Vec3 {
  const limbs = limbsOf(a, f, time, clips)
  const fist = limbs.capsules[hand === 'right' ? LIMB.foreR : LIMB.foreL]!.b
  const c = Math.cos(a.heading)
  const s = Math.sin(a.heading)
  const [x, y, z] = [fist[0] * a.scale, (fist[1] - limbs.sink) * a.scale, fist[2] * a.scale]
  return [a.x + c * x + s * z, a.y + y, a.z - s * x + c * z]
}

/**
 * The arm that puts a figure's grip (where a held thing's handle sits in the fist) on a point in the
 * world at stage time `time`, for `Actor.posed`: `handAt` undone (the place, heading and scale, the
 * hips' sink, the upper body's bend, lean and turn), then the arm's IK (`reachFor`) on the figure's own
 * arm frame, the left hand's point mirrored to the right's. Worked each frame the point moves; a point
 * out of reach is reached toward. Left out, as in `handAt`: the fallen's turn and the tumbler's wheel.
 */
export function reachTo(
  a: Gait & { readonly x: number; readonly y: number; readonly z: number; readonly heading: number; readonly scale: number },
  f: Frame3,
  time: number,
  point: readonly [number, number, number],
  hand: 'right' | 'left',
): ArmReach {
  const { torso, sink } = limbsOf(a, f, time)
  const c = Math.cos(a.heading)
  const s = Math.sin(a.heading)
  const [dx, dy, dz] = [point[0] - a.x, point[1] - a.y, point[2] - a.z]
  const local: Vec3 = [(c * dx - s * dz) / a.scale, dy / a.scale + sink, (s * dx + c * dz) / a.scale]
  // The upper body's turn is a rotation: undone by its transpose, about the hips as `limbsOf` turns it.
  const q = about(transpose(torso), local, [0, a.hip, 0])
  return reachFor(hand === 'right' ? q : [-q[0], q[1], q[2]], a.reach ?? REACH)
}
