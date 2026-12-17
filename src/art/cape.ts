import { BufferAttribute, type BufferGeometry } from 'three'
import { BONE, deform, HAND, JOINT, loft, type Build, type CapeFrame, type FigurePiece, type Rgb, type Ring, type Role } from './figure'
import { apply, LIMB, transpose, type Limbs, type Vec3 } from './limbs'
import type { Hook } from './toon'
import { gustOf } from './gust'
import { GUST_GLSL } from './wind'

/**
 * Capes: cloth hung from a person's shoulders down their back, on its own bone (`BONE.cape`) so the
 * cast's vertex hook can swing it, blow it and keep it off the arms and legs while the body under it
 * walks and works (`docs/modules/art.md`, "Capes"). A cape is an arc of rings, as a cloak loft is, with
 * each vertex's place on the cape (u across, v down) in its `uv`, which `template` keeps in `aBend`.
 */

export interface CapeSpec {
  /** Rings from the hem up to the shoulders' back edge, in reference space (`loft`): the cape is the arc of each. */
  readonly rings: readonly Ring[]
  /** The part of each ring it covers, as turns from the front toward +x (`loft`): `[0.27, 0.73]` hangs behind. */
  readonly arc: readonly [number, number]
  /** Columns across. */
  readonly sides: number
  /**
   * Bands down: the tallest gaps between the rings are halved until there are this many, so the cape
   * bends smoothly where it hangs longest. Never fewer than the rings give.
   */
  readonly bands: number
  readonly colour: Role | Rgb
  /**
   * Its inside: the outside's colour by default, a shade darker if that is a colour of its own; null
   * for none (one-sided, its inside never drawn, as the toon surface culls back faces).
   */
  readonly lining?: Role | Rgb | null
  /** Shown only while the figure's `show` mask has this bit (`FigurePiece.shown`). */
  readonly shown?: number
}

/** How much darker a lining of its own colour is than the outside: the inside of a cape is in its shadow. */
const LINING_SHADE = 0.7
const shade = ([r, g, b]: Rgb): Rgb => [r * LINING_SHADE, g * LINING_SHADE, b * LINING_SHADE]

/** The rings with the tallest gaps halved until there are `bands` gaps: a ring between two is their mean. */
export function capeRings(rings: readonly Ring[], bands: number): Ring[] {
  const out = [...rings]
  while (out.length - 1 < bands) {
    let tallest = 0
    for (let i = 1; i + 1 < out.length; i++) if (out[i + 1]!.y - out[i]!.y > out[tallest + 1]!.y - out[tallest]!.y) tallest = i
    const a = out[tallest]!
    const b = out[tallest + 1]!
    out.splice(tallest + 1, 0, { y: (a.y + b.y) / 2, rx: (a.rx + b.rx) / 2, rz: (a.rz + b.rz) / 2, x: ((a.x ?? 0) + (b.x ?? 0)) / 2, z: ((a.z ?? 0) + (b.z ?? 0)) / 2 })
  }
  return out
}

/**
 * A cape and its lining as figure pieces. The lining is the same surface wound the other way, so the
 * outside is drawn from behind and the lining from in front, each culling the other, and both move
 * alike as they share every vertex's place.
 */
export function capePieces(spec: CapeSpec): FigurePiece[] {
  const rings = capeRings(spec.rings, spec.bands)
  const outside = loft(rings, spec.sides, { arc: spec.arc })
  const across = spec.sides + 1
  const top = rings[rings.length - 1]!.y
  const hem = rings[0]!.y
  const uv = new Float32Array(rings.length * across * 2)
  rings.forEach((r, i) => {
    for (let j = 0; j < across; j++) uv.set([j / spec.sides, (top - r.y) / (top - hem)], (i * across + j) * 2)
  })
  outside.setAttribute('uv', new BufferAttribute(uv, 2))
  const pieces: FigurePiece[] = [{ geometry: outside, bone: BONE.cape, colour: spec.colour, ...(spec.shown ? { shown: spec.shown } : {}) }]
  const lining = liningOf(spec)
  if (lining === null) return pieces
  pieces.push({ geometry: insideOf(outside), bone: BONE.cape, colour: lining, ...(spec.shown ? { shown: spec.shown } : {}) })
  return pieces
}

/** A lining's colour (`CapeSpec.lining`): the outside's by default, a shade darker if that is a colour of its own. */
export const liningOf = (spec: { readonly colour: Role | Rgb; readonly lining?: Role | Rgb | null }): Role | Rgb | null =>
  spec.lining !== undefined ? spec.lining : typeof spec.colour === 'string' ? spec.colour : shade(spec.colour)

/** The same surface wound the other way, its normals turned in: drawn from the other side. */
export function insideOf(outside: BufferGeometry): BufferGeometry {
  const inside = outside.clone()
  const index = inside.index!
  for (let i = 0; i < index.count; i += 3) {
    const b = index.getX(i + 1)
    index.setX(i + 1, index.getX(i + 2))
    index.setX(i + 2, b)
  }
  const normal = inside.attributes.normal!
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i))
  return inside
}

/** Points across and down a cape's lattice (`physics/cloth.ts`, which `art` may not import). */
export const CAPE_LATTICE = 4

/**
 * Where a cape's lattice hangs at rest for a build: 4 rows of 4 points from the top ring (pinned) to
 * the hem, at u and v of 0, 1/3, 2/3 and 1 (`capePieces`' places), row by row from the top, three
 * numbers a point, in the figure's own frame (`deform`ed as the cape's vertices are).
 */
export function capeLattice(spec: Pick<CapeSpec, 'rings' | 'arc'>, build: Build): Float32Array {
  const rings = spec.rings
  const top = rings[rings.length - 1]!.y
  const hem = rings[0]!.y
  const out = new Float32Array(CAPE_LATTICE * CAPE_LATTICE * 3)
  const pt = [0, 0, 0]
  for (let j = 0; j < CAPE_LATTICE; j++) {
    const y = top - (j / (CAPE_LATTICE - 1)) * (top - hem)
    let k = 0
    while (k + 2 < rings.length && rings[k + 1]!.y < y) k++
    const a = rings[k]!
    const b = rings[k + 1]!
    const f = Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y)))
    const at = (from: number, to: number) => from + (to - from) * f
    const rx = at(a.rx, b.rx)
    const rz = at(a.rz, b.rz)
    const cx = at(a.x ?? 0, b.x ?? 0)
    const cz = at(a.z ?? 0, b.z ?? 0)
    for (let i = 0; i < CAPE_LATTICE; i++) {
      const turn = (spec.arc[0] + ((spec.arc[1] - spec.arc[0]) * i) / (CAPE_LATTICE - 1)) * Math.PI * 2
      deform(build, BONE.cape, cx + Math.sin(turn) * rx, y, cz + Math.cos(turn) * rz, pt)
      out.set(pt, (j * CAPE_LATTICE + i) * 3)
    }
  }
  return out
}

