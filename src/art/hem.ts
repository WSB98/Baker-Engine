import { BufferAttribute } from 'three'
import {
  CAPE_AXIS_Z,
  CAPE_STILL,
  CAPE_VERTEX,
  capeRings,
  cross,
  dot,
  insideOf,
  liningOf,
  outward,
  SHIN,
  smoothstep,
  SWING_MARGIN,
  swingFor,
  THIGH,
  turn,
  type CapeSwing,
} from './cape'
import { BONE, JOINT, loft, type FigurePiece, type Rgb, type Ring, type Role } from './figure'
import { apply, LIMB, type Capsule, type Limbs, type Vec3 } from './limbs'
import type { Hook } from './toon'

/**
 * Hems: cloth hung from a person's waist (a robe, a gown, a skirt, an apron, a tunic's or a coat's
 * skirt), on its own bone (`BONE.hem`) so the cast's vertex hook can swing it clear of the legs as they
 * stride (`docs/modules/art.md`, "Hems"). The cape's idea upside down: each vertex lies on a column
 * from the waist down the cloth, and the column swings out about the waist until it clears the thighs
 * and shins, so a robe opens into a bell over the leading knee and the trailing shin instead of the
 * legs passing through it. It hangs from the hips, not the upper body: a smith bending over the anvil
 * no longer tips his apron into his knees.
 */

/**
 * How stiff a hem is, by what it is made of: the most its columns swing (radians), and its share of a
 * cape's motion (the trail, the sway, the swing after a stop) and of its wind. Mail and plate barely
 * move; leather a little; cloth the most, and at a long stride the trailing shin's kick still shows
 * through it below the knee (decision 2 of the cloth phase 2 note): the walk stays as it is.
 */
export const HEM_STIFFNESS = {
  cloth: { index: 0, most: 0.45, motion: 0.4, wind: 0.3 },
  leather: { index: 1, most: 0.3, motion: 0.15, wind: 0.05 },
  metal: { index: 2, most: 0.25, motion: 0.1, wind: 0 },
} as const
export type HemStiffness = keyof typeof HEM_STIFFNESS
const STIFFNESS = Object.values(HEM_STIFFNESS).sort((a, b) => a.index - b.index)

export interface HemSpec {
  /** Rings from the hem up to where it hangs from (the waist), in reference space (`loft`). */
  readonly rings: readonly Ring[]
  /** The part of each ring it covers (`loft`): an apron's front, an open robe's panel. All round if not given. */
  readonly arc?: readonly [number, number]
  /** Columns round (or across an arc). */
  readonly sides: number
  /** Bands down, as a cape's (`CapeSpec.bands`): a ring at the knee lets the cloth bend over it. */
  readonly bands: number
  readonly colour: Role | Rgb
  readonly stiffness: HemStiffness
  /**
   * Its inside, as a cape's (`CapeSpec.lining`). By default none all round, as the inside of a closed
   * skirt is never seen, and the outside's colour on an arc, whose inside shows as it swings.
   */
  readonly lining?: Role | Rgb | null
  /** Shown only while the figure's `show` mask has this bit (`FigurePiece.shown`). */
  readonly shown?: number
}

/**
 * How much further out than a leg's far side a column must stand for the flat faces either side of it
 * to clear the leg too, as a share of that distance from the body's middle: a column swung clear of a
 * leg by the margin alone let a heel between two columns through the face between them by 3 cm (a
 * robe's hem, 8 columns round). `1 / cos` of half the angle between columns, less 1.
 */
export const hemSag = (spec: Pick<HemSpec, 'arc' | 'sides'>): number => {
  const [from, to] = spec.arc ?? [0, 1]
  return 1 / Math.cos(((to - from) * Math.PI) / spec.sides) - 1
}

/** What the CPU's `pushHem` needs of a hem, which its vertices carry on the GPU (`bake`). */
export interface HemCloth {
  /** The height it hangs from, built. */
  readonly hang: number
  /** `hemSag`. */
  readonly sag: number
  readonly stiffness: HemStiffness
}

