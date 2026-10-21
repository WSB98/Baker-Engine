import { CapsuleGeometry, Color, Group, Matrix4, Mesh, Vector3, type BufferGeometry } from 'three'
import { oklchToLinear, type Oklch } from '../math'
import type { HopPose } from '../nav'
import { assemble, ellipsoid, hinge, Rig, type Binding, type Piece } from './rig'
import { field, gradient, shrinkWrap, type Field, type Prim, type V3 } from './sdf'
import { toon, type ToonLook } from './toon'

/**
 * Bun, the studio's Dutch rabbit. The head, chest and haunch are one surface: an SDF of fused ellipsoids
 * and sculpt bumps, shrink-wrapped once at build time and shaded by the field's own normals. The ears,
 * forelegs, hind feet and tail are rigid parts. The breed's markings (blaze, cheeks, collar, saddle,
 * white forelegs, white stops on the hind feet) are a mask over rest-pose position, and the face is
 * Loaf's rubber-hose vocabulary painted in the shader: inked whites, pie-cut pupils, heavy lids, a
 * brush-stroke mouth. Toon-shaded with Loaf's ink outline.
 *
 * Faces +z, feet on y = 0, sitting height 1. Proportions: docs/research/creature-craft.md, 4.3.
 * Kept away from Miffy on purpose (that doc's 3.2): a coat, a three-quarter look, lidded eyes, no cross mouth.
 */
/** The body's three bones come first, so a part index interpolated across the fused body never strays into a limb's range. */
export const PART = { body: 0, chest: 1, head: 2, earL: 3, earR: 4, hindL: 5, hindR: 6, foreL: 7, foreR: 8, tail: 9 } as const

/** Dutch coats (the breed standards' names): the coat, the darker shade it takes low on the haunch, and the ink line. */
export const COATS = {
  blue: { main: [0.55, 0.025, 255], shade: [0.42, 0.03, 260], ink: [0.22, 0.03, 260] },
  black: { main: [0.27, 0.01, 50], shade: [0.2, 0.015, 40], ink: [0.14, 0.02, 40] },
  chocolate: { main: [0.42, 0.05, 45], shade: [0.32, 0.05, 35], ink: [0.18, 0.03, 35] },
  tortoise: { main: [0.7, 0.11, 62], shade: [0.42, 0.05, 45], ink: [0.24, 0.04, 40] },
  grey: { main: [0.57, 0.03, 70], shade: [0.44, 0.03, 60], ink: [0.22, 0.02, 50] },
} as const satisfies Record<string, { main: Oklch; shade: Oklch; ink: Oklch }>
export type Coat = keyof typeof COATS

export type RabbitQuality = 'low' | 'mid' | 'high'
/** Cube-sphere segments for the body and sphere segments for the parts, per tier. */
const DETAIL: Record<RabbitQuality, { readonly body: number; readonly part: number }> = {
  low: { body: 8, part: 6 },
  mid: { body: 12, part: 9 },
  high: { body: 17, part: 14 },
}

// ---- Shape ---------------------------------------------------------------------------------------

const HEAD = { at: [0, 0.7, 0.18] as V3, r: [0.27, 0.24, 0.25] as V3 }
/** The body: haunch, chest and head fused, then cheeks and muzzle sculpted in. Order matters: bumps follow what they sculpt. */
const BODY: readonly Prim[] = [
  { kind: 'ellipsoid', at: [0, 0.3, -0.12], r: [0.34, 0.3, 0.34], blend: 0 },
  { kind: 'ellipsoid', at: [0, 0.36, 0.1], r: [0.24, 0.26, 0.22], blend: 0.14 },
  { kind: 'ellipsoid', at: HEAD.at, r: HEAD.r, blend: 0.16 },
  { kind: 'ellipsoid', at: [0, 0.6, 0.35], r: [0.115, 0.085, 0.09], blend: 0.07 },
  { kind: 'bump', at: [0.15, 0.62, 0.3], radius: 0.14, amount: 0.04 },
  { kind: 'bump', at: [-0.15, 0.62, 0.3], radius: 0.14, amount: 0.04 },
  { kind: 'bump', at: [0, 0.62, 0.42], radius: 0.1, amount: 0.025 },
]
const BOUNDS = { center: [0, 0.47, 0.02] as V3, radii: [0.42, 0.56, 0.52] as V3 }
/** The body's spec, for the mesher's gates in tests. */
export const BUN_BODY = { prims: BODY, ...BOUNDS } as const