/**
 * What a simulated cape's lattice keeps off (`ClothBody` in `physics/cloth.ts`), in the upper body's
 * own frame as `CAPE_VERTEX` builds it: the back, from the hips to the shoulders, and the thighs and
 * shins as capsules, 7 numbers each. The arms are the shader's: it keeps a lattice's moves from sliding
 * forward round the body, which is how a cape reaches an arm (with the arms here as well, 30% more
 * time a step for none fewer through).
 */
export function capeBodyOf(limbs: Limbs, frame: CapeFrame, hip: number, capsules = new Float32Array(CAPE_LEGS.length * 7)) {
  // Into the upper body's frame: the transpose of its turn, about the hips (row-major, so m[c * 3 + r]).
  const m = limbs.torso
  const into = (v: Vec3, at: number) => {
    const y = v[1] - hip
    capsules[at] = m[0] * v[0] + m[3] * y + m[6] * v[2]
    capsules[at + 1] = m[1] * v[0] + m[4] * y + m[7] * v[2] + hip
    capsules[at + 2] = m[2] * v[0] + m[5] * y + m[8] * v[2]
  }
  for (let i = 0; i < CAPE_LEGS.length; i++) {
    const c = limbs.capsules[CAPE_LEGS[i]!]!
    into(c.a, i * 7)
    into(c.b, i * 7 + 3)
    capsules[i * 7 + 6] = c.radius
  }
  return {
    backX: (BACK_X / JOINT.shoulderX) * frame.shoulderX,
    backZ: BACK_Z * frame.girth,
    backBottom: hip,
    backTop: frame.shoulderY,
    capsules,
    count: CAPE_LEGS.length,
  }
}
const CAPE_LEGS = [LIMB.thighR, LIMB.shinR, LIMB.thighL, LIMB.shinL] as const

/**
 * How far a cape stands off a limb, metres, past the limb's own radius: the edge of a cape over a
 * swinging arm bulges round it rather than showing the arm through the gap between two vertices. At
 * 3.5 cm an upper arm swung back at a run in a gale showed by 5.1 mm (the lab's limit is 5).
 */
export const CAPE_MARGIN = 0.04
/**
 * The same for a column's swing (`CAPE_VERTEX`). A column swung whole stands off the limb's points
 * exactly, as its triangles follow it, so it needs little: a cape's edge hangs 1 cm off a forearm at
 * rest, and the full margin swung it 6 cm out at the hem on a figure standing still.
 */
export const SWING_MARGIN = 0.01
/** The body's middle line seen from above (z, metres): a cape is pushed straight out from it. */
export const CAPE_AXIS_Z = -0.02
/** Limb radii at a girth of 1, metres: `limbs.ts`'s, so the push and the lab's count agree. */
const UPPER = 0.05
const FIST = 0.05
export const THIGH = 0.085
export const SHIN = 0.058
/** The torso's half-breadth at the shoulders and its half-depth at a build of 1, for the back. */
const BACK_X = 0.178
const BACK_Z = 0.126
/**
 * Metres below the hang line a limb must be for the column to swing about it: from none at the first
 * to whole at the second. A column swings whole, so a push at its top is multiplied at its hem: 8 cm,
 * with the full margin, threw a standing figure's hem 27 cm out over its upper arm; 25 cm let a
 * swinging elbow through a local cape, whose rows are a metre apart. Nearer than this the vertex's
 * own push (`capeExit`) clears the limb. All at once at 15 cm, a column swung far out in a storm
 * snapped 20 cm in a frame as a forearm crossed it; faded in from 15 to 25, an upper arm in a full
 * wind showed through by 7 mm.
 */
const SWING_NEAR = [0.1, 0.2] as const
/** The most a limb swings a column out, radians (about 52 degrees): a cape kicked, not thrown. */
const SWING_MOST = 0.9
/**
 * How far round the body from a limb its columns swing whole, radians past the limb's own breadth
 * (about 29 degrees), and over how much more the swing fades (about 20). A limb far out, a heel kicked
 * up behind, falls between two columns' lines: both must swing, or the cape between them shows it.
 * The widest a cape's columns stand apart is about 28 degrees (6 across half a turn, a local cape).
 */
const SWING_WIDE = 0.5
const SWING_FADE = 0.35
/**
 * Points along a limb a column is held off. How far a point stands beyond the column changes evenly
 * along a straight limb, so its ends would do; the share of the swing round the body does not, and a
 * limb crossing several columns needs its middle too.
 */
const SWING_SAMPLES = 5
/**
 * How far a cape must be swinging (radians, its own motion at the hem) before the upper arms swing
 * its columns too, from none to all over this range. Hanging, they rest against it and would flare
 * it; swinging in a gale, a local cape (a row at the shoulders and one at the hem) showed an upper
 * arm by up to 42 mm without them. All at once, at 0.05, the edges jumped 12 mm in a frame.
 */
const SWING_ARMS = [0.03, 0.08] as const

/**
 * How a cape moves with its wearer and the wind, without stepping anything (the closed form, research
 * note 3.4): a swing of the whole cape about its hang line, radians, toward a direction in the
 * figure's frame, made of steady parts the cast's row already holds and one ringing part a game writes
 * when the figure starts, stops or turns (`Actor.cloth`). Each vertex takes the gait's and the ring's
 * swing by the square root of how far down the cape it is (`aBend`'s v), so the shoulders stay put
 * and the hem moves most; the wind's more evenly, by the cape's weight, so a blown cape stays a sheet.
 *
 * The wind's push is `strength * (1 + gust * gustiness * g)`, `g` the shared gust field (`wind.ts`)
 * where the wearer stands: 1.8 at a storm's peak (strength 1, gustiness 1). Past `most` the swing
 * eases off (`most * tanh(swing / most)`) and the wind goes into the ripple, so a storm thrashes a
 * cape rather than holding it out flat. Each wearer's own cape (`capeSeeds`) differs a little in
 * stiffness, weight, gust lag and ripple, from the act's beat the row already holds.
 */