/**
 * A hem as figure pieces: the loft with each vertex's place on it (u round, v down from the waist to
 * the hem) as its `uv`, its stiffness, and as its pivot the height it hangs from and its sag
 * (`hemSag`), which `bake` keeps.
 */
export function hemPieces(spec: HemSpec): FigurePiece[] {
  const rings = capeRings(spec.rings, spec.bands)
  const outside = loft(rings, spec.sides, spec.arc ? { arc: spec.arc } : {})
  const across = spec.arc ? spec.sides + 1 : spec.sides
  const top = rings[rings.length - 1]!.y
  const hem = rings[0]!.y
  const uv = new Float32Array(rings.length * across * 2)
  rings.forEach((r, i) => {
    for (let j = 0; j < across; j++) uv.set([j / spec.sides, (top - r.y) / (top - hem)], (i * across + j) * 2)
  })
  outside.setAttribute('uv', new BufferAttribute(uv, 2))
  outside.setAttribute('stiff', new BufferAttribute(new Float32Array(rings.length * across).fill(HEM_STIFFNESS[spec.stiffness].index), 1))
  const more = { pivot: [top, hemSag(spec)] as const, ...(spec.shown ? { shown: spec.shown } : {}) }
  const pieces: FigurePiece[] = [{ geometry: outside, bone: BONE.hem, colour: spec.colour, ...more }]
  const lining = spec.lining !== undefined ? spec.lining : spec.arc ? liningOf(spec) : null
  if (lining !== null) pieces.push({ geometry: insideOf(outside), bone: BONE.hem, colour: lining, ...more })
  return pieces
}

/**
 * How far a hem stands off a leg past the leg's own radius, metres, where its vertex is pushed out
 * (near the waist, where a column cannot swing): half a cape's, as a skirt lies closer.
 */
export const HEM_MARGIN = 0.02
/** How far down a hem it stops turning with the upper body (v, 0 the waist, 1 the hem): above it, it stays on the waist. */
export const HEM_FOLLOW = 0.5
/**
 * How much of a thigh, from the hip, the columns' swing passes over: its top sits inside the hips,
 * where a hem hugs the body, and close under the waist it called for the whole swing (a standing
 * robe's hem stood 9 cm out at the street level). The push off the leg still keeps the hem off it.
 */
const HEM_THIGH_TOP = 0.4
/** Radians below its most at which a column's swing starts easing into it (`hemEase`). */
const HEM_EASE = 0.08
/**
 * A foot as a capsule from heel to toe, metres at a build of 1 (the shoe's wedge in `figure.ts`, 7.5
 * cm behind the ankle to 14.5 cm in front): without it the leading toe and the trailing heel showed
 * through a robe's hem by 5.8 cm at a stride of 0.3.
 */
const HEM_FOOT = { y: 0.04, heel: -0.035, toe: 0.1, radius: 0.055 } as const

/**
 * The legs a hem keeps off, right then left, thigh, shin and foot each, from `limbsOf`'s thighs and
 * shins and the feet turned with the shins (`CLOTH_VERTEX`); and the same standing straight.
 */
export function hemLegsOf(limbs: Limbs, hip: number): { readonly posed: readonly Capsule[]; readonly standing: readonly Capsule[] } {
  const tall = hip / JOINT.hip
  const girth = limbs.capsules[LIMB.thighR]!.radius / THIGH
  const posed: Capsule[] = []
  const standing: Capsule[] = []
  for (const [thigh, shin] of [
    [LIMB.thighR, LIMB.shinR],
    [LIMB.thighL, LIMB.shinL],
  ] as const) {
    const t = limbs.capsules[thigh]!
    const s = limbs.capsules[shin]!
    const x = t.a[0]
    // The shin's turn from hanging straight down, about x: a foot turns with it about the ankle.
    const dy = s.b[1] - s.a[1]
    const dz = s.b[2] - s.a[2]
    const turnBy = Math.atan2(-dz, -dy)
    const c = Math.cos(turnBy)
    const sn = Math.sin(turnBy)
    const ankle = 0.1 * tall
    const at = (z: number): Vec3 => {
      const y = HEM_FOOT.y * tall - ankle
      return [x, s.b[1] + y * c - z * sn, s.b[2] + y * sn + z * c]
    }
    const foot = HEM_FOOT.radius * girth
    posed.push(t, s, { a: at(HEM_FOOT.heel * girth), b: at(HEM_FOOT.toe * girth), radius: foot })
    const knee = JOINT.knee * tall
    standing.push(
      { a: [x, hip, 0], b: [x, knee, 0], radius: t.radius },
      { a: [x, knee, 0], b: [x, ankle, 0], radius: s.radius },
      { a: [x, HEM_FOOT.y * tall, HEM_FOOT.heel * girth], b: [x, HEM_FOOT.y * tall, HEM_FOOT.toe * girth], radius: foot },
    )
  }
  return { posed, standing }
}

