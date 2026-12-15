/**
 * The portrait's head: the face a card shows, the nearest a figure is ever seen (`figure.ts` uses it
 * at the `portrait` level only). The head is carved for the planes a modeller blocks in first (brow
 * ridge, eye sockets, the bridge between them, cheekbones and the hollow under them, temples, the
 * muzzle round the mouth, the jaw's corner and the chin), each scaled by the kind's cast (`features`)
 * and the person's own `Face`. On it: lidded eyes, a nose of bridge, tip, wings and nostrils, lips
 * with a bow, hair as locks over the scalp (or a braid), a beard with volume and a moustache, horns
 * that curve, tusks, and a reptile's scale plates.
 *
 * This module and `figure.ts` import each other; every use is inside a function, so neither needs
 * the other while it loads.
 */

import { BufferAttribute, BufferGeometry, CylinderGeometry, SphereGeometry, Vector3 } from 'three'
import { bell, blob, BONE, FACE, JOINT, loft, smooth, type FigurePiece, type FigurePlan, type Ring } from './figure'

/** One person's face about their kind's: each measure from -1 to 1. */
export interface Face {
  /** Narrow to broad. */
  readonly jaw: number
  /** Receding to strong. */
  readonly chin: number
  /** Low and soft to high and sharp. */
  readonly cheeks: number
  /** Small to large. */
  readonly nose: number
  /** Thin to full. */
  readonly lips: number
  /** Light to heavy. */
  readonly brow: number
  /** Hair from 0, cropped, to 1, past the shoulders. */
  readonly hair: number
  /** Hair gathered in a braid down the back. */
  readonly braid: boolean
}

/** A face with every measure at its kind's middle. */
export const PLAIN_FACE: Face = { jaw: 0, chin: 0, cheeks: 0, nose: 0, lips: 0, brow: 0, hair: 0.35, braid: false }

/** A face from a seed: the same seed, the same face; each measure spread over -0.8 to 0.8. */
export function faceFrom(seed: number): Face {
  const unit = (k: number): number => {
    let h = Math.imul(seed ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b)
    h ^= h >>> 13
    h = Math.imul(h, 0xc2b2ae35)
    return ((h ^ (h >>> 16)) >>> 0) / 0x100000000
  }
  const spread = (k: number) => (unit(k) * 2 - 1) * 0.8
  return { jaw: spread(0), chin: spread(1), cheeks: spread(2), nose: spread(3), lips: spread(4), brow: spread(5), hair: unit(6), braid: unit(7) > 0.8 }
}

/** The head's ellipsoid: half-sizes about its middle, the same as the other levels' head. */
const HEAD = [0.095, 0.122, 0.108] as const
/** Segments round and down the portrait's head: 630 triangles, the most of any part. */
const SEGMENTS = [21, 16] as const

/** The kind's cast as a number: 1 broad, -1 fine. */
const castOf = (plan: FigurePlan): number => (plan.features === 'broad' ? 1 : plan.features === 'fine' ? -1 : 0)