export const CAPE_MOTION = {
  /** Behind a walker, radians a unit of stride: 0.27 at a run (stride 0.6). */
  trail: 0.45,
  /** Side to side at the stride's rhythm, and back and forth at twice it, radians a unit of stride. */
  sway: 0.15,
  bounce: 0.08,
  /** The swing after a start, stop or turn: radians a metre a second of the change, its time to fall to 1/e (s), and its rate (radians a second; 0.9 swings a second). */
  ring: 0.25,
  decay: 0.45,
  rate: 5.5,
  /** Downwind, radians a unit of push; how much a gust adds to the push at full gustiness. */
  wind: 0.7,
  gust: 0.8,
  /** Where the swing eases off, radians: it nears this and never passes it. */
  most: 1.25,
  /**
   * The most a side wind turns the cape round the body at its hem, radians: the wind's sideways
   * swing goes into this turn first, and only past it swings the cape sideways, its windward side
   * wrapping the body. A cape tied at the neck slides round to leeward before it lifts.
   */
  yaw: 0.6,
  /** Metres below the hang line where the turn is whole: a cape's length on the reference body. */
  reach: 0.95,
  /** A wearer's cape against the next: stiffness (a share of the wind's swing), weight (the power the wind's swing is taken by down the cape: lower is heavier and straighter), a gust's lag (s). */
  stiff: [0.8, 1.2],
  weight: [0.25, 0.5],
  lag: 0.5,
  /** The ripple at the hem, metres a unit of push, and its two waves: cycles down the cape and across it (radians), rates (radians a second). The faster wave takes over from a push of 0.8 to 1.8. */
  ripple: 0.04,
  waveDown: [7.5, 12.6],
  waveAcross: [2.5, 4],
  waveRate: [7, 12],
  storm: [0.8, 1.8],
} as const

/** The settings of one wearer's cape (`CAPE_MOTION`), from the act's beat: the same hash in `CAPE_VERTEX`. */
export function capeSeeds(beat: number): { readonly stiff: number; readonly weight: number; readonly lag: number; readonly phase: number } {
  const m = CAPE_MOTION
  const fract = (v: number) => v - Math.floor(v)
  return {
    stiff: m.stiff[0] + (m.stiff[1] - m.stiff[0]) * fract(beat * 7.31 + 0.13),
    weight: m.weight[0] + (m.weight[1] - m.weight[0]) * fract(beat * 5.17 + 0.61),
    lag: m.lag * fract(beat * 3.73 + 0.29),
    phase: beat * 11,
  }
}

/**
 * A cape's motion for a frame (`capeMotion`): what each vertex takes by how far down the cape it is.
 * `gait` (the gait's swing and a ring's) and `wind`, radians toward the figure's own x (its left)
 * and z (ahead); `yaw` the wind's turn round the body at the hem, radians (toward +x behind it);
 * `weight` the power the wind's are taken by; `ripple` its size at the hem (metres), its two waves'
 * phases now, and the faster wave's share.
 */
export interface CapeSwing {
  readonly gait: readonly [number, number]
  readonly wind: readonly [number, number]
  readonly yaw: number
  readonly weight: number
  readonly ripple: readonly [number, number, number, number]
}

/** A cape hanging still. */
export const CAPE_STILL: CapeSwing = { gait: [0, 0], wind: [0, 0], yaw: 0, weight: 0.5, ripple: [0, 0, 0, 0] }

/**
 * Seconds after a start, stop or turn until a cape's ring is under 1 cm at its hem: e^(-t / 0.45) is
 * 1.2% at 2 s, 4 mm on a metre's cape stopping from a walk. A still stage draws until then (`capeRestless`).
 */
export const CAPE_SETTLE = 2

/** What of an actor a cape's motion reads (`cast.ts` `Actor`). */
export interface CapeWearer {
  readonly x: number
  readonly z: number
  readonly heading: number
  readonly phase: number
  readonly stride: number
  readonly beat: number
  readonly cloth: readonly [number, number, number, number]
}

/**
 * The wind capes blow in, as `uCapeWind` holds it: where it blows to (world x, z), strength 0 calm
 * to 1 a gale, gustiness 0 steady (a still stage) to 1 squally.
 */
export type CapeWind = readonly [number, number, number, number]

/** The wind's push on `a`'s cape now (1 a gale's steady push), its gust read `lag` seconds early: `metre` is world units a metre. */
export function capePush(a: Pick<CapeWearer, 'x' | 'z'>, time: number, wind: CapeWind, metre: number, lag: number): number {
  const m = metre > 0 ? metre : 1
  return wind[2] * (1 + CAPE_MOTION.gust * wind[3] * gustOf(a.x / m, a.z / m, time - lag, wind[0], wind[1]))
}

/**
 * A cape's motion for a frame (`capeMotion` in `CAPE_VERTEX`). `time` is the stage clock, `metre` the
 * world units a metre the gust field is read in. A simulated cape (`simulated`) takes only the gait's
 * sway and the ripple: its lattice moves with the rest.
 */
export function capeMotion(a: CapeWearer, time: number, wind: CapeWind, metre = 1, simulated = false): CapeSwing {
  const m = CAPE_MOTION
  const own = capeSeeds(a.beat)
  const push = capePush(a, time, wind, metre, own.lag)
  const storm = smoothstep(m.storm[0], m.storm[1], push)
  const ripple = [m.ripple * push, m.waveRate[0] * time + own.phase, m.waveRate[1] * time + own.phase * 1.7, storm] as const
  if (simulated) return { gait: capeGait(a), wind: [0, 0], yaw: 0, weight: own.weight, ripple }
  let x = m.sway * Math.sin(a.phase) * a.stride
  let z = -m.trail * a.stride + m.bounce * Math.cos(2 * a.phase) * a.stride
  const since = time - a.cloth[1]
  const ring = since >= 0 ? Math.exp(-since / m.decay) * Math.sin(m.rate * since) : 0
  // The body's change of speed; the cape lags it, so swings the other way.
  x -= m.ring * a.cloth[3] * ring
  z -= m.ring * a.cloth[2] * ring
  const c = Math.cos(a.heading)
  const s = Math.sin(a.heading)
  const blown = m.wind * own.stiff * push
  const wx = (c * wind[0] - s * wind[1]) * blown
  const wz = (s * wind[0] + c * wind[1]) * blown
  // Eased off together toward `most`: smooth however hard it blows.
  const whole = Math.hypot(x + wx, z + wz)
  const k = whole > 1e-6 ? (m.most * Math.tanh(whole / m.most)) / whole : 1
  // Sideways, a turn round the body up to `yaw`; past it, a lift of the leeward side.
  const yaw = m.yaw * Math.tanh((wx * k) / m.yaw)
  return { gait: [x * k, z * k], wind: [wx * k - yaw, wz * k], yaw, weight: own.weight, ripple }
}

/** The gait's own sway and bounce (`capeGait` in `CAPE_VERTEX`): all a simulated cape takes of `capeMotion`. */
export const capeGait = (a: Pick<CapeWearer, 'phase' | 'stride'>): [number, number] => [
  CAPE_MOTION.sway * Math.sin(a.phase) * a.stride,
  CAPE_MOTION.bounce * Math.cos(2 * a.phase) * a.stride,
]

/**
 * A simulated cape's lattice moves (point minus rest, `capeLattice`'s order) taken at a place on the
 * cape, u across and v down: `capeLattice` in `CAPE_VERTEX`.
 */
