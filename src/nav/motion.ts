import { lerp, smoothstep } from '../math'
import type { Point2 } from './graph'

/**
 * One hop's pose, every channel a pure function of the hop's phase (0 to 1), so a creature can be
 * drawn at any moment without simulation. Units: `lift` and `advance` are fractions of the hop's
 * height and length, `squash` is the body's vertical scale (volume kept by the caller), angles are radians.
 */
export interface HopPose {
  /** Height off the ground, 0 to 1 of the hop's apex. */
  readonly lift: number
  /** Fraction of the hop's ground distance covered. */
  readonly advance: number
  /** Body vertical scale: below 1 squashes, above 1 stretches. */
  readonly squash: number
  /** Body pitch, positive nose-down. */
  readonly pitch: number
  /** Spine bend: positive extends (a long, hollow back), negative flexes (a round one). */
  readonly arch: number
  /** Ear swing, positive forward: the follow-through that sells the weight. */
  readonly ears: number
  /** Hind feet: positive kicked back, negative swung forward under the body. */
  readonly hind: number
  /** Forepaws: positive reaching forward, negative tucked back. */
  readonly fore: number
}

type Keys = readonly (readonly [phase: number, value: number])[]

const deg = (d: number) => (d * Math.PI) / 180
const degrees = (keys: Keys, sign = 1): Keys => keys.map(([k, v]) => [k, deg(v) * sign])

/** Launch and touchdown: between them the body is airborne, on a true parabola at constant ground speed. */
const LAUNCH = 0.24
const TOUCHDOWN = 0.7

/**
 * A cartoon rabbit's hop (docs/research/creature-craft.md, 5.2): an anticipation crouch, a launch stretch
 * with the hind feet kicked back and the forepaws reaching, a tuck at the apex, forefeet down first, the
 * hind feet swinging through to land ahead of them, a held landing squash, a rebound and a settle, the
 * ears trailing and whipping through. Real rabbits bound in this order; the timing is a design choice.
 * Pitch keys are written nose-up as in the research table and flipped to the pose's nose-down sign.
 */
const HOP: Readonly<Record<'advance' | 'squash' | 'pitch' | 'arch' | 'ears' | 'hind' | 'fore', Keys>> = {
  advance: [[0, 0], [0.12, 0.01], [0.18, 0.03], [LAUNCH, 0.1]],
  squash: [[0, 1], [0.12, 0.86], [0.18, 0.8], [0.26, 1.16], [0.46, 0.96], [0.64, 1.05], [0.72, 0.8], [0.78, 0.82], [0.86, 1.05], [0.94, 0.98], [1, 1]],
  pitch: degrees([[0, 0], [0.12, -6], [0.18, -8], [0.26, 12], [0.46, 0], [0.64, -10], [0.72, -4], [0.78, -2], [0.86, 2], [0.94, 0], [1, 0]], -1),
  arch: [[0, 0], [0.12, -0.3], [0.18, -0.4], [0.26, 0.4], [0.46, -0.1], [0.64, -0.2], [0.72, -0.4], [0.78, -0.3], [0.86, 0.1], [0.94, 0], [1, 0]],
  ears: degrees([[0, 0], [0.12, 5], [0.18, 8], [0.26, -10], [0.46, -25], [0.64, -12], [0.72, 18], [0.78, 12], [0.86, -6], [0.94, 3], [1, 0]]),
  hind: degrees([[0, 0], [0.12, 6], [0.18, 10], [0.26, 40], [0.46, -20], [0.64, -35], [0.72, 0], [1, 0]]),
  fore: degrees([[0, 0], [0.18, -4], [0.26, 25], [0.46, -12], [0.6, 10], [0.64, 0], [1, 0]]),
}

function sample(keys: Keys, p: number): number {
  let i = 1
  while (i < keys.length - 1 && keys[i]![0] < p) i++
  const [p0, v0] = keys[i - 1]!
  const [p1, v1] = keys[i]!
  return lerp(v0, v1, smoothstep(Math.min(1, Math.max(0, (p - p0) / (p1 - p0)))))
}