const f = (v: number) => v.toFixed(5)

/**
 * The hem's part of the cast's vertex hook, after the cape's (it calls the cape's `capeMotion`,
 * `capeSwing` and `capeExit`). In the hips' frame, the legs as the cape rebuilds them: the column
 * through the vertex takes its share of the cape's motion and wind, tilting the hem as a whole, then
 * swings out about the waist until it clears the thighs and shins, as far as its stiffness lets it;
 * the vertex is then pushed off any leg still round it. Near the waist it turns with the upper body
 * again, as the waist does.
 */
const HEM_HEAD = /* glsl */ `
  // A column's swing, eased into its most from ${f(HEM_EASE)} radians below it: stopped sharp there, a
  // robe's hem kicked 12% harder a frame at a run. It starts sharp: eased in, it fell short by as much
  // all the way, and let the trailing heel through ten times as often.
  float hemEase(float x, float most) {
    float w = ${f(HEM_EASE)};
    float lo = max(x, 0.0);
    float s = min(lo - (most - w), 2.0 * w);
    return s <= 0.0 ? lo : most - w + s - s * s / (4.0 * w);
  }
  // The shortest move that takes q out of a capsule from a to b of radius r (none if outside it).
  vec3 hemExit(vec3 q, vec3 a, vec3 b, float r) {
    vec3 ab = b - a;
    float h = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
    vec3 w = q - (a + ab * h);
    float far = length(w);
    return far < r ? w * ((r - far) / max(far, 1e-5)) : vec3(0.0);
  }`