export function capeLatticeAt(moved: ArrayLike<number>, u: number, v: number): Vec3 {
  const n = CAPE_LATTICE - 1
  const fu = Math.min(1, Math.max(0, u)) * n
  const fv = Math.min(1, Math.max(0, v)) * n
  const i = Math.min(Math.floor(fu), n - 1)
  const j = Math.min(Math.floor(fv), n - 1)
  const su = fu - i
  const sv = fv - j
  const at = (a: number, b: number, c: number) => moved[(b * CAPE_LATTICE + a) * 3 + c]!
  const out: Vec3 = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    const top = at(i, j, c) + (at(i + 1, j, c) - at(i, j, c)) * su
    const bottom = at(i, j + 1, c) + (at(i + 1, j + 1, c) - at(i, j + 1, c)) * su
    out[c] = top + (bottom - top) * sv
  }
  return out
}

/**
 * Whether a cape is still ringing from its last start, stop or turn: a still stage keeps drawing
 * while any is (render on demand). Walking or gusting capes move with a stage that draws anyway.
 */
export const capeRestless = (cloth: readonly [number, number, number, number], time: number): boolean =>
  (cloth[2] !== 0 || cloth[3] !== 0) && time - cloth[1] >= 0 && time - cloth[1] < CAPE_SETTLE

const f = (v: number) => v.toFixed(5)

/**
 * The cast's vertex hook for capes (`CastOptions.vertex`): each cape vertex brought into the upper
 * body's own frame (the cape turns with it), kept off the arms, legs and back, and turned back. The
 * limbs are rebuilt from the numbers the pose has already worked out (`cast.ts`) and the figure's
 * frame its vertices carry (`bake`), so the cape clears the arm as drawn in every act.
 *
 * Two moves, both straight out from the body's middle, never toward the nearest surface, so a cape
 * always passes behind and outside a limb (an arm under a cape lifts its edge) and never flips
 * inside. First the vertex's column, the line down the cape through it from the hang line at the
 * shoulders (along the surface, from its normal), swings out about that line until it clears every
 * limb: a column's vertices find the same angle, so the column swings whole and its triangles clear
 * the limb however far apart its rows are (a local cape's are a metre apart). Then the vertex itself
 * is pushed out of any limb still round it, near the shoulders where a column cannot swing.
 * `pushCape` is the same on the CPU, for a lab's count and a simulation's hem.
 */