/** The skull, carved: each vertex moved along its direction by bumps and dents placed on the unit sphere. */
function skull(plan: FigurePlan, f: Face): BufferGeometry {
  const g = new SphereGeometry(1, SEGMENTS[0], SEGMENTS[1])
  const p = g.attributes.position!
  const cast = castOf(plan)
  const broad = Math.max(0, cast)
  const fine = Math.max(0, -cast)
  const jaw = f.jaw + 0.8 * cast
  const brow = 1 + 0.45 * f.brow + 0.45 * broad
  const cheeks = 1 + 0.5 * f.cheeks + 0.3 * fine
  const cheekY = -0.14 + 0.05 * f.cheeks + 0.04 * fine
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i)
    let y = p.getY(i)
    let z = p.getZ(i)
    const ax = Math.abs(x)
    const front = smooth(0.55, 0.95, z)
    let r = 1
    r += 0.07 * brow * bell(y, 0.2, 0.08) * front * (1 - smooth(0.5, 0.75, ax))
    r -= 0.075 * bell(ax, 0.34, 0.12) * bell(y, 0.05, 0.09) * front
    r += 0.045 * bell(x, 0, 0.07) * bell(y, 0.06, 0.1) * front
    r += 0.07 * cheeks * bell(ax, 0.56, 0.13) * bell(y, cheekY, 0.1) * smooth(0.3, 0.7, z)
    r -= 0.035 * (1 + 0.5 * fine) * bell(ax, 0.55, 0.15) * bell(y, -0.42, 0.12) * smooth(0.2, 0.7, z)
    r -= 0.03 * bell(ax, 0.8, 0.12) * bell(y, 0.3, 0.15) * smooth(-0.1, 0.5, z)
    r += 0.035 * bell(ax, 0, 0.3) * bell(y, -0.48, 0.13) * front
    r += (0.05 + 0.035 * f.chin) * bell(x, 0, 0.2) * bell(y, -0.86, 0.09) * front
    x *= r
    y *= r
    z *= r
    // A face is flatter than a ball and narrows from the cheeks to the chin, which comes forward; a
    // broad jaw keeps its corner below the ear.
    if (z > 0.55) z = 0.55 + (z - 0.55) * 0.55
    const low = smooth(0, -0.95, y)
    x *= 1 - (0.3 - 0.09 * jaw) * low
    x *= 1 + 0.05 * jaw * bell(y, -0.62, 0.15) * bell(z, 0.1, 0.4)
    if (z > 0) z *= 1 + (0.12 + 0.05 * f.chin) * low * smooth(0.3, 0.9, z)
    if (z < 0 && y > -0.3) z *= 1.06
    p.setXYZ(i, x * HEAD[0], JOINT.head + y * HEAD[1], z * HEAD[2])
  }
  g.computeVertexNormals()
  return g
}

/**
 * A tube along a path, `sides` round, closed at its end: at each point `w` across and `d` deep, the
 * depth along `out` (a lock lies flat on the scalp: its depth is the scalp's outward direction).
 */
function tube(path: readonly Vector3[], size: (k: number) => readonly [number, number], sides: number, out: (p: Vector3) => Vector3): BufferGeometry {
  const pos: number[] = []
  const idx: number[] = []
  const n = path.length
  const along = new Vector3()
  const across = new Vector3()
  for (let i = 0; i < n; i++) {
    along.subVectors(path[Math.min(n - 1, i + 1)]!, path[Math.max(0, i - 1)]!).normalize()
    const o = out(path[i]!).clone()
    o.addScaledVector(along, -o.dot(along)).normalize()
    across.crossVectors(along, o)
    const [w, d] = size(i / (n - 1))
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2
      const v = path[i]!.clone().addScaledVector(across, Math.cos(a) * w).addScaledVector(o, Math.sin(a) * d)
      pos.push(v.x, v.y, v.z)
    }
  }
  for (let i = 0; i + 1 < n; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j
      const b = i * sides + ((j + 1) % sides)
      idx.push(a, b + sides, b, a, a + sides, b + sides)
    }
  }
  const last = path[n - 1]!
  const end = last.clone().addScaledVector(along.subVectors(last, path[n - 2]!).normalize(), size(1)[0] * 0.6)
  const tip = pos.length / 3
  pos.push(end.x, end.y, end.z)
  for (let j = 0; j < sides; j++) idx.push((n - 1) * sides + j, tip, (n - 1) * sides + ((j + 1) % sides))
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/**
 * The `Actor.show` bit that shuts a portrait's eyes: lids over the whole eye and their lashes, drawn
 * only while it is set (a blink, sleep). Baker's own, high so it clears the bits a game gives its
 * props (Ensonya's load is 1).
 */
export const SHUT_EYES_BIT = 1 << 7