const HEM_BODY = /* glsl */ `
  if (bone == 10 && gait.w < 0.5) {
    mat3 hemBack = transpose(T);
    vec3 hq = hemBack * (p - hips) + hips;
    vec3 hn = hemBack * n;
    float hemGirth = aPrint.y;
    int hemStiff = int(aPrint.x + 0.5);
    float hemMost = hemStiff == 0 ? ${f(STIFFNESS[0]!.most)} : hemStiff == 1 ? ${f(STIFFNESS[1]!.most)} : ${f(STIFFNESS[2]!.most)};
    float hemMotion = hemStiff == 0 ? ${f(STIFFNESS[0]!.motion)} : hemStiff == 1 ? ${f(STIFFNESS[1]!.motion)} : ${f(STIFFNESS[2]!.motion)};
    float hemWind = hemStiff == 0 ? ${f(STIFFNESS[0]!.wind)} : hemStiff == 1 ? ${f(STIFFNESS[1]!.wind)} : ${f(STIFFNESS[2]!.wind)};
    // The thighs, shins and feet, right then left, as the cape's hook builds the legs but left in the
    // hips' frame; and the same standing straight.
    vec3 la[6];
    vec3 lb[6];
    float lr[6];
    vec3 sa[6];
    vec3 sb[6];
    float hemTall = act.w / ${f(JOINT.hip)};
    float hemC = cos(gait.y + 0.35);
    vec3 hemHip = vec3(0.0, act.w, 0.0);
    vec3 hemKnee = vec3(0.0, ${f(JOINT.knee)} * hemTall, 0.0);
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? -1.0 : 1.0;
      mat3 L = rotX((k == 0 ? swing : -swing) - legs);
      float u = max(0.0, k == 0 ? -hemC : hemC);
      mat3 K = rotX(knees + 1.8 * gait.z * u * sqrt(u));
      vec3 hip = vec3(s * aPivot.z, act.w, 0.0);
      vec3 knee = vec3(s * aPivot.z, hemKnee.y, 0.0);
      vec3 ankle = vec3(s * aPivot.z, 0.1 * hemTall, 0.0);
      vec3 heel = vec3(s * aPivot.z, ${f(HEM_FOOT.y)} * hemTall, ${f(HEM_FOOT.heel)} * hemGirth);
      vec3 toe = vec3(s * aPivot.z, ${f(HEM_FOOT.y)} * hemTall, ${f(HEM_FOOT.toe)} * hemGirth);
      sa[k * 3] = hip; sb[k * 3] = knee;
      sa[k * 3 + 1] = knee; sb[k * 3 + 1] = ankle;
      sa[k * 3 + 2] = heel; sb[k * 3 + 2] = toe;
      la[k * 3] = hip; lb[k * 3] = L * (knee - hemHip) + hemHip;
      la[k * 3 + 1] = lb[k * 3]; lb[k * 3 + 1] = L * (K * (ankle - hemKnee) + hemKnee - hemHip) + hemHip;
      la[k * 3 + 2] = L * (K * (heel - hemKnee) + hemKnee - hemHip) + hemHip;
      lb[k * 3 + 2] = L * (K * (toe - hemKnee) + hemKnee - hemHip) + hemHip;
      lr[k * 3] = ${f(THIGH)} * hemGirth; lr[k * 3 + 1] = ${f(SHIN)} * hemGirth; lr[k * 3 + 2] = ${f(HEM_FOOT.radius)} * hemGirth;
    }
    vec2 ho = vec2(hq.x, hq.z - ${f(CAPE_AXIS_Z)});
    vec3 hd = vec3(ho / max(length(ho), 1e-5), 0.0).xzy;
    vec3 he = vec3(-hd.z, 0.0, hd.x);
    vec3 ht = cross(he, hn);
    ht *=(ht.y > 0.0 ? -1.0 : 1.0) / max(length(ht), 1e-5);
    float hv = clamp(aBend.y, 0.0, 1.0);
    // The push off the legs standing straight, taken from the push below likewise.
    float hemPushBy = ${f(HEM_MARGIN)} + length(ho) * aPivot.x;
    float hemRestPush = 0.0;
    for (int k = 0; k < 6; k++) hemRestPush = max(hemRestPush, length(hemExit(hq, sa[k], sb[k], lr[k] + hemPushBy)));
    if (hq.y < aPivot.y - 0.02 && ht.y < -0.3) {
      float down = (aPivot.y - hq.y) / -ht.y;
      vec3 H = hq - ht * down;
      // What the legs standing straight would already ask of the column: the room the garment leaves
      // round them is less than the margins. Only the swing past it is taken, so it hangs at rest as made.
      float hemRest = 0.0;
      for (int k = 0; k < 6; k++) {
        vec3 from = k == 0 || k == 3 ? mix(sa[k], sb[k], ${f(HEM_THIGH_TOP)}) : sa[k];
        hemRest = max(hemRest, capeSwing(H, ht, hd, from, sb[k], lr[k] + ${f(SWING_MARGIN)}, aPivot.x));
      }
      // The cape's motion and wind, a share by the hem's stiffness, the wind whole (no turn round the body).
      float hemWeight;
      float hemYaw;
      vec4 hemRipple;
      vec4 motion = capeMotion(place, gait, cloth, act.y, false, hemWeight, hemYaw, hemRipple);
      vec2 w = (motion.xy * hemMotion + vec2(motion.z + hemYaw, motion.w) * hemWind) * hv;
      float m = length(w);
      if (m > 1e-5) {
        vec3 k = normalize(vec3(-w.y, 0.0, w.x));
        float cm = cos(m), sm = sin(m);
        vec3 r = hq - H;
        hq = H + r * cm + cross(k, r) * sm + k * dot(k, r) * (1.0 - cm);
        hn = hn * cm + cross(k, hn) * sm + k * dot(k, hn) * (1.0 - cm);
        ht = ht * cm + cross(k, ht) * sm + k * dot(k, ht) * (1.0 - cm);
        ho = vec2(hq.x, hq.z - ${f(CAPE_AXIS_Z)});
        hd = vec3(ho / max(length(ho), 1e-5), 0.0).xzy;
        he = vec3(-hd.z, 0.0, hd.x);
      }
      float angle = 0.0;
      for (int k = 0; k < 6; k++) {
        vec3 from = k == 0 || k == 3 ? mix(la[k], lb[k], ${f(HEM_THIGH_TOP)}) : la[k];
        angle = max(angle, capeSwing(H, ht, hd, from, lb[k], lr[k] + ${f(SWING_MARGIN)}, aPivot.x));
      }
      angle = hemEase(angle - hemRest, hemMost);
      float cs = cos(angle), sn = sin(angle);
      vec3 r = hq - H;
      float a = dot(r, hd), b = r.y;
      hq = H + he * dot(r, he) + hd * (a * cs - b * sn) + vec3(0.0, a * sn + b * cs, 0.0);
      float na = dot(hn, hd), nb = hn.y;
      hn = he * dot(hn, he) + hd * (na * cs - nb * sn) + vec3(0.0, na * sn + nb * cs, 0.0);
    }
    // Off each leg the shortest way, not straight out as a cape is: straight out from the body ran the
    // front of a seated figure's skirt the whole length of the level thigh, 63 cm to the knee; the
    // shortest way lays it over the thigh, a lap.
    vec3 hemPush = vec3(0.0);
    for (int k = 0; k < 6; k++) {
      vec3 away = hemExit(hq, la[k], lb[k], lr[k] + hemPushBy);
      if (dot(away, away) > dot(hemPush, hemPush)) hemPush = away;
    }
    float hemPushed = length(hemPush);
    if (hemPushed > hemRestPush) hq += hemPush * ((hemPushed - hemRestPush) / hemPushed);
    float hemFollow = smoothstep(0.0, ${f(HEM_FOLLOW)}, hv);
    p = mix(T * (hq - hips) + hips, hq, hemFollow);
    n = normalize(mix(T * hn, hn, hemFollow));
  }`