export const CAPE_VERTEX: Hook = {
  head: /* glsl */ `
  // The wind capes blow in: where it blows to (world x, z), strength 0 to 1, gustiness 0 (a still
  // stage) to 1; and the world units a metre the gust field is read in (0, not given, is 1).
  uniform vec4 uCapeWind;
  uniform float uWindMetre;
  ${GUST_GLSL}
  // The gait's own sway and bounce, which a lattice does not simulate.
  vec2 capeGait(vec4 gait) {
    return vec2(${f(CAPE_MOTION.sway)} * sin(gait.y), ${f(CAPE_MOTION.bounce)} * cos(2.0 * gait.y)) * gait.z;
  }
  // The cape's motion for the frame (capeMotion on the CPU): the gait's and a ring's swing in .xy, the
  // wind's in .zw, radians toward the figure's x and z; the power the wind's is taken by down the
  // cape; the ripple's size, its waves' phases and the faster's share. The wearer's own stiffness,
  // weight, gust lag and phase come from the act's beat (capeSeeds).
  vec4 capeMotion(vec4 place, vec4 gait, vec4 cloth, float beat, bool simulated, out float weight, out float yaw, out vec4 ripple) {
    yaw = 0.0;
    float stiff = mix(${f(CAPE_MOTION.stiff[0])}, ${f(CAPE_MOTION.stiff[1])}, fract(beat * 7.31 + 0.13));
    weight = mix(${f(CAPE_MOTION.weight[0])}, ${f(CAPE_MOTION.weight[1])}, fract(beat * 5.17 + 0.61));
    float lag = ${f(CAPE_MOTION.lag)} * fract(beat * 3.73 + 0.29);
    float phase = beat * 11.0;
    float metre = uWindMetre > 0.0 ? uWindMetre : 1.0;
    float push = uCapeWind.z * (1.0 + ${f(CAPE_MOTION.gust)} * uCapeWind.w * gustOf(place.xz / metre, uTime - lag, uCapeWind.xy));
    ripple = vec4(${f(CAPE_MOTION.ripple)} * push, ${f(CAPE_MOTION.waveRate[0])} * uTime + phase, ${f(CAPE_MOTION.waveRate[1])} * uTime + phase * 1.7,
      smoothstep(${f(CAPE_MOTION.storm[0])}, ${f(CAPE_MOTION.storm[1])}, push));
    if (simulated) return vec4(capeGait(gait), 0.0, 0.0);
    vec2 g = vec2(${f(CAPE_MOTION.sway)} * sin(gait.y), -${f(CAPE_MOTION.trail)} + ${f(CAPE_MOTION.bounce)} * cos(2.0 * gait.y)) * gait.z;
    float since = uTime - cloth.y;
    float ring = since >= 0.0 ? exp(-since / ${f(CAPE_MOTION.decay)}) * sin(${f(CAPE_MOTION.rate)} * since) : 0.0;
    g -= ${f(CAPE_MOTION.ring)} * vec2(cloth.w, cloth.z) * ring;
    float c = cos(place.w), s = sin(place.w);
    vec2 w = vec2(c * uCapeWind.x - s * uCapeWind.y, s * uCapeWind.x + c * uCapeWind.y) * (${f(CAPE_MOTION.wind)} * stiff * push);
    float whole = length(g + w);
    float k = whole > 1e-6 ? ${f(CAPE_MOTION.most)} * tanh(whole / ${f(CAPE_MOTION.most)}) / whole : 1.0;
    // Sideways, a turn round the body up to its most; past it, a lift of the leeward side.
    yaw = ${f(CAPE_MOTION.yaw)} * tanh(w.x * k / ${f(CAPE_MOTION.yaw)});
    return vec4(g * k, w.x * k - yaw, w.y * k);
  }
  // A simulated cape's lattice (physics/cloth.ts, world/capes.ts): ${CAPE_LATTICE} by ${CAPE_LATTICE} points a row of the
  // texture, each how far it has moved from where it hangs, in the upper body's frame.
  uniform sampler2D uCapeLattice;
  vec3 capeLatticeAt(int row, int i, int j) {
    return texelFetch(uCapeLattice, ivec2(j * ${CAPE_LATTICE} + i, row), 0).xyz;
  }
  vec3 capeLattice(float row, vec2 uv) {
    vec2 at = clamp(uv, 0.0, 1.0) * ${f(CAPE_LATTICE - 1)};
    ivec2 a = ivec2(min(floor(at), vec2(${f(CAPE_LATTICE - 2)})));
    vec2 f = at - vec2(a);
    int r = int(row);
    return mix(mix(capeLatticeAt(r, a.x, a.y), capeLatticeAt(r, a.x + 1, a.y), f.x),
               mix(capeLatticeAt(r, a.x, a.y + 1), capeLatticeAt(r, a.x + 1, a.y + 1), f.x), f.y);
  }
  // How far along d a point q must move to leave a capsule from a to b of radius r: through the
  // cylinder's side along its middle, through a sphere at its ends.
  float capeExit(vec3 q, vec3 d, vec3 a, vec3 b, float r) {
    vec3 ab = b - a;
    float len2 = max(dot(ab, ab), 1e-8);
    float h = clamp(dot(q - a, ab) / len2, 0.0, 1.0);
    vec3 w = q - (a + ab * h);
    float ww = dot(w, w);
    if (ww >= r * r) return 0.0;
    vec3 dp = h > 0.0 && h < 1.0 ? d - ab * (dot(d, ab) / len2) : d;
    float dd = dot(dp, dp);
    if (dd < 1e-6) return r - sqrt(ww);
    float wd = dot(w, dp);
    return (-wd + sqrt(max(0.0, wd * wd - dd * (ww - r * r)))) / dd;
  }
  // The same for an upright elliptic cylinder about the middle line (the back), half-breadths rx and rz.
  float capeExitBack(vec3 q, vec3 d, float rx, float rz) {
    float a = d.x * d.x / (rx * rx) + d.z * d.z / (rz * rz);
    float b = 2.0 * (q.x * d.x / (rx * rx) + q.z * d.z / (rz * rz));
    float c = q.x * q.x / (rx * rx) + q.z * q.z / (rz * rz) - 1.0;
    if (c >= 0.0 || a < 1e-8) return 0.0;
    return (-b + sqrt(max(0.0, b * b - 4.0 * a * c))) / (2.0 * a);
  }
  // The angle a column hanging from H down t must swing out (toward d, about the line through H along
  // e) to pass outside a capsule from a to b of radius r: at each of ${SWING_SAMPLES} points along it, the column
  // must stand r out from it. Columns round the body from a point swing as much, then less. With
  // spread, each column stands that share further out than the limb's far side, so the flat faces
  // between columns clear it too (a hem's, hem.ts; a cape's is 0).
  float capeSwing(vec3 H, vec3 t, vec3 d, vec3 a, vec3 b, float r, float spread) {
    float angle = 0.0;
    for (int i = 0; i < ${SWING_SAMPLES}; i++) {
      vec3 at = mix(a, b, float(i) / ${f(SWING_SAMPLES - 1)});
      float s = dot(at - H, t);
      if (s < ${f(SWING_NEAR[0])}) continue;
      float need = dot(at - (H + t * s), d) + r + (at.x * d.x + (at.z - ${f(CAPE_AXIS_Z)}) * d.z + r) * spread;
      if (need <= 0.0) continue;
      vec2 from = vec2(at.x, at.z - ${f(CAPE_AXIS_Z)});
      float far = max(length(from), 1e-5);
      float around = acos(clamp(dot(from / far, d.xz), -1.0, 1.0)) - asin(min(1.0, r / far));
      float share = 1.0 - smoothstep(${f(SWING_WIDE)}, ${f(SWING_WIDE + SWING_FADE)}, around);
      angle = max(angle, share * smoothstep(${f(SWING_NEAR[0])}, ${f(SWING_NEAR[1])}, s) * asin(min(${f(Math.sin(SWING_MOST))}, need / s)));
    }
    return angle;
  }`,
  body: /* glsl */ `
  if (bone == 9 && gait.w < 0.5) {
    mat3 back = transpose(T);
    vec3 q = back * (p - hips) + hips;
    vec3 nq = back * n;
    vec2 out2 = vec2(q.x, q.z - ${f(CAPE_AXIS_Z)});
    vec3 d = vec3(out2 / max(length(out2), 1e-5), 0.0).xzy;
    vec3 e = vec3(-d.z, 0.0, d.x);
    float girth = aPrint.y;
    // The arms' length as a multiple of the reference body's (not the row's texel of that name).
    float reach = aPrint.x;
    float margin = ${f(CAPE_MARGIN)};
    // The limbs in the upper body's frame, as \`limbsOf\` makes them: upper arm and forearm right and
    // left, then thigh and shin right and left.
    vec3 ca[8];
    vec3 cb[8];
    float cr[8];
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? -1.0 : 1.0;
      float raise = k == 0 ? raiseR : raiseL;
      float turnIn = k == 0 ? inR : -inL;
      mat3 A = rotY(turnIn) * rotX((k == 0 ? -swing : swing) * 0.9 * (k == 0 ? looseR : looseL) * (1.0 - min(1.0, abs(raise))) - raise);
      mat3 F = rotX(-(k == 0 ? elbowR : elbowL));
      vec3 S = vec3(s * aPivot.x, aPivot.y, 0.0);
      float elbowY = aPivot.y + ${f(JOINT.elbow - JOINT.shoulder)} * reach;
      vec3 J = vec3(0.0, elbowY, 0.0);
      vec3 tip = vec3(s * (aPivot.x + ${f(HAND.x - JOINT.shoulderX)} * girth), aPivot.y + ${f(HAND.y - JOINT.shoulder)} * reach - 0.06, ${f(HAND.z)} * girth);
      vec3 E = S + A * vec3(0.0, elbowY - aPivot.y, 0.0);
      ca[k * 2] = S; cb[k * 2] = E; cr[k * 2] = ${f(UPPER)} * girth;
      ca[k * 2 + 1] = E; cb[k * 2 + 1] = S + A * (F * (tip - J) + J - S); cr[k * 2 + 1] = ${f(FIST)} * girth;
    }
    float tall = act.w / ${f(JOINT.hip)};
    vec3 hipJ = vec3(0.0, act.w, 0.0);
    vec3 kneeJ = vec3(0.0, ${f(JOINT.knee)} * tall, 0.0);
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? -1.0 : 1.0;
      // Each leg as the pose has it (gait.ts): its thigh's swing forward and its knee's bend.
      vec3 g = k == 0 ? legR : legL;
      mat3 L = rotX(-g.x - legs);
      mat3 K = rotX(knees + g.y);
      vec3 knee = L * (vec3(s * aPivot.z, kneeJ.y, 0.0) - hipJ) + hipJ;
      vec3 ankle = L * (K * (vec3(s * aPivot.z, 0.1 * tall, 0.0) - kneeJ) + kneeJ - hipJ) + hipJ;
      // The legs stay put as the upper body turns: into its frame with the cape.
      knee = back * (knee - hips) + hips;
      ca[4 + k * 2] = back * (vec3(s * aPivot.z, act.w, 0.0) - hips) + hips; cb[4 + k * 2] = knee; cr[4 + k * 2] = ${f(THIGH)} * girth;
      ca[5 + k * 2] = knee; cb[5 + k * 2] = back * (ankle - hips) + hips; cr[5 + k * 2] = ${f(SHIN)} * girth;
    }
    // The column through the vertex: down the surface (across its normal from the ring's tangent),
    // from where it crosses the hang line at the shoulders' height.
    vec3 t = cross(e, nq);
    t *= (t.y > 0.0 ? -1.0 : 1.0) / max(length(t), 1e-5);
    float rippleOut = 0.0, rippleSlope = 0.0;
    if (q.y < aPivot.y - 0.02 && t.y < -0.3) {
      float down = (aPivot.y - q.y) / -t.y;
      vec3 H = q - t * down;
      bool simulated = cloth.x >= 0.0;
      if (simulated) {
        // Moved as its lattice is: the column turned from where it hung to where the lattice has it,
        // its normal and line with it. Never slid forward, as the closed form: a stop threw a
        // lattice's sides forward over a leaning figure's elbows. Inward, as the closed form's wind,
        // it meets the body and the pushes below wrap it round.
        vec3 shift = capeLattice(cloth.x, aBend.xy);
        vec3 r0 = q - H;
        // Turned, never stretched: the column keeps its length from the hang line, as the closed form's
        // does. Dropping a forward swing's horizontal part alone would leave its rise, and the hem
        // would draw higher, the cape shorter, at every hard stop.
        float strand = length(r0);
        shift.z = min(shift.z, 0.0);
        vec3 r1 = r0 + shift;
        r1 *= strand / max(length(r1), 1e-5);
        vec3 k = cross(r0, r1);
        float sn = length(k), cs = dot(r0, r1);
        if (sn > 1e-7) {
          k /= sn;
          float m = atan(sn, cs);
          float cm = cos(m), sm = sin(m);
          nq = nq * cm + cross(k, nq) * sm + k * dot(k, nq) * (1.0 - cm);
          t = t * cm + cross(k, t) * sm + k * dot(k, t) * (1.0 - cm);
        }
        q = H + r1;
        out2 = vec2(q.x, q.z - ${f(CAPE_AXIS_Z)});
        d = vec3(out2 / max(length(out2), 1e-5), 0.0).xzy;
        e = vec3(-d.z, 0.0, d.x);
      }
      // The cape's own motion. A side wind first turns it round the body, more toward the hem, from
      // nothing at the hang line: it slides round to leeward keeping its width, never through the
      // body. Then it swings about the hang line, more toward the hem, out from the body or round it,
      // never in through it (pushed inward, a column lies against the body). What the turn leaves of
      // the wind lifts the cape downwind; on the windward side, where that lift would swing a column
      // in through the body, the column turns further round instead, so every column goes downwind
      // together and the cape stays one sheet: lifted on the leeward side alone, it fanned open to
      // over twice its width, and swung in on the windward side, a cape of two rows (the local
      // level's) let the forearm through. A push forward (a tailwind, a stop) only presses: slid
      // forward round the body, each side its own way, the columns would part over an arm or a leg.
      // The gait's swing is taken by the square root of how far down the cape a vertex is, the
      // wind's by the cape's weight. A simulated cape takes only the gait's and the ripple.
      float weight;
      float yaw;
      vec4 ripple;
      vec4 motion = capeMotion(place, gait, cloth, act.y, simulated, weight, yaw, ripple);
      float v = clamp(aBend.y, 0.0, 1.0);
      vec2 blown = vec2(motion.z, min(motion.w, 0.0));
      // What of the wind's lift would swing this column in through the body turns it round downwind.
      float wrap = max(-dot(blown, d.xz), 0.0) * blown.x / max(length(blown), 1e-5);
      float swept = (yaw + wrap) * pow(clamp(down / ${f(CAPE_MOTION.reach)}, 0.0, 1.0), weight);
      if (abs(swept) > 1e-5) {
        mat3 Y = rotY(-swept);
        vec3 axis = vec3(0.0, 0.0, ${f(CAPE_AXIS_Z)});
        q = Y * (q - axis) + axis;
        H = Y * (H - axis) + axis;
        t = Y * t;
        nq = Y * nq;
        out2 = vec2(q.x, q.z - ${f(CAPE_AXIS_Z)});
        d = vec3(out2 / max(length(out2), 1e-5), 0.0).xzy;
        e = vec3(-d.z, 0.0, d.x);
      }
      vec2 g = motion.xy;
      g = d.xz * max(dot(g, d.xz), 0.0) + e.xz * dot(vec2(g.x, min(g.y, 0.0)), e.xz);
      blown = d.xz * max(dot(blown, d.xz), 0.0) + e.xz * dot(blown, e.xz);
      vec2 w = g * sqrt(v) + blown * pow(v, weight);
      float m = length(w);
      if (m > 1e-5) {
        vec3 k = normalize(vec3(-w.y, 0.0, w.x));
        float cm = cos(m), sm = sin(m);
        vec3 r = q - H;
        q = H + r * cm + cross(k, r) * sm + k * dot(k, r) * (1.0 - cm);
        nq = nq * cm + cross(k, nq) * sm + k * dot(k, nq) * (1.0 - cm);
        t = t * cm + cross(k, t) * sm + k * dot(k, t) * (1.0 - cm);
        out2 = vec2(q.x, q.z - ${f(CAPE_AXIS_Z)});
        d = vec3(out2 / max(length(out2), 1e-5), 0.0).xzy;
        e = vec3(-d.z, 0.0, d.x);
      }
      // The ripple's height off the face here, and its slope down the column (applied below).
      if (ripple.x > 0.0) {
        float a1 = ${f(CAPE_MOTION.waveDown[0])} * v + ${f(CAPE_MOTION.waveAcross[0])} * aBend.x - ripple.y;
        float a2 = ${f(CAPE_MOTION.waveDown[1])} * v + ${f(CAPE_MOTION.waveAcross[1])} * aBend.x - ripple.z;
        float wave = mix(sin(a1), sin(a2), ripple.w);
        rippleOut = ripple.x * v * wave;
        rippleSlope = ripple.x * (wave + v * mix(${f(CAPE_MOTION.waveDown[0])} * cos(a1), ${f(CAPE_MOTION.waveDown[1])} * cos(a2), ripple.w));
      }
      float angle = 0.0;
      // Not the upper arms while the cape hangs: they rest against it at the shoulders, and the forearms
      // start at the elbows. Once it swings, a local cape has no row near them but its hem's. They come
      // in over a little swing, not at once, so a light gusty wind does not snap the edges.
      float arms = simulated ? 1.0 : smoothstep(${f(SWING_ARMS[0])}, ${f(SWING_ARMS[1])}, length(motion.xy + motion.zw) + abs(yaw));
      for (int k = 0; k < 8; k++) angle = max(angle, (k == 0 || k == 2 ? arms : 1.0) * capeSwing(H, t, d, ca[k], cb[k], cr[k] + ${f(SWING_MARGIN)}, 0.0));
      float cs = cos(angle), sn = sin(angle);
      vec3 r = q - H;
      float a = dot(r, d), b = r.y;
      q = H + e * dot(r, e) + d * (a * cs - b * sn) + vec3(0.0, a * sn + b * cs, 0.0);
      float na = dot(nq, d), nb = nq.y;
      nq = e * dot(nq, e) + d * (na * cs - nb * sn) + vec3(0.0, na * sn + nb * cs, 0.0);
    }
    for (int k = 0; k < 8; k++) q += d * capeExit(q, d, ca[k], cb[k], cr[k] + margin);
    if (q.y > act.w && q.y < aPivot.y) q += d * capeExitBack(q, d, ${f(BACK_X / JOINT.shoulderX)} * aPivot.x + margin, ${f(BACK_Z)} * girth + margin);
    // The ripple: two waves down and across the cloth's face, growing toward the hem, along the face
    // on both sides alike (the lining shares the outside's points), its normal tilted by its slope so
    // the shading shows it. After the pushes off the body, and in toward it never as far as half the
    // margin, easing toward it: run into the limbs first, its troughs fought the pushes and snapped
    // 20 cm in a frame; cut off sharp at the half margin, they still jumped 1.2 cm.
    if (rippleOut != 0.0) {
      vec3 face = cross(t, e);
      face *= (dot(face, d) < 0.0 ? -1.0 : 1.0) / max(length(face), 1e-5);
      float inward = 0.5 * margin;
      q += face * (rippleOut >= 0.0 ? rippleOut : inward * tanh(rippleOut / inward));
      nq = normalize(nq - t * (rippleSlope * dot(nq, face)));
    }
    p = T * (q - hips) + hips;
    n = T * nq;
  }`,
}