export function hopPose(phase: number): HopPose {
  const p = phase - Math.floor(phase)
  const air = Math.min(1, Math.max(0, (p - LAUNCH) / (TOUCHDOWN - LAUNCH)))
  // Before launch the crouch creeps forward a little; in the air, ground speed is constant; after, it's landed.
  const start = HOP.advance[HOP.advance.length - 1]![1]
  const advance = p < LAUNCH ? sample(HOP.advance, p) : lerp(start, 1, air)
  return {
    lift: 4 * air * (1 - air),
    advance,
    squash: sample(HOP.squash, p),
    pitch: sample(HOP.pitch, p),
    arch: sample(HOP.arch, p),
    ears: sample(HOP.ears, p),
    hind: sample(HOP.hind, p),
    fore: sample(HOP.fore, p),
  }
}

/**
 * Where a chained hop cuts in and out: each hop's settle runs into the next one's crouch. For `blend`
 * of a hop's phase after the cut, the outgoing hop plays on (its rebound and settle) while the next
 * crouch fades in over it: a cut with no blend popped the squash by 0.2 and the spine by 0.4.
 */
const CHAIN = { from: 0.12, to: 0.86, blend: 0.1 } as const

const POSE_KEYS = ['lift', 'advance', 'squash', 'pitch', 'arch', 'ears', 'hind', 'fore'] as const

function mixHop(a: HopPose, b: HopPose, w: number): HopPose {
  const out: Record<(typeof POSE_KEYS)[number], number> = { ...a }
  for (const key of POSE_KEYS) out[key] = lerp(a[key], b[key], w)
  return out
}

/** How long a run of `count` hops takes, seconds, from its first crouch to its last settle. */
export function chainSeconds(count: number, seconds: number): number {
  if (count <= 0) return 0
  if (count === 1) return seconds
  return (CHAIN.to + (count - 2) * (CHAIN.to - CHAIN.from) + (1 - CHAIN.from)) * seconds
}

/**
 * A run of `count` hops as one pose stream, `t` seconds in: the first starts from rest and the last
 * settles, but between them the settle crossfades into the next crouch, so the rabbit flows (a period
 * of about 0.74 of a full hop) without a pop. `hops` is the distance covered, in hop lengths; `done`
 * once it has settled.
 */
export function hopChain(t: number, count: number, seconds: number): { pose: HopPose; hops: number; done: boolean } {
  let left = t
  for (let i = 0; i < count; i++) {
    const from = i === 0 ? 0 : CHAIN.from
    const to = i === count - 1 ? 1 : CHAIN.to
    const span = (to - from) * seconds
    if (left < span || i === count - 1) {
      const k = Math.min(to, from + left / seconds)
      const pose = hopPose(k >= 1 ? 0.99999 : k)
      // Just after a cut, the hop before is still settling: it fades out as this one's crouch fades in.
      const into = (k - from) / CHAIN.blend
      if (i > 0 && into < 1) {
        const w = smoothstep(into)
        const before = hopPose(CHAIN.to + (k - from))
        // The hop before has landed (a whole hop along); this one's crouch creeps in on top.
        return { pose: mixHop(before, pose, w), hops: i + w * pose.advance, done: false }
      }
      return { pose, hops: i + pose.advance, done: left >= span }
    }
    left -= span
  }
  return { pose: hopPose(0), hops: count, done: true }
}

/**
 * A thrown object's position at `k` (0 to 1) of its flight from `a` to `b`: a parabola of the given
 * apex over the straight line, bent sideways by `curve` at mid-flight (a frisbee's hyzer). Closed-form,
 * so a game of catch is a loop with no physics engine.
 */
export function flight(a: Point2 & { y: number }, b: Point2 & { y: number }, apex: number, curve: number, k: number): { x: number; y: number; z: number } {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz) || 1
  const bend = curve * 4 * k * (1 - k)
  return {
    x: a.x + dx * k + (-dz / len) * bend,
    y: lerp(a.y, b.y, k) + apex * 4 * k * (1 - k),
    z: a.z + dz * k + (dx / len) * bend,
  }
}