/**
 * The cast's vertex hook for capes and hems together (`CastOptions.vertex` takes one): the cape's
 * (`CAPE_VERTEX`), then the hem's.
 */
export const CLOTH_VERTEX: Hook = {
  head: `${CAPE_VERTEX.head ?? ''}${HEM_HEAD}`,
  body: `${CAPE_VERTEX.body ?? ''}${HEM_BODY}`,
}

/** `hemEase` in `CLOTH_VERTEX`. */
function ease(x: number, most: number): number {
  const w = HEM_EASE
  const lo = Math.max(x, 0)
  const s = Math.min(lo - (most - w), 2 * w)
  return s <= 0 ? lo : most - w + s - (s * s) / (4 * w)
}

/** `hemExit` in `CLOTH_VERTEX`: the shortest move out of a capsule grown by `by`. */
function exitNearest(q: Vec3, c: Capsule, by: number): Vec3 {
  const ab = [c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]]
  const h = Math.min(1, Math.max(0, dot([q[0] - c.a[0], q[1] - c.a[1], q[2] - c.a[2]], ab) / Math.max(dot(ab, ab), 1e-8)))
  const w: Vec3 = [q[0] - c.a[0] - ab[0]! * h, q[1] - c.a[1] - ab[1]! * h, q[2] - c.a[2] - ab[2]! * h]
  const far = Math.hypot(...w)
  const r = c.radius + by
  if (far >= r) return [0, 0, 0]
  const k = (r - far) / Math.max(far, 1e-5)
  return [w[0] * k, w[1] * k, w[2] * k]
}

/**
 * A point of a hem moved and kept off a figure's legs, on the CPU (`CLOTH_VERTEX`): `q` and its
 * normal where it hangs at rest (`bake`d, in the hips' frame), `v` how far down the hem it is, the
 * hem it is on, `limbs` from `limbsOf` for the frame, `hip` the hips' height, and the cape's motion
 * for the wearer (`capeMotion`). Returns where the cast draws it, before the figure's place and turn.
 */