/** Eyes with an upper lid and a lash line, brows, the nose and the lips. */
function features(plan: FigurePlan, f: Face): FigurePiece[] {
  const cast = castOf(plan)
  const hy = JOINT.head
  const y = hy + 0.008
  const head = BONE.head
  const pieces: FigurePiece[] = []
  for (const s of [-1, 1]) {
    pieces.push(
      { geometry: blob(6, 4, [0.019, 0.011, 0.008], [s * 0.035, y, FACE - 0.006]), bone: head, colour: 'white' },
      { geometry: blob(5, 3, [0.0085, 0.0085, 0.004], [s * 0.034, y - 0.0005, FACE + 0.0005]), bone: head, colour: 'eye' },
      // The upper lid over the eye's top third, and its lashes: what turns a ball into a look.
      { geometry: blob(6, 3, [0.0205, 0.0052, 0.0092], [s * 0.035, y + 0.0105, FACE - 0.0048]), bone: head, colour: 'skin' },
      { geometry: blob(6, 2, [0.0195, 0.0014, 0.0062], [s * 0.035, y + 0.0068, FACE - 0.0004]), bone: head, colour: 'hair' },
      // Shut: a lid over the whole eye, in front of the ball, under the open lid's lash line. Only its
      // front half, which is all that shows: 12 triangles. Coarser (5 by 2 whole) let the ball show
      // through; a dressed dwarf's portrait sits 6 under Ensonya's 4,000 with these.
      { geometry: new SphereGeometry(1, 3, 3, 0, Math.PI).scale(0.0208, 0.0118, 0.0078).translate(s * 0.035, y + 0.0005, FACE - 0.0021), bone: head, colour: 'skin', shown: SHUT_EYES_BIT },
    )
    const brow = 0.006 * (1 + 0.35 * f.brow + 0.3 * Math.max(0, cast))
    pieces.push({ geometry: new CylinderGeometry(brow, brow * 0.8, 0.036, 5, 1, true).rotateZ(Math.PI / 2 + s * (0.12 - 0.1 * f.brow)).translate(s * 0.037, y + 0.023, FACE + 0.002), bone: head, colour: 'hair', flat: true })
  }
  if ((plan.face ?? 'human') !== 'human') return pieces
  // The nose: a bridge of diamond rings from between the brows to the tip, a ball of a tip, the wings
  // either side and the nostrils under them. Broad noses spread, fine ones narrow and lengthen.
  const ns = 1 + 0.22 * f.nose + 0.08 * cast
  const nw = 1 + 0.45 * Math.max(0, cast) - 0.15 * Math.max(0, -cast) + 0.15 * f.nose
  const bridge: Ring[] = [
    { y: hy - 0.034 * ns, rx: 0.011 * nw, rz: 0.01 * ns, z: FACE + 0.011 * ns },
    { y: hy - 0.024 * ns, rx: 0.01 * nw, rz: 0.012 * ns, z: FACE + 0.011 * ns },
    { y: hy - 0.004, rx: 0.0075 * nw, rz: 0.009 * ns, z: FACE + 0.002 * ns },
    { y: hy + 0.022, rx: 0.0055 * nw, rz: 0.004, z: FACE - 0.006 },
  ]
  pieces.push(
    { geometry: loft(bridge, 4, { bottom: true }), bone: head, colour: 'skin', flat: true },
    { geometry: blob(6, 4, [0.0105 * nw, 0.0095 * ns, 0.009], [0, hy - 0.029 * ns, FACE + 0.022 * ns]), bone: head, colour: 'skin' },
  )
  for (const s of [-1, 1]) {
    pieces.push(
      { geometry: blob(5, 3, [0.0078 * nw, 0.0068, 0.0085], [s * 0.0125 * nw, hy - 0.033 * ns, FACE + 0.011 * ns]), bone: head, colour: 'skin' },
      // Under the tip, facing down: seen from the front, only a sliver.
      { geometry: blob(4, 2, [0.0036 * nw, 0.0012, 0.0032], [s * 0.0062 * nw, hy - 0.0392 * ns, FACE + 0.0145 * ns]), bone: head, colour: 'eye' },
    )
  }
  // Lips: the upper as two halves meeting in a bow under a small middle, the lower fuller, the line between dark.
  const lw = 1 + 0.12 * Math.max(0, cast) - 0.08 * Math.max(0, -cast)
  const full = 1 + 0.35 * f.lips
  pieces.push(
    { geometry: blob(5, 3, [0.0068, 0.0058 * full, 0.0082], [0, hy - 0.0603, FACE - 0.0078]), bone: head, colour: 'lip' },
    { geometry: blob(8, 4, [0.019 * lw, 0.0075 * full, 0.009], [0, hy - 0.0735, FACE - 0.0135]), bone: head, colour: 'lip' },
    { geometry: blob(8, 2, [0.022 * lw, 0.0016, 0.0062], [0, hy - 0.0665, FACE - 0.0105]), bone: head, colour: 'eye' },
  )
  for (const s of [-1, 1]) pieces.push({ geometry: blob(6, 3, [0.0125 * lw, 0.0055 * full, 0.0082], [s * 0.0105 * lw, hy - 0.0618, FACE - 0.0102]), bone: head, colour: 'lip' })
  return pieces
}