// The CPU twin's helpers, shared with the hems' (`hem.ts`); not in the layer's index.
export const dot = (x: readonly number[], y: readonly number[]) => x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!

/** How far along `d` a point must move to leave a capsule: `capeExit` in `CAPE_VERTEX`. */
export function exitCapsule(q: Vec3, d: Vec3, a: Vec3, b: Vec3, r: number): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const
  const len2 = Math.max(dot(ab, ab), 1e-8)
  const h = Math.min(1, Math.max(0, dot([q[0] - a[0], q[1] - a[1], q[2] - a[2]], ab) / len2))
  const w = [q[0] - a[0] - ab[0] * h, q[1] - a[1] - ab[1] * h, q[2] - a[2] - ab[2] * h]
  const ww = dot(w, w)
  if (ww >= r * r) return 0
  const along = dot(d, ab) / len2
  const dp = h > 0 && h < 1 ? [d[0] - ab[0] * along, d[1] - ab[1] * along, d[2] - ab[2] * along] : d
  const dd = dot(dp, dp)
  if (dd < 1e-6) return r - Math.sqrt(ww)
  const wd = dot(w, dp)
  return (-wd + Math.sqrt(Math.max(0, wd * wd - dd * (ww - r * r)))) / dd
}

/** `capeExitBack` in `CAPE_VERTEX`. */
function exitBack(q: Vec3, d: Vec3, rx: number, rz: number): number {
  const a = (d[0] * d[0]) / (rx * rx) + (d[2] * d[2]) / (rz * rz)
  const b = 2 * ((q[0] * d[0]) / (rx * rx) + (q[2] * d[2]) / (rz * rz))
  const c = (q[0] * q[0]) / (rx * rx) + (q[2] * q[2]) / (rz * rz) - 1
  if (c >= 0 || a < 1e-8) return 0
  return (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a)
}