/** Short, broad Dutch ears: base, radii (half width, half length, half thickness), splay out and tilt back, radians. */
const EAR = { base: [0.09, 0.86, 0.12] as V3, radii: [0.063, 0.17, 0.03] as V3, splay: 0.21, tilt: 0.17 }
const SHOULDER: V3 = [0.1, 0.3, 0.16]
const HIP: V3 = [0.17, 0.13, -0.12]
const NECK: V3 = [0, 0.55, 0.14]
const SPINE: V3 = [0, 0.35, -0.02]
const HAUNCH: V3 = [0, 0.12, -0.14]
const TAIL: V3 = [0, 0.27, -0.4]

const mirror = ([x, y, z]: V3, s: number): V3 => [x * s, y, z]
/** Each side's joints, mirrored once: `apply` runs every frame. */
const SIDES = ([-1, 1] as const).map((s) => ({ s, ear: mirror(EAR.base, s), shoulder: mirror(SHOULDER, s), hip: mirror(HIP, s) }))
const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return k * k * (3 - 2 * k)
}

/**
 * Which bones a body vertex follows: the head near the head, the chest in front, the haunch behind,
 * blended across the neck and the middle of the back so the body bends in one piece.
 */
function bodyBinding(x: number, y: number, z: number): Binding {
  const h = Math.hypot((x - HEAD.at[0]) / HEAD.r[0], (y - HEAD.at[1]) / HEAD.r[1], (z - HEAD.at[2]) / HEAD.r[2])
  const head = 1 - smooth(1.0, 1.25, h)
  if (head > 0.002) return [PART.chest, PART.head, head]
  return [PART.body, PART.chest, smooth(-0.32, -0.08, z)]
}

/** The right ear's rest frame: its base, and its axes up the ear, out to the side, and out of its front face. */
function earFrame(): { base: Vector3; up: Vector3; side: Vector3; front: Vector3 } {
  const m = earMatrix(1)
  const axis = (x: number, y: number, z: number) => new Vector3(x, y, z).transformDirection(m)
  return { base: new Vector3(...EAR.base), up: axis(0, 1, 0), side: axis(1, 0, 0), front: axis(0, 0, 1) }
}

const earMatrix = (s: number) =>
  new Matrix4()
    .makeTranslation(...mirror(EAR.base, s))
    .multiply(new Matrix4().makeRotationZ(-EAR.splay * s))
    .multiply(new Matrix4().makeRotationX(-EAR.tilt))

/** The right eye on the head's surface, and its frame: outward normal `n`, `t` back along the head, `b` up. */
function eyeFrame(f: Field): { at: Vector3; n: Vector3; t: Vector3; b: Vector3 } {
  // Low and wide on the head (about 45% up it) and turned a little forward, as a cute face wants.
  const at = new Vector3(0.155, 0.685, 0.38)
  const dir = at.clone().sub(new Vector3(...HEAD.at)).normalize()
  for (let i = 0; i < 40; i++) at.addScaledVector(dir, -f(at.x, at.y, at.z) * 0.8)
  const n = new Vector3(...gradient(f, at.x, at.y, at.z))
  const t = new Vector3(0, 1, 0).cross(n).normalize()
  const b = n.clone().cross(t).normalize()
  return { at, n, t, b }
}

/** The front of the muzzle, where the nose pad and mouth are painted. */
function noseAt(f: Field): Vector3 {
  const p = new Vector3(0, 0.62, 0.6)
  for (let i = 0; i < 40; i++) p.z -= f(p.x, p.y, p.z) * 0.8
  return p
}