export function pushHem(q: Vec3, normal: Vec3, v: number, hem: HemCloth, limbs: Limbs, hip: number, motion: CapeSwing = CAPE_STILL): Vec3 {
  const { hang, sag } = hem
  const stiff = HEM_STIFFNESS[hem.stiffness]
  const { posed: legs, standing } = hemLegsOf(limbs, hip)
  // The swing passes over a thigh's top (`HEM_THIGH_TOP`): every third capsule is a thigh.
  const swung = (c: Capsule, k: number): Vec3 => (k % 3 === 0 ? [c.a[0] + (c.b[0] - c.a[0]) * HEM_THIGH_TOP, c.a[1] + (c.b[1] - c.a[1]) * HEM_THIGH_TOP, c.a[2] + (c.b[2] - c.a[2]) * HEM_THIGH_TOP] : c.a)
  let { d, e } = outward(q)
  let p: Vec3 = [q[0], q[1], q[2]]
  let t = cross(e, normal)
  const length = Math.hypot(t[0], t[1], t[2]) || 1e-5
  const sign = t[1] > 0 ? -1 : 1
  for (let i = 0; i < 3; i++) t[i] = (t[i]! * sign) / length
  const down = Math.min(1, Math.max(0, v))
  // The push off the legs standing straight (`CLOTH_VERTEX`).
  const pushBy = HEM_MARGIN + Math.hypot(p[0], p[2] - CAPE_AXIS_Z) * sag
  let restPush = 0
  for (const c of standing) restPush = Math.max(restPush, Math.hypot(...exitNearest(p, c, pushBy)))
  if (p[1] < hang - 0.02 && t[1] < -0.3) {
    const along = (hang - p[1]) / -t[1]
    const H: Vec3 = [p[0] - t[0] * along, p[1] - t[1] * along, p[2] - t[2] * along]
    // What the legs standing straight would already ask (`CLOTH_VERTEX`).
    let rest = 0
    standing.forEach((c, k) => {
      rest = Math.max(rest, swingFor(H, t, d, swung(c, k), c.b, c.radius + SWING_MARGIN, sag))
    })
    const wx = (motion.gait[0] * stiff.motion + (motion.wind[0] + motion.yaw) * stiff.wind) * down
    const wz = (motion.gait[1] * stiff.motion + motion.wind[1] * stiff.wind) * down
    const m = Math.hypot(wx, wz)
    if (m > 1e-5) {
      const k: Vec3 = [-wz / m, 0, wx / m]
      const r = turn([p[0] - H[0], p[1] - H[1], p[2] - H[2]], k, m)
      p = [H[0] + r[0], H[1] + r[1], H[2] + r[2]]
      t = turn(t, k, m)
      ;({ d, e } = outward(p))
    }
    let angle = 0
    legs.forEach((c, k) => {
      angle = Math.max(angle, swingFor(H, t, d, swung(c, k), c.b, c.radius + SWING_MARGIN, sag))
    })
    angle = ease(angle - rest, stiff.most)
    const cs = Math.cos(angle)
    const sn = Math.sin(angle)
    const r = [p[0] - H[0], p[1] - H[1], p[2] - H[2]]
    const a = dot(r, d)
    const b = r[1]!
    const round = dot(r, e)
    const ra = a * cs - b * sn
    p = [H[0] + e[0] * round + d[0] * ra, H[1] + a * sn + b * cs, H[2] + e[2] * round + d[2] * ra]
  }
  let push: Vec3 = [0, 0, 0]
  for (const c of legs) {
    const away = exitNearest(p, c, pushBy)
    if (dot(away, away) > dot(push, push)) push = away
  }
  const pushed = Math.hypot(...push)
  if (pushed > restPush) for (let i = 0; i < 3; i++) p[i] = p[i]! + push[i]! * ((pushed - restPush) / pushed)
  const follow = smoothstep(0, HEM_FOLLOW, down)
  const turned = apply(limbs.torso, [p[0], p[1] - hip, p[2]])
  return [turned[0] + (p[0] - turned[0]) * follow, turned[1] + hip + (p[1] - turned[1] - hip) * follow, turned[2] + (p[2] - turned[2]) * follow]
}