export const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** `capeSwing` in `CAPE_VERTEX`. */
export function swingFor(H: Vec3, t: Vec3, d: Vec3, a: Vec3, b: Vec3, r: number, spread = 0): number {
  let angle = 0
  for (let i = 0; i < SWING_SAMPLES; i++) {
    const k = i / (SWING_SAMPLES - 1)
    const at = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
    const s = dot([at[0]! - H[0], at[1]! - H[1], at[2]! - H[2]], t)
    if (s < SWING_NEAR[0]) continue
    const need = dot([at[0]! - H[0] - t[0] * s, at[1]! - H[1] - t[1] * s, at[2]! - H[2] - t[2] * s], d) + r + (at[0]! * d[0] + (at[2]! - CAPE_AXIS_Z) * d[2] + r) * spread
    if (need <= 0) continue
    const fx = at[0]!
    const fz = at[2]! - CAPE_AXIS_Z
    const far = Math.max(Math.hypot(fx, fz), 1e-5)
    const around = Math.acos(Math.min(1, Math.max(-1, (fx * d[0] + fz * d[2]) / far))) - Math.asin(Math.min(1, r / far))
    const share = 1 - smoothstep(SWING_WIDE, SWING_WIDE + SWING_FADE, around)
    angle = Math.max(angle, share * smoothstep(SWING_NEAR[0], SWING_NEAR[1], s) * Math.asin(Math.min(Math.sin(SWING_MOST), need / s)))
  }
  return angle
}

export const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]
/** `v` turned by `angle` about the unit axis `k` (Rodrigues). */
export const turn = (v: readonly number[], k: Vec3, angle: number): Vec3 => {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const kv = cross(k, v)
  const along = dot(k, v) * (1 - c)
  return [v[0]! * c + kv[0] * s + k[0] * along, v[1]! * c + kv[1] * s + k[1] * along, v[2]! * c + kv[2] * s + k[2] * along]
}
/** The outward direction from the body's middle line through a point, and the ring's tangent there. */
export const outward = (q: Vec3): { d: Vec3; e: Vec3 } => {
  const out = Math.hypot(q[0], q[2] - CAPE_AXIS_Z) || 1e-5
  const d: Vec3 = [q[0] / out, 0, (q[2] - CAPE_AXIS_Z) / out]
  return { d, e: [-d[2], 0, d[0]] }
}

/**
 * A point of a cape moved and kept off a figure's limbs and back, on the CPU (`CAPE_VERTEX`): `q`
 * and its normal in the upper body's own frame (before its turn about the hips), `at` where it is on
 * the cape (`aBend`: u across, v down, 0 the shoulders, 1 the hem), `limbs` from `limbsOf` for the
 * same frame, `hip` the hips' height, `motion` the cape's (`capeMotion`, simulated or not), `lattice`
 * how far a simulated cape's lattice has moved the point (`capeLatticeAt`). Returns the point moved,
 * in the same frame.
 */