function build(quality: RabbitQuality): { geometry: BufferGeometry; eye: ReturnType<typeof eyeFrame>; nose: Vector3 } {
  const { body: n, part: seg } = DETAIL[quality]
  const f = field(BODY)
  const pieces: Piece[] = [
    { geometry: shrinkWrap(f, { segments: n, ...BOUNDS }), part: bodyBinding, color: '#ffffff' },
    { geometry: ellipsoid([0.085, 0.085, 0.075], [0, 0.27, -0.465], { segments: seg }), part: PART.tail, color: '#ffffff' },
  ]
  for (const s of [-1, 1] as const) {
    const ear = ellipsoid(EAR.radii, [0, 0, 0], { segments: seg })
    ear.translate(0, EAR.radii[1] * 0.92, 0).applyMatrix4(earMatrix(s))
    pieces.push(
      { geometry: ear, part: s < 0 ? PART.earL : PART.earR, color: '#ffffff' },
      { geometry: new CapsuleGeometry(0.046, 0.14, 2, seg).translate(0.1 * s, 0.17, 0.19), part: s < 0 ? PART.foreL : PART.foreR, color: '#ffffff' },
      { geometry: ellipsoid([0.058, 0.044, 0.072], [0.1 * s, 0.044, 0.215], { segments: seg }), part: s < 0 ? PART.foreL : PART.foreR, color: '#ffffff' },
      { geometry: ellipsoid([0.066, 0.04, 0.16], [0.17 * s, 0.04, -0.02], { segments: seg }), part: s < 0 ? PART.hindL : PART.hindR, color: '#ffffff' },
    )
  }
  return { geometry: assemble(pieces), eye: eyeFrame(f), nose: noseAt(f) }
}

// ---- Shading -------------------------------------------------------------------------------------

const NOISE = /* glsl */ `
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }`