/** The scalp's ellipsoid, tipped back as the hair cap is: a point on it by angle down from the crown and round from the front (toward +x). */
const SCALP_MIDDLE = new Vector3(0, 0.008, -0.008)
const SCALP = [0.104, 0.133, 0.119] as const
const TIP = -0.5
function onScalp(down: number, round: number, lift: number): Vector3 {
  const x = SCALP[0] * Math.sin(down) * Math.sin(round) * lift
  const y = SCALP[1] * Math.cos(down) * lift
  const z = SCALP[2] * Math.sin(down) * Math.cos(round) * lift
  // The cap's tip back, as `rotateX(TIP)`.
  const c = Math.cos(TIP)
  const s = Math.sin(TIP)
  return new Vector3(x, JOINT.head + SCALP_MIDDLE.y + y * c - z * s, SCALP_MIDDLE.z + y * s + z * c)
}

/**
 * Locks over the scalp, as (round from the front, crown angle where it starts, where it ends, width,
 * sweep round as it falls): the crown's spray, a fringe swept to one side, locks over the temples
 * and down the back. A person's hair length draws the fringe, sides and back further down.
 */
const LOCKS: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0.05, 0.85, 0.036, 0.15],
  [0.75, 0.1, 1.0, 0.036, 0.2],
  [-0.75, 0.1, 1.0, 0.036, -0.2],
  [1.55, 0.15, 1.25, 0.036, 0.1],
  [-1.55, 0.15, 1.25, 0.036, -0.1],
  [2.35, 0.15, 1.4, 0.036, 0.05],
  [-2.35, 0.15, 1.4, 0.036, -0.05],
  [Math.PI, 0.15, 1.5, 0.04, 0],
  [0.3, 0.45, 1.32, 0.026, 0.3],
  [-0.25, 0.5, 1.28, 0.026, 0.25],
  [1.15, 0.6, 1.62, 0.03, 0.12],
  [-1.15, 0.6, 1.62, 0.03, -0.12],
  [2.65, 0.5, 1.8, 0.034, 0],
  [-2.65, 0.5, 1.8, 0.034, 0],
  [Math.PI, 0.6, 1.85, 0.034, 0],
]

/** Hair: a scalp under locks, the back's falling to the shoulders if long, or gathered into a braid. */
function hair(plan: FigurePlan, f: Face): FigurePiece[] {
  const head = BONE.head
  const length = plan.hair === 'long' ? Math.max(0.8, f.hair) : f.hair
  const braided = plan.hair === 'braid' || f.braid
  const pieces: FigurePiece[] = [
    { geometry: new SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.101, 0.13, 0.116).rotateX(TIP).translate(0, JOINT.head + 0.008, -0.008), bone: head, colour: 'hair' },
  ]
  const outward = (p: Vector3) => p.clone().sub(new Vector3(0, JOINT.head + SCALP_MIDDLE.y, SCALP_MIDDLE.z))
  for (const [round, from, to, width, sweep] of LOCKS) {
    const back = Math.abs(round) > 2
    const side = !back && Math.abs(round) > 1
    const end = to + (side ? 0.35 : back ? 0.15 : 0.12) * length
    const path: Vector3[] = []
    // Two segments a lock over the scalp: a third cost 90 triangles across the head for a curve no one sees.
    for (let k = 0; k <= 2; k++) path.push(onScalp(from + ((end - from) * k) / 2, round + (sweep * k) / 2, 1.05))
    // Long hair at the back falls straight on, to the shoulders at its longest, unless braided.
    const fall = back && !braided ? Math.max(0, length - 0.5) * 0.42 : 0
    if (fall > 0) {
      const last = path[path.length - 1]!
      path.push(last.clone().add(new Vector3(0, -fall * 0.5, -0.008)), last.clone().add(new Vector3(0, -fall, -0.012)))
    }
    // Tubes are smooth-shaded: flat, each triangle takes three vertices of its own, and the portrait's 7,000 run out.
    // Three sides: a ridge outward over a base flat on the scalp, which is how a lock lies.
    const geometry = tube(path, (k) => [width * (1 - 0.6 * k ** 1.5), 0.0075 * (1 - 0.45 * k)], 3, outward)
    pieces.push({ geometry, bone: head, colour: 'hair' })
  }
  if (braided) {
    const path: Vector3[] = []
    for (let k = 0; k <= 7; k++) path.push(new Vector3(0, JOINT.head - 0.07 - k * 0.04 * (0.6 + length * 0.5), -0.112 - k * 0.002))
    // A braid's plaits: its width swells and pinches three times a hand's length.
    pieces.push({ geometry: tube(path, (k) => [0.017 * (1 - 0.35 * k) * (0.8 + 0.2 * Math.abs(Math.cos(k * Math.PI * 7))), 0.013 * (1 - 0.3 * k)], 5, () => new Vector3(0, 0, -1)), bone: head, colour: 'hair' })
    const tie = path[path.length - 1]!
    pieces.push({ geometry: new CylinderGeometry(0.009, 0.009, 0.01, 6).translate(tie.x, tie.y, tie.z), bone: head, colour: 'accent' })
  }
  return pieces
}