export function pushCape(
  q: Vec3,
  normal: Vec3,
  at: readonly [number, number],
  limbs: Limbs,
  frame: CapeFrame,
  hip: number,
  motion: CapeSwing = CAPE_STILL,
  lattice: Vec3 | null = null,
): Vec3 {
  const v = Math.min(1, Math.max(0, at[1]))
  const back = transpose(limbs.torso)
  const into = (v: Vec3): Vec3 => {
    const r = apply(back, [v[0], v[1] - hip, v[2]])
    return [r[0], r[1] + hip, r[2]]
  }
  const capsules = limbs.capsules.map((c) => ({ a: into(c.a), b: into(c.b), r: c.radius }))
  let { d, e } = outward(q)
  let p: Vec3 = [q[0], q[1], q[2]]
  // The column's swing: t across the normal from the ring's tangent, pointing down.
  let t = cross(e, normal)
  let rippleOut = 0
  const length = Math.hypot(t[0], t[1], t[2]) || 1e-5
  const sign = t[1] > 0 ? -1 : 1
  for (let i = 0; i < 3; i++) t[i] = (t[i]! * sign) / length
  if (p[1] < frame.shoulderY - 0.02 && t[1] < -0.3) {
    const down = (frame.shoulderY - p[1]) / -t[1]
    const H: Vec3 = [p[0] - t[0] * down, p[1] - t[1] * down, p[2] - t[2] * down]
    if (lattice) {
      const shift: Vec3 = [lattice[0], lattice[1], Math.min(lattice[2], 0)]
      const r0: Vec3 = [p[0] - H[0], p[1] - H[1], p[2] - H[2]]
      // Turned, never stretched (`CAPE_VERTEX`): a dropped forward swing keeps no rise.
      const strand = Math.hypot(r0[0], r0[1], r0[2])
      const r1: Vec3 = [r0[0] + shift[0], r0[1] + shift[1], r0[2] + shift[2]]
      const long = Math.hypot(r1[0], r1[1], r1[2]) || 1e-5
      for (let i = 0; i < 3; i++) r1[i] = (r1[i]! * strand) / long
      const k = cross(r0, r1)
      const sn = Math.hypot(k[0], k[1], k[2])
      if (sn > 1e-7) t = turn(t, [k[0] / sn, k[1] / sn, k[2] / sn], Math.atan2(sn, dot(r0, r1)))
      p = [H[0] + r1[0], H[1] + r1[1], H[2] + r1[2]]
      ;({ d, e } = outward(p))
    }
    // A side wind's turn round the body, from nothing at the hang line, and further round where the
    // lift would swing a windward column in (`CAPE_VERTEX`).
    const lift: [number, number] = [motion.wind[0], Math.min(motion.wind[1], 0)]
    const wrap = (Math.max(-(lift[0] * d[0] + lift[1] * d[2]), 0) * lift[0]) / Math.max(Math.hypot(lift[0], lift[1]), 1e-5)
    const turnBy = (motion.yaw + wrap) * Math.pow(Math.min(1, Math.max(0, down / CAPE_MOTION.reach)), motion.weight)
    if (Math.abs(turnBy) > 1e-5) {
      const c = Math.cos(turnBy)
      const s = Math.sin(turnBy)
      const yaw = (x: number, z: number): [number, number] => [x * c - (z - CAPE_AXIS_Z) * s, x * s + (z - CAPE_AXIS_Z) * c + CAPE_AXIS_Z]
      ;[p[0], p[2]] = yaw(p[0], p[2])
      ;[H[0], H[2]] = yaw(H[0], H[2])
      ;[t[0], t[2]] = [t[0] * c - t[2] * s, t[0] * s + t[2] * c]
      ;({ d, e } = outward(p))
    }
    // Out from the body or round it, never in through it, and never slid forward (`CAPE_VERTEX`).
    const flat = ([x, z]: readonly [number, number]): [number, number] => {
      const out = Math.max(x * d[0] + z * d[2], 0)
      const round = x * e[0] + Math.min(z, 0) * e[2]
      return [d[0] * out + e[0] * round, d[2] * out + e[2] * round]
    }
    const g = flat(motion.gait)
    const blown = flat(lift)
    const root = Math.sqrt(v)
    const even = Math.pow(v, motion.weight)
    const mx = g[0] * root + blown[0] * even
    const mz = g[1] * root + blown[1] * even
    const m = Math.hypot(mx, mz)
    if (m > 1e-5) {
      const k: Vec3 = [-mz / m, 0, mx / m]
      const r = turn([p[0] - H[0], p[1] - H[1], p[2] - H[2]], k, m)
      p = [H[0] + r[0], H[1] + r[1], H[2] + r[2]]
      t = turn(t, k, m)
      ;({ d, e } = outward(p))
    }
    const [size, phase1, phase2, storm] = motion.ripple
    if (size > 0) {
      const m = CAPE_MOTION
      rippleOut = size * v * mix(Math.sin(m.waveDown[0] * v + m.waveAcross[0] * at[0] - phase1), Math.sin(m.waveDown[1] * v + m.waveAcross[1] * at[0] - phase2), storm)
    }
    const arms = lattice ? 1 : smoothstep(SWING_ARMS[0], SWING_ARMS[1], Math.hypot(motion.gait[0] + motion.wind[0], motion.gait[1] + motion.wind[1]) + Math.abs(motion.yaw))
    let angle = 0
    capsules.forEach((c, k) => {
      const share = k === LIMB.armR || k === LIMB.armL ? arms : 1
      angle = Math.max(angle, share * swingFor(H, t, d, c.a, c.b, c.r + SWING_MARGIN))
    })
    const cs = Math.cos(angle)
    const sn = Math.sin(angle)
    const r = [p[0] - H[0], p[1] - H[1], p[2] - H[2]]
    const a = dot(r, d)
    const b = r[1]!
    const along = dot(r, e)
    const ra = a * cs - b * sn
    p[0] = H[0] + e[0] * along + d[0] * ra
    p[1] = H[1] + a * sn + b * cs
    p[2] = H[2] + e[2] * along + d[2] * ra
  }
  for (const c of capsules) {
    const k = exitCapsule(p, d, c.a, c.b, c.r + CAPE_MARGIN)
    p[0] += d[0] * k
    p[2] += d[2] * k
  }
  if (p[1] > hip && p[1] < frame.shoulderY) {
    const k = exitBack(p, d, (BACK_X / JOINT.shoulderX) * frame.shoulderX + CAPE_MARGIN, BACK_Z * frame.girth + CAPE_MARGIN)
    p[0] += d[0] * k
    p[2] += d[2] * k
  }
  // The ripple, after the pushes and in no more than half the margin (`CAPE_VERTEX`).
  if (rippleOut !== 0) {
    const face = cross(t, e)
    const inward = 0.5 * CAPE_MARGIN
    const by = rippleOut >= 0 ? rippleOut : inward * Math.tanh(rippleOut / inward)
    const out = (by * (dot(face, d) < 0 ? -1 : 1)) / (Math.hypot(face[0], face[1], face[2]) || 1e-5)
    p = [p[0] + face[0] * out, p[1] + face[1] * out, p[2] + face[2] * out]
  }
  return p
}