const HEAD_GLSL = /* glsl */ `
  uniform vec3 uCoat, uCoatShade, uWhite, uInner, uBlush, uLine, uEyeWhite;
  uniform vec3 uEyeC, uEyeN, uEyeT, uEyeB;
  uniform vec2 uEyeR;
  uniform float uBlink;
  uniform vec2 uGaze;
  uniform vec3 uNose;
  uniform float uTwitch;
  uniform vec3 uEarBase, uEarUp, uEarSide, uEarFront;
  ${NOISE}
  /** 1 inside a signed distance (negative inside), 0 outside, anti-aliased to about a pixel. */
  float fill(float d) { float w = fwidth(d) * 0.8 + 1e-5; return 1.0 - smoothstep(-w, w, d); }
  bool isBody(float part) { return part < 2.5; }

  /** The Dutch pattern: 1 where the coat is white. */
  float dutch(vec3 p, float part) {
    float wob = (noise3(p * 16.0) - 0.5) * 0.025;
    if (part > 2.5 && part < 4.5) return 0.0;                                      // ears: coat
    if (part > 4.5 && part < 6.5) return fill(0.035 - p.z + wob);                  // hind feet: white stops on the toes
    if (part > 6.5 && part < 8.5) return 1.0;                                      // forelegs: white
    if (part > 8.5) return fill(p.y - 0.255 + wob);                                // tail: white beneath
    // The saddle: one plane behind the shoulders, white in front of it. It leans back over the top, so the
    // collar wraps the shoulders and the back of the head, and forward underneath, the undercut.
    float white = fill(-0.05 - 0.25 * (p.y - 0.3) - p.z + wob);
    // Cheeks: coat round each eye, reaching back and up to the ears.
    vec3 q = vec3(abs(p.x), p.y, p.z);
    float cheek = length((q - vec3(0.14, 0.77, 0.23)) / vec3(0.2, 0.23, 0.2)) - 1.0;
    white = min(white, 1.0 - fill(cheek + wob));
    // The blaze is what the cheeks leave on the front of the face: an even wedge, wide at the nose.
    float blaze = abs(p.x) - mix(0.075, 0.022, smoothstep(0.58, 0.84, p.y));
    return max(white, fill(blaze) * step(0.2, p.z) * step(0.52, p.y));
  }

  /** The rubber-hose eye, drawn in the eye's own plane: rgb and coverage. */
  vec4 eye(vec3 p) {
    vec3 q = vec3(abs(p.x), p.y, p.z) - uEyeC;
    if (dot(q, uEyeN) < -0.05) return vec4(0.0);
    vec2 e = vec2(dot(q, uEyeT), dot(q, uEyeB));
    float r = min(uEyeR.x, uEyeR.y);
    float outer = (length(e / uEyeR) - 1.0) * r;
    float inner = (length(e / (uEyeR - 0.011)) - 1.0) * (r - 0.011);
    // The heavy upper lid, falling to close; above it is fur, edged in ink.
    float lid = e.y - mix(uEyeR.y * 0.8, -uEyeR.y * 1.1, uBlink);
    vec2 pc = vec2(0.002, -0.008) + uGaze * 0.012;
    float pupil = length(e - pc) - 0.037;
    // The pie cut: a wedge of white out of the pupil, toward the top and the back of the head.
    float a = atan(e.y - pc.y, e.x - pc.x) - 0.9;
    a = abs(atan(sin(a), cos(a)));
    float cut = step(a, 0.42) * step(length(e - pc), 0.037);
    vec2 g = mat2(0.98, -0.18, 0.18, 0.98) * (e - pc - vec2(-0.012, 0.013));
    float glint = max(abs(g.x) - 0.0072, abs(g.y) - 0.011);
    float inside = fill(inner);
    vec3 col = mix(uLine, uEyeWhite, inside);
    col = mix(col, uLine, fill(pupil) * (1.0 - cut) * inside);
    col = mix(col, uEyeWhite, fill(glint) * inside);
    float coverage = fill(outer) * (1.0 - fill(-lid));
    // The lid's ink edge, a little wider than the eye so it reads as a brushed line.
    float edge = fill(abs(lid) - 0.0055) * fill(outer - 0.004);
    return vec4(mix(col, uLine, edge), max(coverage, edge));
  }

  /** A brush stroke: distance to a segment, minus a width that swells in the middle. */
  float stroke(vec2 p, vec2 a, vec2 b, float w) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - w * (0.55 + 0.45 * sin(3.1416 * h));
  }

  /** The nose pad and the "y" of the mouth on the front of the muzzle. */
  vec4 nose(vec3 p) {
    if (p.z < uNose.z - 0.05) return vec4(0.0);
    vec2 n = vec2(p.x, p.y - uNose.y - uTwitch * 0.006);
    // A soft inverted triangle: an ellipse pinched toward its bottom, with an ink rim.
    float pad = (length(n / vec2(0.034 - 0.012 * smoothstep(0.02, -0.02, n.y), 0.021)) - 1.0) * 0.02;
    vec2 m = vec2(abs(n.x), n.y);
    float mouth = min(stroke(m, vec2(0.0, -0.016), vec2(0.0, -0.036), 0.0055), stroke(m, vec2(0.0, -0.036), vec2(0.03, -0.046), 0.005));
    vec3 col = mix(uLine, uInner * 0.92, fill(pad + 0.005));
    return vec4(col, max(fill(pad), fill(mouth)));
  }`

const BODY_GLSL = /* glsl */ `
  vec3 coat = mix(uCoat, uCoatShade, smoothstep(0.32, 0.02, vObj.y) * 0.55);
  coat *= 0.95 + 0.1 * noise3(vObj * 22.0);
  base = mix(coat, uWhite, dutch(vObj, vPart));
  // The inner ear: the front face of each ear, inside a smaller ellipse, pink.
  if (vPart > 2.5 && vPart < 4.5) {
    vec3 q = vec3(abs(vObj.x), vObj.y, vObj.z) - uEarBase;
    vec2 l = vec2(dot(q, uEarSide), dot(q, uEarUp) - 0.17);
    float inner = (length(l / vec2(0.036, 0.13)) - 1.0) * 0.036;
    base = mix(base, uInner, fill(inner) * step(0.0, dot(q, uEarFront)));
  }
  // A blush under each eye, where the white muzzle meets the cheek.
  if (isBody(vPart)) {
    vec3 q = vec3(abs(vObj.x), vObj.y, vObj.z) - uEyeC;
    vec2 e = vec2(dot(q, uEyeT), dot(q, uEyeB));
    float blush = length((e - vec2(-0.028, -0.08)) / vec2(0.042, 0.024)) - 1.0;
    base = mix(base, uBlush, (1.0 - smoothstep(-0.6, 0.0, blush)) * 0.45 * step(-0.05, dot(q, uEyeN)));
  }
  // Contact shade toward the ground, as Loaf has.
  base *= mix(0.8, 1.0, smoothstep(0.0, 0.2, vObj.y));`