/** A beard from the cheeks to below the chin, open round the mouth, with a moustache; a dwarf's ends in two braids. */
function beard(plan: FigurePlan, f: Face): FigurePiece[] {
  const head = BONE.head
  const hy = JOINT.head
  const l = plan.beard === 'short' ? 0.05 : 0.15 + 0.04 * f.jaw
  const rings: Ring[] = [
    { y: hy - 0.085 - l, rx: 0.02, rz: 0.018, z: FACE - 0.03 },
    { y: hy - 0.085 - l * 0.7, rx: 0.05, rz: 0.04, z: FACE - 0.033 },
    { y: hy - 0.085 - l * 0.35, rx: 0.072, rz: 0.052, z: FACE - 0.04 },
    { y: hy - 0.088, rx: 0.088, rz: 0.058, z: FACE - 0.05 },
    { y: hy - 0.06, rx: 0.097, rz: 0.054, z: FACE - 0.064 },
    { y: hy - 0.025, rx: 0.1, rz: 0.044, z: FACE - 0.078 },
    { y: hy + 0.005, rx: 0.099, rz: 0.035, z: FACE - 0.088 },
  ]
  const pieces: FigurePiece[] = [{ geometry: loft(rings, 10, { bottom: true }), bone: head, colour: 'hair', flat: true }]
  for (const s of [-1, 1]) {
    const path = [new Vector3(s * 0.004, hy - 0.046, FACE + 0.006), new Vector3(s * 0.02, hy - 0.053, FACE - 0.001), new Vector3(s * 0.034, hy - 0.072, FACE - 0.016)]
    pieces.push({ geometry: tube(path, (k) => [0.0075 * (1 - 0.4 * k), 0.0055], 4, () => new Vector3(0, 0, 1)), bone: head, colour: 'hair' })
  }
  if (plan.beard === 'braided') {
    for (const s of [-1, 1]) {
      const top = hy - 0.085 - l * 0.85
      const path: Vector3[] = []
      for (let k = 0; k <= 5; k++) path.push(new Vector3(s * 0.016, top - k * 0.022, FACE - 0.032 + k * 0.001))
      pieces.push({ geometry: tube(path, (k) => [0.012 * (1 - 0.3 * k) * (0.8 + 0.2 * Math.abs(Math.cos(k * Math.PI * 5))), 0.01], 4, () => new Vector3(0, 0, 1)), bone: head, colour: 'hair' })
      const end = path[path.length - 1]!
      pieces.push({ geometry: new CylinderGeometry(0.009, 0.009, 0.012, 6).translate(end.x, end.y - 0.004, end.z), bone: head, colour: 'metal' })
    }
  }
  return pieces
}

/** A horn along a curve from its root on the skull, tapering to a point. */
function horn(kind: NonNullable<FigurePlan['horns']>, s: -1 | 1): BufferGeometry {
  // Where it starts, the way it first points, how it bends each step (back about x, out about z), length and root radius.
  // Rooted at the hairline's corners, in front of the hair, so the hair never hides them.
  const [up, back, out, bend, flare, length, r] =
    kind === 'great' ? [0.85, -0.25, 0.45, -0.2, 0.06, 0.28, 0.036] : kind === 'swept' ? [0.25, -0.95, 0.15, 0.05, 0, 0.22, 0.024] : [0.85, -0.3, 0.35, -0.36, 0.05, 0.18, 0.024]
  const dir = new Vector3(s * out, up, back).normalize()
  const at = new Vector3(s * 0.05, JOINT.head + 0.078, 0.04)
  const path = [at.clone()]
  const step = length / 6
  for (let k = 0; k < 6; k++) {
    at.addScaledVector(dir, step)
    path.push(at.clone())
    dir.applyAxisAngle(new Vector3(1, 0, 0), bend).applyAxisAngle(new Vector3(0, 0, 1), -s * flare).normalize()
  }
  return tube(path, (k) => [r * (1 - 0.85 * k), r * (1 - 0.85 * k)], 6, (p) => p.clone().sub(new Vector3(0, JOINT.head, 0)))
}

/** A reptile's face: plates down the snout's ridge, over each brow and along each cheek. */
function scales(): FigurePiece[] {
  const hy = JOINT.head
  const head = BONE.head
  const pieces: FigurePiece[] = []
  // Along the snout (`figure.ts`'s muzzle: 0.14 long from FACE - 0.03, its top falling from 0.048 to 0.028 over the mouth's line).
  for (let k = 0; k < 5; k++) {
    const t = 0.1 + k * 0.19
    pieces.push({ geometry: blob(4, 2, [0.016 * (1 - 0.4 * t), 0.004, 0.012], [0, hy - 0.045 + 0.048 - 0.02 * t + 0.003, FACE - 0.03 + 0.14 * t]), bone: head, colour: 'horn', flat: true })
  }
  // The brow's and cheeks' plates in the skin's own colour: relief that catches the light, where the
  // snout's ridge stands out in horn.
  for (const s of [-1, 1]) {
    pieces.push({ geometry: new SphereGeometry(1, 4, 2).scale(0.02, 0.005, 0.012).rotateZ(s * 0.15).translate(s * 0.04, hy + 0.036, FACE - 0.008), bone: head, colour: 'skin', flat: true })
    for (let k = 0; k < 3; k++) pieces.push({ geometry: blob(4, 2, [0.005, 0.011, 0.013], [s * (0.08 - k * 0.004), hy - 0.02 - k * 0.022, FACE - 0.04 - k * 0.006]), bone: head, colour: 'skin', flat: true })
  }
  return pieces
}

/** The portrait's head and everything on it but ears, snout and beak (`figure.ts` keeps those). */
export function portraitHead(plan: FigurePlan, f: Face): FigurePiece[] {
  const head = BONE.head
  const pieces: FigurePiece[] = [{ geometry: skull(plan, f), bone: head, colour: 'skin', flat: true }, ...features(plan, f)]
  if ((plan.hair ?? 'cap') !== 'none') pieces.push(...hair(plan, f))
  if (plan.beard) pieces.push(...beard(plan, f))
  if (plan.horns) for (const s of [-1, 1] as const) pieces.push({ geometry: horn(plan.horns, s), bone: head, colour: 'horn' })
  if (plan.tusks) {
    for (const s of [-1, 1]) {
      const hy = JOINT.head
      const path = [new Vector3(s * 0.03, hy - 0.078, FACE - 0.016), new Vector3(s * 0.034, hy - 0.062, FACE - 0.006), new Vector3(s * 0.041, hy - 0.045, FACE - 0.008)]
      pieces.push({ geometry: tube(path, (k) => [0.0065 * (1 - 0.7 * k), 0.0065 * (1 - 0.7 * k)], 5, () => new Vector3(0, 0, 1)), bone: head, colour: 'white' })
    }
  }
  if (plan.scales) pieces.push(...scales())
  return pieces
}