/** Paint, unlit, after the light: the eyes and the nose read as graphic shapes, as Loaf's decals do. */
const AFTER_GLSL = /* glsl */ `
  if (isBody(vPart)) {
    vec4 e = eye(vObj);
    col = mix(col, e.rgb, e.a);
    vec4 n = nose(vObj);
    col = mix(col, n.rgb, n.a);
  }`

const linear = (c: Oklch) => new Color().setRGB(...oklchToLinear(c))

// ---- Pose ----------------------------------------------------------------------------------------

/** Everything that moves Bun: a hop's pose plus the small life on top of it. */
export interface RabbitPose extends HopPose {
  /** Head turn (yaw) and nod (pitch, positive down), radians. */
  readonly headYaw: number
  readonly headPitch: number
  /** An ear flick, radians, rolling one ear outward: positive the right ear, negative the left. */
  readonly flick: number
  /** Both ears turning about their own vertical axis, toward a sound, radians. */
  readonly swivel: number
  /** 0 open, 1 shut. */
  readonly blink: number
  /** Where the pupils look, -1 to 1 on each axis of the eye. */
  readonly gazeX: number
  readonly gazeY: number
  /** The nose pad's twitch, 0 to 1. */
  readonly twitch: number
}

export const REST: RabbitPose = {
  lift: 0, advance: 0, squash: 1, pitch: 0, arch: 0, ears: 0, hind: 0, fore: 0,
  headYaw: 0, headPitch: 0, flick: 0, swivel: 0, blink: 0, gazeX: 0, gazeY: 0, twitch: 0,
}

export interface RabbitOptions {
  readonly coat?: Coat
  /** Ink outline width in body units; 0 draws none. */
  readonly ink?: number
  readonly quality?: RabbitQuality
}

export class Rabbit {
  readonly object = new Group()
  readonly rig = new Rig(10)
  readonly triangles: number
  private readonly face: { uBlink: { value: number }; uGaze: { value: [number, number] }; uTwitch: { value: number } }
  private readonly root = new Matrix4()
  private readonly m = new Matrix4()
  private readonly n = new Matrix4()

  constructor(look: ToonLook, { coat = 'blue', ink = 0.016, quality = 'mid' }: RabbitOptions = {}) {
    const { geometry, eye, nose } = build(quality)
    const ear = earFrame()
    const c = COATS[coat] ?? COATS.blue
    this.face = { uBlink: { value: 0 }, uGaze: { value: [0, 0] }, uTwitch: { value: 0 } }
    const { surface, ink: outline } = toon({
      look,
      rig: this.rig.parts,
      ink,
      inkColor: `#${linear(c.ink).getHexString()}`,
      uniforms: {
        ...this.rig.uniforms,
        ...this.face,
        uCoat: { value: linear(c.main) },
        uCoatShade: { value: linear(c.shade) },
        uWhite: { value: linear([0.965, 0.015, 90]) },
        uInner: { value: new Color('#f2a6ab') },
        uBlush: { value: new Color('#f6a3a6') },
        uLine: { value: linear(c.ink) },
        // White fur takes a light, cool shadow; the scene's deeper shade would read as purple on it.
        uShade: { value: new Color('#c7bdd6') },
        uEyeWhite: { value: new Color('#fbf3e3') },
        uEyeC: { value: eye.at },
        uEyeN: { value: eye.n },
        uEyeT: { value: eye.t },
        uEyeB: { value: eye.b },
        uEyeR: { value: [0.056, 0.072] },
        uNose: { value: nose },
        uEarBase: { value: ear.base },
        uEarUp: { value: ear.up },
        uEarSide: { value: ear.side },
        uEarFront: { value: ear.front },
      },
      fragment: { head: HEAD_GLSL, body: BODY_GLSL, after: AFTER_GLSL },
    })
    this.object.add(new Mesh(geometry, surface))
    if (outline) this.object.add(new Mesh(geometry, outline))
    // Posed on the GPU, so bounds from the rest pose would cull a leaping rabbit early.
    for (const m of this.object.children) m.frustumCulled = false
    this.object.name = 'rabbit'
    this.triangles = geometry.index!.count / 3
    this.apply(REST)
  }

  /** Pose every part. Lift and advance are the caller's to apply to `object`; the rest is the body. */
  apply(p: RabbitPose): void {
    const sxz = 1 / Math.sqrt(p.squash)
    // Squash about the feet, keeping volume; then pitch about the haunch, where a rabbit pivots.
    this.root.copy(hinge(this.m, HAUNCH, p.pitch)).multiply(this.n.makeScale(sxz, p.squash, sxz))
    // The spine: the haunch and the chest turn opposite ways about the middle of the back.
    const bend = p.arch * 0.32
    const rear = this.rig.pose(PART.body).copy(this.root).multiply(hinge(this.m, SPINE, bend))
    const chest = this.rig.pose(PART.chest).copy(this.root).multiply(hinge(this.m, SPINE, -bend))
    // The head counters half the body's pitch, as animals keep their eyes level.
    const head = this.rig.pose(PART.head).copy(chest).multiply(hinge(this.m, NECK, p.headPitch - p.pitch * 0.5 + bend * 0.5, p.headYaw))
    for (const { s, ear, shoulder, hip } of SIDES) {
      const flick = Math.max(0, p.flick * s)
      this.rig.pose(s < 0 ? PART.earL : PART.earR).copy(head).multiply(hinge(this.m, ear, p.ears, p.swivel * s, -flick * s))
      this.rig.pose(s < 0 ? PART.foreL : PART.foreR).copy(chest).multiply(hinge(this.m, shoulder, -p.fore))
      this.rig.pose(s < 0 ? PART.hindL : PART.hindR).copy(rear).multiply(hinge(this.m, hip, p.hind))
    }
    this.rig.pose(PART.tail).copy(rear).multiply(hinge(this.m, TAIL, -p.arch * 0.4 + p.lift * 0.3))
    this.face.uBlink.value = p.blink
    this.face.uGaze.value[0] = p.gazeX
    this.face.uGaze.value[1] = p.gazeY
    this.face.uTwitch.value = p.twitch
  }
}

// ---- Idle life -----------------------------------------------------------------------------------

/** A stable pseudo-random number per (slot, salt, seed): idle events land at seeded moments without any state. */
const hash = (slot: number, salt: number, seed: number) => {
  const x = Math.sin(slot * 12.9898 + salt * 78.233 + seed * 37.719) * 43758.5453
  return x - Math.floor(x)
}

/**
 * Seconds since an event that happens in some slots of `period` seconds (with probability `chance`), at a
 * seeded moment within the slot's first `spread` seconds; null in a slot without one.
 */
function since(t: number, period: number, spread: number, salt: number, seed: number, chance = 1): number | null {
  const slot = Math.floor(t / period)
  if (hash(slot, salt + 0.5, seed) > chance) return null
  return t - (slot * period + hash(slot, salt, seed) * spread)
}

/** A wash over 2.5 s (k 0 to 1): rear up, paws to the face, quick wipes, ears laid back, eyes half shut, settle. */
function groom(k: number): { weight: number; pose: Partial<RabbitPose> } {
  const weight = smooth(0, 0.14, k) * (1 - smooth(0.86, 1, k))
  const wipe = Math.sin(k * 2.5 * 3 * Math.PI * 2) * smooth(0.18, 0.3, k) * (1 - smooth(0.74, 0.84, k))
  return { weight, pose: { pitch: -0.42, squash: 1.08, arch: 0.25, fore: 1.75 + wipe * 0.28, headPitch: 0.34 + wipe * 0.08, ears: -0.45, blink: 0.55 } }
}

/**
 * Idle life between hops, a pure function of time and a per-rabbit seed: breathing, a slow look about,
 * blinks (now and then a double), bursts of nose twitches, an ear flick, both ears swivelling toward a
 * sound, and now and then a wash. Any `t` can be drawn directly, so a frozen clock pins it exactly.
 */
export function idlePose(t: number, seed = 0): RabbitPose {
  const breath = Math.sin((t / 1.5) * Math.PI * 2)
  let blink = 0
  for (const at of [since(t, 3.6, 2.2, 1, seed), since(t - 0.24, 3.6, 2.2, 1, seed, 0.25)]) {
    if (at === null || at < 0) continue
    blink = Math.max(blink, at < 0.06 ? at / 0.06 : 1 - Math.min(1, (at - 0.06) / 0.1))
  }
  const tw = since(t, 2.7, 1.2, 2, seed, 0.65)
  const twitches = 3 + Math.floor(hash(Math.floor(t / 2.7), 3, seed) * 4)
  const twitch = tw !== null && tw > 0 && tw < twitches / 3 ? Math.max(0, Math.sin(tw * 3 * Math.PI * 2)) : 0
  const fl = since(t, 5.8, 3, 4, seed)
  const side = hash(Math.floor(t / 5.8), 5, seed) < 0.5 ? -1 : 1
  // Snap out over 0.08 s, then spring back with an overshoot.
  const flick = fl === null || fl < 0 || fl > 0.7 ? 0 : (fl < 0.08 ? fl / 0.08 : Math.exp(-(fl - 0.08) * 8) * Math.cos((fl - 0.08) * 15)) * 0.44 * side
  const sw = since(t, 7.3, 3, 6, seed, 0.7)
  const swivel = sw === null || sw < 0 ? 0 : smooth(0, 0.25, sw) * (1 - smooth(1.5, 1.8, sw)) * 0.35 * (hash(Math.floor(t / 7.3), 7, seed) < 0.5 ? -1 : 1)
  const headYaw = Math.sin(t * 0.37 + seed) * 0.3 + Math.sin(t * 0.91 + seed * 2) * 0.1
  const pose: RabbitPose = {
    ...REST,
    squash: 1 + breath * 0.025,
    headYaw,
    headPitch: Math.sin(t * 0.53 + seed * 3) * 0.06,
    gazeX: -Math.sin(t * 0.37 + seed) * 0.6,
    gazeY: -0.2,
    blink,
    twitch,
    flick,
    swivel,
  }
  const gr = since(t, 14, 5, 8, seed, 0.5)
  if (gr === null || gr < 0 || gr > 2.5) return pose
  const { weight: w, pose: g } = groom(gr / 2.5)
  const mix = (a: number, b: number | undefined) => (b === undefined ? a : a + (b - a) * w)
  return {
    ...pose,
    pitch: mix(pose.pitch, g.pitch),
    squash: mix(pose.squash, g.squash),
    arch: mix(pose.arch, g.arch),
    fore: mix(pose.fore, g.fore),
    headPitch: mix(pose.headPitch, g.headPitch),
    headYaw: pose.headYaw * (1 - w),
    ears: mix(pose.ears, g.ears),
    blink: Math.max(pose.blink, (g.blink ?? 0) * w),
  }
}

/** One wash, for dev pages: the groom pose at k (0 to 1) over a resting rabbit. */
export function groomPose(k: number): RabbitPose {
  const { weight: w, pose: g } = groom(k)
  const mix = (a: number, b: number | undefined) => (b === undefined ? a : a + (b - a) * w)
  return { ...REST, pitch: mix(0, g.pitch), squash: mix(1, g.squash), arch: mix(0, g.arch), fore: mix(0, g.fore), headPitch: mix(0, g.headPitch), ears: mix(0, g.ears), blink: (g.blink ?? 0) * w }
}
