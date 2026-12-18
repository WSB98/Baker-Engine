import { BufferAttribute, BufferGeometry, ConeGeometry, CylinderGeometry, SphereGeometry } from 'three'
import { PLAIN_FACE, portraitHead, type Face } from './face'

/**
 * Figures: people and creatures designed in code, one description drawn at four levels of detail
 * (`docs/modules/art.md`, "Figures"). A figure is a plan (its frame and features: a face, ears, horns,
 * a tail), a build (proportions as numbers, each person their own), colours by role (skin, hair,
 * shirt), and any pieces a game adds (clothing, gear), all in one reference space: a person 1.7 tall,
 * facing +z, standing on y = 0, arms hanging.
 *
 * The plan and its pieces are built once per level as a `Template`; a person is a `bake` of templates
 * with their build and colours, a copy and a few multiply-adds a vertex. Every vertex carries its bone
 * (`aBone`) and the joint it turns about (`aPivot`, its height and depth), so one vertex shader poses
 * any figure (`cast.ts`), and gear deforms with the body it is worn on.
 */

export const DETAILS = ['far', 'local', 'street', 'portrait'] as const
/**
 * How finely a figure is built: `far` a few dozen triangles (a figure a few pixels tall), `local`
 * about 100 to 160, `street` about 600 (a person a quarter of the screen), `portrait` about 2,850
 * (a face of its own, `face.ts`; hands and feet).
 */
export type Detail = (typeof DETAILS)[number]

/**
 * Bones a vertex moves with. A creature's frame (`dragon`) reads them as its own: hind legs, forelegs, neck.
 * `cape` is cloth hung from a person's shoulders (`cape.ts`): it moves with the upper body, and a game's
 * vertex hook (`CastOptions.vertex`) moves it further. Its vertices carry their place on the cape in
 * `aBend` and their figure's frame in `aPivot` and `aPrint` (`bake`), as a cape never bends at a joint,
 * turns about one, or takes a crest. `hem` is the same for cloth hung from the waist (`hem.ts`): a
 * robe, a skirt, a tunic's skirt, kept off the legs.
 */
export const BONE = { torso: 0, legR: 1, legL: 2, armR: 3, armL: 4, head: 5, tail: 6, wingR: 7, wingL: 8, cape: 9, hem: 10 } as const
export type Bone = (typeof BONE)[keyof typeof BONE]

/** Colour roles a piece takes from the figure's colours; a piece may give its own colour instead. */
export const ROLES = ['skin', 'hair', 'shirt', 'legs', 'shoes', 'horn', 'eye', 'white', 'lip', 'accent', 'metal'] as const
export type Role = (typeof ROLES)[number]
/** Linear RGB, 0 to 1. */
export type Rgb = readonly [number, number, number]
export type Colours = Readonly<Record<Role, Rgb>>

/**
 * Joints of the reference body, metres: where its limbs turn and how it is proportioned. `knee` and
 * `elbow` are the heights a leg and an arm bend at (`FigurePiece.bend`), at the narrow ring of each;
 * `ankle` is where a shin ends (`frameOf`, and the feet `rise` plants).
 */
export const JOINT = { hip: 0.86, hipX: 0.095, shoulder: 1.38, shoulderX: 0.2, neck: 1.45, head: 1.585, knee: 0.48, elbow: 1.15, ankle: 0.1 } as const
/**
 * Half the height a limb bends over about its knee or elbow, metres: a vertex this far below the
 * joint turns with the shin or forearm, one this far above stays with the thigh or upper arm, and
 * one between turns part way, so the joint keeps its volume.
 */
const BEND_BAND = 0.05
/** The front of the face, metres before the head's middle: where features sit. */
export const FACE = 0.094

/**
 * Proportions as numbers, each a multiple of the reference body's (1 is a human's): a dwarf's short
 * legs and broad shoulders, an ogre's paunch, a child's big head. Height is the figure's scale, not here.
 */
export interface Build {
  readonly legs: number
  readonly torso: number
  /** Breadth of the torso and limbs. */
  readonly girth: number
  readonly shoulders: number
  readonly hips: number
  readonly head: number
  readonly arms: number
  /** A paunch, 0 to 1. */
  readonly belly: number
}
export const BUILD: Build = { legs: 1, torso: 1, girth: 1, shoulders: 1, hips: 1, head: 1, arms: 1, belly: 0 }

/** What a figure is: its frame and its features, the same for everyone of a kind. */
export interface FigurePlan {
  /** `dragon`: a four-legged winged creature with a long neck and tail, on its own bones and motion. */
  readonly frame?: 'biped' | 'dragon'
  /** `muzzle`: a reptile's (dragonborn, kobolds); `beak`: a bird's. */
  readonly face?: 'human' | 'muzzle' | 'beak'
  readonly ears?: 'round' | 'pointed' | 'long'
  readonly horns?: 'small' | 'great' | 'swept'
  /** `braid`: a braid down the back at the portrait, a cap elsewhere. */
  readonly hair?: 'cap' | 'long' | 'braid' | 'none'
  /** `braided`: a full beard ending in two braids at the portrait. */
  readonly beard?: 'full' | 'short' | 'braided'
  readonly tusks?: boolean
  /** The face's cast at the portrait (`face.ts`): `broad` a heavy jaw, brow and nose; `fine` a narrow jaw, high cheekbones, a fine nose. */
  readonly features?: 'broad' | 'fine'
  /** Scale plates on the snout, brow and cheeks at the portrait: a reptile's face. */
  readonly scales?: boolean
  readonly tail?: boolean
  readonly wings?: 'fae' | 'feathered'
}

/** One piece of a figure, in reference space, moving with one bone. */
export interface FigurePiece {
  readonly geometry: BufferGeometry
  readonly bone: Bone
  /** A colour role, or a colour of its own. */
  readonly colour: Role | Rgb
  /** The joint it turns about (height, depth); by default its bone's. */
  readonly pivot?: readonly [number, number]
  /**
   * The height its limb bends at, a knee or an elbow (reference space; at the depth of `pivot`): what
   * is below it turns with the shin or forearm. By default a person's (`JOINT.knee` on the leg bones,
   * `JOINT.elbow` on the arms) and none on the other bones. A creature's legs must give their own:
   * without one, a foreleg takes a person's elbow height and may fold about a point above itself.
   * A creature's joint away from its pivot's depth gives both, height and depth: a head that bends at
   * the end of its neck (`Actor.poll`), with `held` so all of it turns.
   */
  readonly bend?: number | readonly [height: number, depth: number]
  /** Held in the hand: all of it turns with the forearm, however far it reaches above the elbow (a haft, a shield). */
  readonly held?: boolean
  /**
   * A pole drawn two ways, as two pieces: `rest` as it is carried (upright beside the body, say), drawn
   * in every act but the fighting ones (thrust, fall, guard, reel); `levelled`, built along the hanging
   * forearm with its point down, held, so the raised forearm of a fighting act carries its point
   * forward, drawn only in those acts. A spear's point would go back over the shoulder otherwise.
   */
  readonly stance?: 'rest' | 'levelled'
  /** Faceted: each face shaded flat, as a carved face is. Default smooth. */
  readonly flat?: boolean
  /** Shown only while the figure's `show` mask has this bit (a load picked up, a drawn blade). 0 is always. */
  readonly shown?: number
  /** Where a crest prints: the chest's front takes the print's square. */
  readonly print?: boolean
  /**
   * A copy of a carried item (`hands.ts` `carried`): the item's place in the figure's carried list (0
   * to 14) and which copy this is, stowed on its socket or held in a hand. The cast shows the copy
   * where the item is now, by the figure's `Actor.hands`; `shown` is ignored on it.
   */
  readonly item?: { readonly index: number; readonly copy: 'stowed' | 'right' | 'left' }
}

/**
 * `aShow` from here up is a carried item's copy (`FigurePiece.item`): 256 + its index x 4 + its copy
 * (0 stowed, 1 right hand, 2 left). Show bits are a byte, so they never reach it.
 */
export const ITEM_SHOW = 256

/**
 * Segments by level: round the torso, round a limb, a head's sphere (round and down), a hair cap's.
 * Tuned to the budgets: about 40 triangles far, 160 local, 850 street, 2,850 portrait for a person
 * before clothes; the head takes the most at the finer levels, since a face is what is looked at, and
 * street limbs are 6-sided, since at a quarter of the screen fewer sides read as boxes.
 */
const SIDES: Readonly<Record<Detail, number>> = { far: 3, local: 5, street: 8, portrait: 10 }
const LIMB_SIDES: Readonly<Record<Detail, number>> = { far: 3, local: 3, street: 6, portrait: 8 }
/** The head and hair cap below the portrait, which draws its own (`face.ts`). */
const HEAD_SEGMENTS: Readonly<Record<Exclude<Detail, 'portrait'>, readonly [number, number]>> = { far: [4, 2], local: [5, 4], street: [10, 8] }
const HAIR_SEGMENTS: Readonly<Record<Exclude<Detail, 'portrait'>, readonly [number, number]>> = { far: [3, 1], local: [5, 2], street: [10, 4] }
const WING_SEGMENTS: Readonly<Record<Detail, readonly [number, number]>> = { far: [3, 2], local: [4, 2], street: [6, 4], portrait: [8, 5] }
const DRAGON_SEGMENTS: Readonly<Record<Detail, readonly [number, number]>> ={ far: [5, 3], local: [7, 5], street: [12, 8], portrait: [20, 12] }

export interface Ring {
  readonly y: number
  readonly rx: number
  readonly rz: number
  readonly x?: number
  readonly z?: number
}

/**
 * A tube through rings stacked bottom to top, `sides` round, starting at the front (+z), with flat caps
 * where asked. The workhorse of a figure: a torso, a limb, a sleeve, a robe's skirt. With `arc`, only
 * that part of each ring, as turns from the front toward +x (`[0.25, 0.75]` is the back half): a cloak,
 * an apron; an arc is never capped.
 */
export function loft(
  rings: readonly Ring[],
  sides: number,
  { bottom = false, top = false, arc }: { bottom?: boolean; top?: boolean; arc?: readonly [number, number] } = {},
): BufferGeometry {
  const pos: number[] = []
  const idx: number[] = []
  const [from, to] = arc ?? [0, 1]
  // An open arc has a vertex at each end; a closed ring wraps round to its first.
  const across = arc ? sides + 1 : sides
  const at = (r: Ring, j: number): [number, number, number] => {
    const a = (from + ((to - from) * j) / sides) * Math.PI * 2
    return [(r.x ?? 0) + Math.sin(a) * r.rx, r.y, (r.z ?? 0) + Math.cos(a) * r.rz]
  }
  for (const r of rings) for (let j = 0; j < across; j++) pos.push(...at(r, j))
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * across + j
      const b = i * across + ((j + 1) % across)
      idx.push(a, b, b + across, a, b + across, a + across)
    }
  }
  if (arc) {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }
  // Caps get vertices of their own, so their edge stays crisp under smooth normals.
  const cap = (r: Ring, up: boolean) => {
    const c = pos.length / 3
    pos.push(r.x ?? 0, r.y, r.z ?? 0)
    for (let j = 0; j < sides; j++) pos.push(...at(r, j))
    for (let j = 0; j < sides; j++) {
      const a = c + 1 + j
      const b = c + 1 + ((j + 1) % sides)
      if (up) idx.push(c, a, b)
      else idx.push(c, b, a)
    }
  }
  if (bottom) cap(rings[0]!, false)
  if (top) cap(rings[rings.length - 1]!, true)
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Rings with a ring between each pair, for the finer levels: the same silhouette, rounder. */
function refine(rings: readonly Ring[], times: number): Ring[] {
  let out = [...rings]
  for (let t = 0; t < times; t++) {
    const next: Ring[] = []
    for (let i = 0; i < out.length; i++) {
      const r = out[i]!
      next.push(r)
      const s = out[i + 1]
      if (s) next.push({ y: (r.y + s.y) / 2, rx: (r.rx + s.rx) / 2, rz: (r.rz + s.rz) / 2, x: ((r.x ?? 0) + (s.x ?? 0)) / 2, z: ((r.z ?? 0) + (s.z ?? 0)) / 2 })
    }
    out = next
  }
  return out
}

/** An ellipsoid of `w` by `h` segments: radii, centre. */
export function blob(w: number, h: number, [rx, ry, rz]: readonly [number, number, number], [x, y, z]: readonly [number, number, number]): BufferGeometry {
  return new SphereGeometry(1, w, h).scale(rx, ry, rz).translate(x, y, z)
}

export const bell = (v: number, at: number, width: number) => Math.exp(-(((v - at) / width) ** 2))
export const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * The head: an ellipsoid carved into a face. The front flattened, the jaw narrowed to the chin, a brow
 * ridge, eye sockets and cheekbones as bumps and dents along each vertex's direction, so at the street
 * level (shaded flat) they read as the planes of a carved face. The portrait carves its own (`face.ts`).
 */
function head(detail: Exclude<Detail, 'portrait'>): BufferGeometry {
  const [w, h] = HEAD_SEGMENTS[detail]
  const g = new SphereGeometry(1, w, h)
  const p = g.attributes.position!
  const carve = detail === 'street'
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i)
    let y = p.getY(i)
    let z = p.getZ(i)
    if (carve) {
      const front = smooth(0.55, 0.95, z)
      let r = 1
      r += 0.07 * bell(y, 0.2, 0.09) * front * (1 - smooth(0.5, 0.75, Math.abs(x)))
      r -= 0.06 * bell(Math.abs(x), 0.36, 0.14) * bell(y, 0.04, 0.1) * front
      r += 0.06 * bell(Math.abs(x), 0.58, 0.14) * bell(y, -0.14, 0.12) * smooth(0.3, 0.7, z)
      x *= r
      y *= r
      z *= r
    }
    // A face is flatter than a ball, and narrows from the cheeks to the chin, which comes forward.
    if (z > 0.55) z = 0.55 + (z - 0.55) * 0.55
    const jaw = smooth(0, -0.95, y)
    x *= 1 - 0.3 * jaw
    if (z > 0) z *= 1 + 0.12 * jaw * smooth(0.3, 0.9, z)
    // The back of the skull fuller than the front.
    if (z < 0 && y > -0.3) z *= 1.06
    p.setXYZ(i, x * 0.095, JOINT.head + y * 0.122, z * 0.108)
  }
  g.computeVertexNormals()
  return g
}

/** The nose: a wedge down from the brow, wider at the nostrils. */
function nose(scale = 1): BufferGeometry {
  const s = scale
  const top: [number, number, number] = [0, JOINT.head + 0.022, FACE - 0.006]
  const tip: [number, number, number] = [0, JOINT.head - 0.028 * s, FACE + 0.03 * s]
  const l: [number, number, number] = [-0.019 * s, JOINT.head - 0.035 * s, FACE + 0.004]
  const r: [number, number, number] = [0.019 * s, JOINT.head - 0.035 * s, FACE + 0.004]
  const base: [number, number, number] = [0, JOINT.head - 0.037 * s, FACE + 0.012 * s]
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array([...top, ...tip, ...l, ...r, ...base]), 3))
  // Bridge sides, the nostrils' wings, and the underside.
  g.setIndex([0, 2, 1, 0, 1, 3, 2, 4, 1, 1, 4, 3])
  return g
}

/** Features of a face beyond its shape at the street level: eyes, brows, nose and lips (the portrait draws its own, `face.ts`). */
function face(plan: FigurePlan, detail: Detail): FigurePiece[] {
  // A figure a few dozen pixels tall has no face worth its triangles.
  if (detail !== 'street') return []
  const y = JOINT.head + 0.008
  const pieces: FigurePiece[] = []
  for (const s of [-1, 1]) {
    // A little larger than life, so at a pixel or two it still reads as an eye; the brow heavier for the same reason.
    pieces.push({ geometry: blob(4, 2, [0.017, 0.012, 0.006], [s * 0.036, y, FACE - 0.003]), bone: BONE.head, colour: 'eye' })
    pieces.push({ geometry: new CylinderGeometry(0.0075, 0.0075, 0.034, 3, 1, true).rotateZ(Math.PI / 2 + s * 0.12).translate(s * 0.036, y + 0.022, FACE + 0.002), bone: BONE.head, colour: 'hair', flat: true })
  }
  if ((plan.face ?? 'human') === 'human') {
    pieces.push({ geometry: nose(), bone: BONE.head, colour: 'skin', flat: true })
    pieces.push({ geometry: blob(5, 2, [0.025, 0.0065, 0.009], [0, JOINT.head - 0.062, FACE - 0.012]), bone: BONE.head, colour: 'lip', flat: true })
  }
  return pieces
}

/** Hair, ears, horns, beard, tusks, a muzzle or a beak: the head's features by plan. */
function headFeatures(plan: FigurePlan, detail: Detail): FigurePiece[] {
  const pieces: FigurePiece[] = []
  const hy = JOINT.head
  const fine = detail === 'street' || detail === 'portrait'
  // The portrait draws its own hair, horns, tusks and beard (`portraitHead`).
  const own = detail === 'portrait'
  const seg = SIDES[detail]
  const hair = plan.hair ?? 'cap'
  if (hair !== 'none' && detail !== 'far' && detail !== 'portrait') {
    const [w, h] = HAIR_SEGMENTS[detail]
    // A cap tipped back: its rim at the hairline in front, at the nape behind.
    pieces.push({ geometry: new SphereGeometry(1, w, h, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.103, 0.132, 0.118).rotateX(-0.5).translate(0, hy + 0.008, -0.008), bone: BONE.head, colour: 'hair', flat: fine })
    if (hair === 'long')
      pieces.push({ geometry: loft([{ y: hy - 0.17, rx: 0.1, rz: 0.04, z: -0.07 }, { y: hy - 0.02, rx: 0.1, rz: 0.06, z: -0.05 }], seg, { bottom: true }), bone: BONE.head, colour: 'hair' })
  }
  // A round ear is only worth drawing up close; pointed and long ones change the silhouette, so they stay.
  if (plan.ears && detail !== 'far' && (plan.ears !== 'round' || fine)) {
    for (const s of [-1, 1]) {
      const ear =
        plan.ears === 'round'
          ? blob(detail === 'portrait' ? 6 : 5, detail === 'portrait' ? 4 : 3, [0.012, 0.03, 0.022], [s * 0.094, hy - 0.004, -0.006])
          : plan.ears === 'pointed'
            ? new ConeGeometry(0.022, 0.08, fine ? 4 : 3, 1).scale(0.45, 1, 1).rotateZ(-s * 0.95).rotateX(-0.35).translate(s * 0.115, hy + 0.012, -0.01)
            : new ConeGeometry(0.04, 0.2, fine ? 4 : 3, 1).scale(0.4, 1, 1).rotateZ(-s * (Math.PI / 2 - 0.25)).translate(s * 0.18, hy + 0.01, -0.01)
      pieces.push({ geometry: ear, bone: BONE.head, colour: 'skin', flat: fine })
    }
  }
  if (plan.horns && !own) {
    const [r, l, back, splay] = plan.horns === 'great' ? [0.04, 0.22, 0.45, 0.35] : plan.horns === 'swept' ? [0.026, 0.19, 1.2, 0.12] : [0.026, 0.12, 0.45, 0.35]
    for (const s of [-1, 1]) {
      const g = new ConeGeometry(r, l, fine ? 5 : 3, 1).rotateX(-back).rotateZ(-s * splay)
      pieces.push({ geometry: g.translate(s * 0.058, hy + 0.1 + l * 0.32 * Math.cos(back), -0.02 - l * 0.42 * Math.sin(back)), bone: BONE.head, colour: 'horn', flat: fine })
    }
  }
  // A snout or a beak is a few pixels' bump on a figure that far away: it goes without.
  if (plan.face === 'muzzle' && detail !== 'far') {
    const rings: Ring[] = [
      { y: 0, rx: 0.06, rz: 0.048 },
      { y: 0.08, rx: 0.046, rz: 0.038 },
      { y: 0.14, rx: 0.032, rz: 0.028 },
    ]
    pieces.push({ geometry: loft(rings, fine ? 6 : 4, { top: true }).rotateX(Math.PI / 2).translate(0, hy - 0.045, FACE - 0.03), bone: BONE.head, colour: 'skin', flat: fine })
  }
  if (plan.face === 'beak' && detail !== 'far') pieces.push({ geometry: new ConeGeometry(0.035, 0.11, fine ? 5 : 4, 1).rotateX(Math.PI / 2 + 0.25).translate(0, hy - 0.025, FACE + 0.04), bone: BONE.head, colour: 'horn', flat: fine })
  if (plan.tusks && detail !== 'far' && !own) {
    for (const s of [-1, 1]) pieces.push({ geometry: new ConeGeometry(0.011, 0.045, 3, 1).rotateZ(s * 0.25).translate(s * 0.04, hy - 0.06, FACE - 0.005), bone: BONE.head, colour: 'white', flat: true })
  }
  if (plan.beard && detail !== 'far' && !own) {
    const l = plan.beard === 'full' ? 0.2 : 0.1
    const rings: Ring[] = [
      { y: hy - 0.05 - l, rx: 0.025, rz: 0.02, z: FACE - 0.01 },
      { y: hy - 0.07, rx: 0.08, rz: 0.05, z: FACE - 0.045 },
      { y: hy - 0.02, rx: 0.092, rz: 0.06, z: FACE - 0.06 },
    ]
    pieces.push({ geometry: loft(fine ? refine(rings, 1) : rings, seg, { bottom: true }), bone: BONE.head, colour: 'hair', flat: fine })
  }
  return pieces
}

/**
 * Torso rings, bottom to top: crotch, hips, waist, ribs, chest, shoulders, collar, the neck's root. The
 * waist narrower than hips and chest, the chest deeper and forward of the belly, the back flatter.
 */
const TORSO: readonly Ring[] = [
  { y: 0.76, rx: 0.13, rz: 0.1 },
  { y: 0.86, rx: 0.165, rz: 0.115 },
  { y: 0.98, rx: 0.142, rz: 0.1 },
  { y: 1.12, rx: 0.16, rz: 0.113, z: 0.004 },
  { y: 1.26, rx: 0.178, rz: 0.126, z: 0.012 },
  { y: 1.36, rx: 0.172, rz: 0.11, z: 0.004 },
  { y: 1.42, rx: 0.12, rz: 0.085 },
  { y: 1.46, rx: 0.06, rz: 0.055 },
]
/** Leg rings, ankle to hip: the calf full and a little behind, the knee narrow, the thigh round. */
const LEG: readonly Ring[] = [
  { y: 0.1, rx: 0.036, rz: 0.04 },
  { y: 0.27, rx: 0.05, rz: 0.058, z: -0.008 },
  { y: 0.44, rx: 0.044, rz: 0.05 },
  { y: 0.52, rx: 0.05, rz: 0.056, z: 0.004 },
  { y: 0.72, rx: 0.07, rz: 0.076 },
  { y: 0.88, rx: 0.08, rz: 0.085 },
]
/**
 * Arm rings, wrist to the top of the shoulder, hanging relaxed: the upper arm sunk a little into the
 * chest's side so no gap shows, the forearm out a little toward the hand so the hand clears the hips
 * and a tunic's skirt, bent forward at the elbow, fuller below the elbow and flatter at the wrist; the
 * shoulder a round cap, widest a little below its top and curving in toward the neck, its top on the
 * torso's own shoulder slope: a cap that stood 5 cm above that slope, or ended square, read as a pad
 * or a puffed sleeve (the lead's second look, and the card's portrait).
 */
const ARM: readonly Ring[] = [
  { y: 0.9, rx: 0.024, rz: 0.03, x: 0.012, z: 0.04 },
  { y: 1.03, rx: 0.034, rz: 0.042, x: 0.008, z: 0.016 },
  { y: 1.15, rx: 0.033, rz: 0.038, x: 0.004, z: -0.008 },
  { y: 1.29, rx: 0.045, rz: 0.05, z: -0.004 },
  { y: 1.335, rx: 0.048, rz: 0.054 },
  { y: 1.37, rx: 0.038, rz: 0.046, x: -0.014 },
  { y: 1.392, rx: 0.018, rz: 0.028, x: -0.03 },
]
/**
 * The upper arm's middle from the body's, metres: its inside 0.145 out, inside the chest's 0.178, and
 * the shoulders 0.49 across their caps (a man's are about 0.46; they were 0.55, and read as pads).
 */
const ARM_X = 0.19

// The local level keeps the collar and the shoulder's cap: without them the torso slopes away from a
// flat-topped arm and a notch shows between (the lead's look, 2026-12-14).
const LOCAL_TORSO = [1, 3, 5, 6, 7] as const
const LOCAL_ARM = [0, 2, 4, 6] as const

/**
 * The reference body's rings (`Ring`, metres), for a game's clothing to fit over: a tunic is the
 * torso's rings a little larger, a sleeve the arm's. Arms are drawn at `ARM_X` either side, legs at
 * `JOINT.hipX`. `local` names the rings the local level keeps, so a coarse garment can follow the
 * same outline rather than stand off it.
 */
export const BODY = { torso: TORSO, leg: LEG, arm: ARM, armX: ARM_X, local: { torso: LOCAL_TORSO, arm: LOCAL_ARM } } as const

/**
 * Where each hand holds, metres (the right hand at -x): the middle of the fist, below the wrist at
 * 0.9, what a game's tools are placed by. A hand is about 0.18 long, fingertips at mid-thigh.
 */
export const HAND = { x: ARM_X + 0.012, y: 0.82, z: 0.045 } as const

/** Which rings each level keeps: the indices into the full set, or all of them with rings between. */
type Keep = Readonly<Record<Detail, readonly number[] | 'refine'>>
const TORSO_KEEP: Keep = { far: [1, 3, 7], local: LOCAL_TORSO, street: [0, 1, 2, 3, 4, 5, 6, 7], portrait: 'refine' }
// The local level keeps the knee's ring, so a leg bends there in the walk rather than along its length.
const LEG_KEEP: Keep = { far: [0, 5], local: [0, 2, 5], street: [0, 1, 2, 3, 4, 5], portrait: 'refine' }
const ARM_KEEP: Keep = { far: [], local: LOCAL_ARM, street: [0, 1, 2, 3, 4, 5, 6], portrait: 'refine' }
function rings(all: readonly Ring[], detail: Detail, keep: Keep): Ring[] {
  const k = keep[detail]
  return k === 'refine' ? refine(all, 1) : k.map((i) => all[i]!)
}

/** A person's body by level: torso, neck, legs and feet, arms and hands, the head and its features. */
function biped(plan: FigurePlan, detail: Detail, look: Face): FigurePiece[] {
  const sides = SIDES[detail]
  const limb = LIMB_SIDES[detail]
  const fine = detail === 'street' || detail === 'portrait'
  const pieces: FigurePiece[] = [
    { geometry: loft(rings(TORSO, detail, TORSO_KEEP).filter((r) => r.y > 0.8), sides, { top: true }), bone: BONE.torso, colour: 'shirt', print: true },
    // The portrait's head is a face of its own (`face.ts`); the other levels share one per plan.
    ...(detail === 'portrait' ? portraitHead(plan, look) : [{ geometry: head(detail), bone: BONE.head, colour: 'skin', flat: fine } as const, ...face(plan, detail)]),
    ...headFeatures(plan, detail),
  ]
  // The seat of the breeches, between the legs; a figure a few pixels tall goes without.
  if (detail !== 'far') pieces.push({ geometry: loft([TORSO[0]!, TORSO[1]!], sides, { bottom: true }), bone: BONE.torso, colour: 'legs' })
  if (fine) pieces.push({ geometry: loft([{ y: 1.4, rx: 0.048, rz: 0.052 }, { y: 1.53, rx: 0.045, rz: 0.05 }], sides), bone: BONE.torso, colour: 'skin' })
  for (const s of [-1, 1] as const) {
    const leg = s < 0 ? BONE.legR : BONE.legL
    const arm = s < 0 ? BONE.armR : BONE.armL
    const x = s * JOINT.hipX
    pieces.push({ geometry: loft(rings(LEG, detail, LEG_KEEP).map((r) => ({ ...r, x })), limb, { bottom: detail === 'local' }), bone: leg, colour: 'legs' })
    if (fine) {
      // A shoe: a wedge from heel to toe, lower at the toe.
      const n = detail === 'portrait' ? 6 : 4
      const shoe = loft([{ y: 0, rx: 0.045, rz: 0.11, z: 0.035 }, { y: 0.06, rx: 0.042, rz: 0.1, z: 0.025 }, { y: 0.11, rx: 0.036, rz: 0.045 }], n, { bottom: true, top: true })
      pieces.push({ geometry: shoe.translate(x, 0, 0), bone: leg, colour: 'shoes' })
    }
    if (detail !== 'far') {
      const armRings = rings(ARM, detail, ARM_KEEP).map((r) => ({ ...r, x: s * (ARM_X + (r.x ?? 0)) }))
      pieces.push({ geometry: loft(armRings, limb, { top: true }), bone: arm, colour: 'shirt' })
      pieces.push(...hand(detail, s, arm))
    }
  }
  const round = { far: 3, local: 4, street: 6, portrait: 6 }[detail]
  if (plan.tail) pieces.push({ geometry: new ConeGeometry(0.06, 0.6, round, 1, true).rotateX(-Math.PI / 2 - 0.45).translate(0, 0.72, -0.36), bone: BONE.tail, colour: 'skin' })
  if (plan.wings === 'feathered') {
    for (const s of [-1, 1]) {
      const g = new ConeGeometry(0.15, 0.9, Math.min(5, round), 1).rotateZ(Math.PI).scale(0.32, 1, 1).rotateY(s * 0.3)
      pieces.push({ geometry: g.translate(s * 0.13, 1.0, -0.17), bone: s < 0 ? BONE.wingR : BONE.wingL, colour: 'hair', flat: fine })
    }
  }
  if (plan.wings === 'fae') {
    // A flattened sphere: a leaf of a wing, rounder the nearer it is.
    const [w, h] = WING_SEGMENTS[detail]
    for (const s of [-1, 1]) {
      const g = new SphereGeometry(1, w, h).scale(0.012, 0.32, 0.2).rotateY(s * 0.55).translate(s * 0.13, 1.2, -0.2)
      pieces.push({ geometry: g, bone: s < 0 ? BONE.wingR : BONE.wingL, colour: 'accent' })
    }
  }
  return pieces
}

/**
 * A hand at the wrist's end, turned in toward the thigh: a palm, the fingers as a block curling a
 * little forward, and a thumb; a mitten at the local level.
 */
function hand(detail: Detail, s: -1 | 1, bone: Bone): FigurePiece[] {
  const x = s * HAND.x
  const z = HAND.z
  if (detail === 'local') return [{ geometry: blob(4, 2, [0.02, 0.08, 0.036], [x, HAND.y, z - 0.004]), bone, colour: 'skin' }]
  const fine = detail === 'portrait'
  // Palm and fingers hang flat to the thigh: thin across (x), long (y), broad front to back (z).
  const palm: FigurePiece = { geometry: blob(fine ? 7 : 5, fine ? 5 : 4, [0.017, 0.048, 0.042], [x, HAND.y + 0.035, z - 0.006]), bone, colour: 'skin', flat: true }
  const fingers: FigurePiece = { geometry: blob(fine ? 6 : 4, fine ? 4 : 3, [0.014, 0.046, 0.036], [x - s * 0.002, HAND.y - 0.035, z + 0.004]), bone, colour: 'skin', flat: true }
  const thumb: FigurePiece = { geometry: new ConeGeometry(0.011, 0.055, fine ? 5 : 4, 1).rotateX(Math.PI - 0.5).rotateZ(s * 0.25).translate(x - s * 0.01, HAND.y + 0.02, z + 0.04), bone, colour: 'skin', flat: true }
  return [palm, fingers, thumb]
}

/**
 * A dragon about a metre tall at the head: a long low body slung between heavy legs, neck and wedge
 * head forward, horns, half-folded wings, a long tail. Bones as the creature frame reads them (hind
 * legs on `legR`/`legL`, forelegs on `armR`/`armL`, neck and head on `head`); every joint its own.
 */
function dragon(detail: Detail): FigurePiece[] {
  const fine = detail === 'street' || detail === 'portrait'
  const [w, h] = DRAGON_SEGMENTS[detail]
  const side = { far: 3, local: 5, street: 7, portrait: 10 }[detail]
  const neck: [number, number] = [0.62, 0.42]
  const pieces: FigurePiece[] = [
    { geometry: blob(w, h, [0.27, 0.21, 0.55], [0, 0.5, 0]), bone: BONE.torso, colour: 'skin', flat: fine, pivot: [0.5, 0] },
    { geometry: loft([{ y: 0, rx: 0.13, rz: 0.13 }, { y: 0.5, rx: 0.075, rz: 0.08 }], side).rotateX(1.05).translate(0, 0.56, 0.42), bone: BONE.head, colour: 'skin', pivot: neck },
    { geometry: blob(Math.max(5, w - 2), Math.max(4, h - 2), [0.1, 0.08, 0.2], [0, 0.8, 0.92]), bone: BONE.head, colour: 'skin', flat: fine, pivot: neck },
    { geometry: new ConeGeometry(0.14, 1.2, side, 1, true).rotateX(-Math.PI / 2 - 0.2).translate(0, 0.4, -1.08), bone: BONE.tail, colour: 'skin', pivot: [0.48, -0.5] },
  ]
  for (const s of [-1, 1] as const) {
    pieces.push(
      { geometry: new ConeGeometry(0.03, 0.24, fine ? 5 : side, 1, detail === 'far').rotateX(-2.0).translate(s * 0.06, 0.88, 0.78), bone: BONE.head, colour: 'horn', pivot: neck },
      { geometry: new ConeGeometry(0.42, 0.66, 3, 1).scale(0.06, 1, 1).rotateX(-0.5).rotateZ(-s * 0.95).translate(s * 0.4, 0.82, -0.12), bone: s < 0 ? BONE.wingR : BONE.wingL, colour: 'shirt', pivot: [0.66, -0.05] },
      { geometry: loft([{ y: 0, rx: 0.07, rz: 0.08 }, { y: 0.38, rx: 0.09, rz: 0.1 }], side, { bottom: true }).translate(s * 0.17, 0, 0.3), bone: s < 0 ? BONE.armR : BONE.armL, colour: 'skin', pivot: [0.38, 0.3], bend: 0.19 },
      { geometry: loft([{ y: 0, rx: 0.075, rz: 0.09 }, { y: 0.4, rx: 0.11, rz: 0.12 }], side, { bottom: true }).translate(s * 0.17, 0, -0.3), bone: s < 0 ? BONE.legR : BONE.legL, colour: 'skin', pivot: [0.4, -0.3], bend: 0.2 },
    )
    if (fine) pieces.push({ geometry: blob(5, 3, [0.018, 0.012, 0.014], [s * 0.07, 0.84, 1.0]), bone: BONE.head, colour: 'eye', pivot: neck })
  }
  return pieces
}

/**
 * The pieces of a figure's own body at a level: a person's, or a creature's. `look` is the person's
 * own face (`faceFrom`), which only the portrait level draws.
 */
export function figurePieces(plan: FigurePlan, detail: Detail, look: Face = PLAIN_FACE): FigurePiece[] {
  return plan.frame === 'dragon' ? dragon(detail) : biped(plan, detail, look)
}

/** Each bone's joint in the reference body (height, depth): what it turns about unless a piece says. */
const PIVOT: Readonly<Record<Bone, readonly [number, number]>> = {
  [BONE.torso]: [JOINT.hip, 0],
  [BONE.legR]: [JOINT.hip, 0],
  [BONE.legL]: [JOINT.hip, 0],
  [BONE.armR]: [JOINT.shoulder, 0],
  [BONE.armL]: [JOINT.shoulder, 0],
  [BONE.head]: [JOINT.neck, 0],
  [BONE.tail]: [0.76, -0.12],
  [BONE.wingR]: [1.32, -0.14],
  [BONE.wingL]: [1.32, -0.14],
  // Never turned about: a cape's and a hem's `aPivot` hold their figure's frame instead (`bake`).
  [BONE.cape]: [JOINT.shoulder, 0],
  [BONE.hem]: [JOINT.hip, 0],
}

/** A person's knee on the legs and elbow on the arms (`FigurePiece.bend`); the other bones bend nowhere. */
const BEND: Readonly<Partial<Record<Bone, number>>> = {
  [BONE.legR]: JOINT.knee,
  [BONE.legL]: JOINT.knee,
  [BONE.armR]: JOINT.elbow,
  [BONE.armL]: JOINT.elbow,
}

/** Pieces merged into flat arrays, ready to bake: built once per kind and level, baked per person. */
export interface Template {
  readonly position: Float32Array
  readonly normal: Float32Array
  readonly bone: Uint8Array
  readonly pivot: Float32Array
  /**
   * The height its limb bends at, how much of the bend a vertex takes (0 none, 1 all), and the joint's
   * depth, three a vertex; on the `cape` and `hem` bones, the vertex's place on the cloth (its
   * geometry's `uv`) in the first two.
   */
  readonly bend: Float32Array
  /** A role's index in `ROLES`, or -1 for the vertex's own colour in `own`. */
  readonly role: Int8Array
  readonly own: Float32Array
  readonly shown: Uint8Array
  /** A carried item's copy, 1 + its index x 4 + its copy (`FigurePiece.item`), or 0. */
  readonly item: Uint8Array
  readonly print: Uint8Array
  readonly index: Uint32Array
}

/** Merges pieces into a template. Faceted pieces are split, so each face keeps its own normal. */
export function template(pieces: readonly FigurePiece[]): Template {
  const parts = pieces.map((piece) => {
    let g = piece.geometry
    if (piece.flat) {
      g = g.index ? g.toNonIndexed() : g.clone()
      g.deleteAttribute('normal')
      g.computeVertexNormals()
    } else if (!g.attributes.normal) {
      g = g.clone()
      g.computeVertexNormals()
    }
    return { piece, g }
  })
  const vertices = parts.reduce((sum, { g }) => sum + g.attributes.position!.count, 0)
  const indices = parts.reduce((sum, { g }) => sum + (g.index ? g.index.count : g.attributes.position!.count), 0)
  const t: Template = {
    position: new Float32Array(vertices * 3),
    normal: new Float32Array(vertices * 3),
    bone: new Uint8Array(vertices),
    pivot: new Float32Array(vertices * 2),
    bend: new Float32Array(vertices * 3),
    role: new Int8Array(vertices),
    own: new Float32Array(vertices * 3),
    shown: new Uint8Array(vertices),
    item: new Uint8Array(vertices),
    print: new Uint8Array(vertices),
    index: new Uint32Array(indices),
  }
  let v = 0
  let k = 0
  for (const { piece, g } of parts) {
    const pos = g.attributes.position!
    const nor = g.attributes.normal!
    const [py, pz] = piece.pivot ?? PIVOT[piece.bone]
    const given = piece.bend ?? BEND[piece.bone]
    // A joint at its pivot's depth unless it gives its own.
    const [joint, depth] = given === undefined ? [undefined, pz] : typeof given === 'number' ? [given, pz] : given
    const role = typeof piece.colour === 'string' ? ROLES.indexOf(piece.colour) : -1
    const cloth = piece.bone === BONE.cape || piece.bone === BONE.hem
    const uv = cloth ? g.attributes.uv : undefined
    if (cloth && !uv) throw new Error('a cape or hem piece needs its place on the cloth as uv (cape.ts, hem.ts)')
    // A hem's stiffness (`HEM_STIFFNESS`'s index) rides in the crest's slot: a hem never takes a crest.
    const stiff = piece.bone === BONE.hem ? g.attributes.stiff : undefined
    if (piece.bone === BONE.hem && !stiff) throw new Error('a hem piece needs its stiffness (hem.ts)')
    for (let i = 0; i < pos.count; i++) {
      t.position.set([pos.getX(i), pos.getY(i), pos.getZ(i)], (v + i) * 3)
      t.normal.set([nor.getX(i), nor.getY(i), nor.getZ(i)], (v + i) * 3)
      t.bone[v + i] = piece.bone
      t.pivot[(v + i) * 2] = py
      t.pivot[(v + i) * 2 + 1] = pz
      if (uv) {
        t.bend[(v + i) * 3] = uv.getX(i)
        t.bend[(v + i) * 3 + 1] = uv.getY(i)
      } else if (joint !== undefined) {
        t.bend[(v + i) * 3] = joint
        // A pole's stance rides on its share (the cast's shader reads it back): levelled 4, rest 2 more.
        const share = piece.held || piece.stance === 'levelled' ? 1 : smooth(joint + BEND_BAND, joint - BEND_BAND, pos.getY(i))
        t.bend[(v + i) * 3 + 1] = piece.stance === 'levelled' ? 4 : piece.stance === 'rest' ? share + 2 : share
        t.bend[(v + i) * 3 + 2] = depth
      }
      t.role[v + i] = role
      if (typeof piece.colour !== 'string') t.own.set(piece.colour, (v + i) * 3)
      t.shown[v + i] = piece.shown ?? 0
      t.item[v + i] = piece.item ? 1 + piece.item.index * 4 + (piece.item.copy === 'stowed' ? 0 : piece.item.copy === 'right' ? 1 : 2) : 0
      t.print[v + i] = stiff ? stiff.getX(i) : piece.print ? 1 : 0
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) t.index[k + i] = v + g.index.getX(i)
    else for (let i = 0; i < pos.count; i++) t.index[k + i] = v + i
    k += g.index ? g.index.count : pos.count
    v += pos.count
    if (g !== piece.geometry) g.dispose()
  }
  return t
}

export const trianglesOf = (t: Template): number => t.index.length / 3
export const verticesOf = (t: Template): number => t.position.length / 3

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/**
 * A point of the reference body moved by a build: legs lengthen from the ground, the torso from the
 * hips, arms hang from shoulders set wider or narrower, the head scales about the neck and rides on
 * top, girth widens everything about its own axis, and a paunch pushes the front out at the waist.
 */
export function deform(b: Build, bone: number, x: number, y: number, z: number, out: number[]): void {
  const hipY = JOINT.hip * b.legs
  const up = (y0: number) => (y0 < JOINT.hip ? y0 * b.legs : hipY + (y0 - JOINT.hip) * b.torso)
  switch (bone) {
    case BONE.legR:
    case BONE.legL: {
      const axis = (bone === BONE.legR ? -1 : 1) * JOINT.hipX
      out[0] = axis * b.hips * b.girth + (x - axis) * b.girth
      out[1] = y * b.legs
      out[2] = z * b.girth
      return
    }
    case BONE.armR:
    case BONE.armL: {
      const axis = (bone === BONE.armR ? -1 : 1) * JOINT.shoulderX
      out[0] = axis * b.shoulders * b.girth + (x - axis) * b.girth
      out[1] = up(JOINT.shoulder) + (y - JOINT.shoulder) * b.arms
      out[2] = z * b.girth
      return
    }
    case BONE.head:
      out[0] = x * b.head
      out[1] = up(JOINT.neck) + (y - JOINT.neck) * b.head
      out[2] = z * b.head
      return
    default: {
      // The torso, and what hangs from it (a tail, wings, a pack): wider from the hips to the shoulders
      // as the build says, the paunch a bump at the waist pushing the front out.
      const t = clamp01((y - JOINT.hip) / (JOINT.shoulder - JOINT.hip))
      const wide = (b.hips + (b.shoulders - b.hips) * t) * b.girth
      const paunch = b.belly * Math.exp(-(((y - 1.0) / 0.17) ** 2))
      out[0] = x * wide * (1 + 0.25 * paunch)
      out[1] = up(y)
      out[2] = z * b.girth + paunch * 0.13 * b.girth * clamp01(z / 0.1)
    }
  }
}

const PT = [0, 0, 0]

/**
 * A person: templates (their body, their clothes and gear) baked with their build and colours into
 * one geometry with `position`, `normal`, `color`, `aBone`, `aPivot` (the joint, x for an arm's
 * shoulder, then height and depth), `aBend` (the height its knee or elbow is at, built, how much
 * of that joint's bend the vertex takes, and the joint's depth), `aShow` (which `show` bit a vertex needs; 0 always) and
 * `aPrint` (a crest's square on the chest, or -9 where none prints).
 * A creature's frame keeps its own proportions: `build` is ignored for it.
 *
 * A cape's vertices (`BONE.cape`) carry other things in the same attributes, as nothing turns or
 * bends them: `aBend` their place on the cape (u across, v down), and their figure's frame, built,
 * for the cast's vertex hook to keep the cape off the limbs (`capeFrameOf`): `aPivot` the left
 * shoulder's joint (x, height) and the left leg's line (x), `aPrint` the arms' length and the girth
 * as multiples of the reference body's. A person's capes are biped only. A hem's (`BONE.hem`, `hem.ts`)
 * likewise: `aBend` its place on the hem (u round, v down), `aPivot` its sag (`hemSag`), the height
 * it hangs from, built, and the left leg's line, `aPrint` its stiffness and the girth.
 */
export function bake(templates: readonly Template[], build: Build, colours: Colours, creature = false): BufferGeometry {
  const vertices = templates.reduce((sum, t) => sum + t.bone.length, 0)
  const indices = templates.reduce((sum, t) => sum + t.index.length, 0)
  const position = new Float32Array(vertices * 3)
  const normal = new Float32Array(vertices * 3)
  const color = new Float32Array(vertices * 3)
  const bone = new Float32Array(vertices)
  const pivot = new Float32Array(vertices * 3)
  const bend = new Float32Array(vertices * 3)
  const show = new Float32Array(vertices)
  const print = new Float32Array(vertices * 2)
  const index = new Uint32Array(indices)
  const roles = ROLES.map((r) => colours[r])
  const cape = capeFrameOf(build)
  let v = 0
  let k = 0
  for (const t of templates) {
    const n = t.bone.length
    for (let i = 0; i < n; i++) {
      const o = v + i
      const x = t.position[i * 3]!
      const y = t.position[i * 3 + 1]!
      const z = t.position[i * 3 + 2]!
      const b = t.bone[i]!
      if (creature) PT.splice(0, 3, x, y, z)
      else deform(build, b, x, y, z, PT)
      position.set(PT, o * 3)
      normal.set(t.normal.subarray(i * 3, i * 3 + 3), o * 3)
      const r = t.role[i]!
      color.set(r >= 0 ? roles[r]! : t.own.subarray(i * 3, i * 3 + 3), o * 3)
      bone[o] = b
      show[o] = t.item[i] ? ITEM_SHOW + t.item[i]! - 1 : t.shown[i]!
      if (b === BONE.cape) {
        bend.set(t.bend.subarray(i * 3, i * 3 + 2), o * 3)
        pivot.set([cape.shoulderX, cape.shoulderY, cape.legX], o * 3)
        print.set([cape.arms, cape.girth], o * 2)
        continue
      }
      if (b === BONE.hem) {
        bend.set(t.bend.subarray(i * 3, i * 3 + 2), o * 3)
        deform(build, BONE.torso, 0, t.pivot[i * 2]!, 0, PT)
        pivot.set([t.pivot[i * 2 + 1]!, PT[1]!, cape.legX], o * 3)
        print.set([t.print[i]!, cape.girth], o * 2)
        continue
      }
      if (creature) pivot.set([0, t.pivot[i * 2]!, t.pivot[i * 2 + 1]!], o * 3)
      else {
        // An arm turns about its own shoulder, so an arm brought in toward the middle (hands together
        // to pray, a book held in both) swings from there and not about the spine.
        const side = b === BONE.armR ? -JOINT.shoulderX : b === BONE.armL ? JOINT.shoulderX : 0
        deform(build, b, side, t.pivot[i * 2]!, t.pivot[i * 2 + 1]!, PT)
        pivot.set(PT, o * 3)
      }
      const share = t.bend[i * 3 + 1]!
      if (share > 0) {
        // The knee or elbow moves with the build as the limb does: a dwarf's knee is low. A person's
        // joints sit at their pivot's depth; a creature's may sit away from it (a head at its neck's end).
        if (creature) bend.set([t.bend[i * 3]!, share, t.bend[i * 3 + 2]!], o * 3)
        else {
          deform(build, b, 0, t.bend[i * 3]!, 0, PT)
          bend.set([PT[1]!, share, pivot[o * 3 + 2]!], o * 3)
        }
      }
      // The crest's square: 0.24 wide on the chest, its foot at the ribs; elsewhere far outside it.
      const front = t.print[i]! && z > 0
      print[o * 2] = front ? (x + 0.12) / 0.24 : -9
      print[o * 2 + 1] = front ? (y - 1.1) / 0.24 : -9
    }
    for (let i = 0; i < t.index.length; i++) index[k + i] = v + t.index[i]!
    v += n
    k += t.index.length
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(position, 3))
  g.setAttribute('normal', new BufferAttribute(normal, 3))
  g.setAttribute('color', new BufferAttribute(color, 3))
  g.setAttribute('aBone', new BufferAttribute(bone, 1))
  g.setAttribute('aPivot', new BufferAttribute(pivot, 3))
  g.setAttribute('aBend', new BufferAttribute(bend, 3))
  g.setAttribute('aShow', new BufferAttribute(show, 1))
  g.setAttribute('aPrint', new BufferAttribute(print, 2))
  g.setIndex(new BufferAttribute(index, 1))
  return g
}

/** What a cape's vertices carry of their figure's frame (`bake`): enough to rebuild its limbs in the shader. */
export interface CapeFrame {
  /** The left shoulder's joint, built: out from the middle, and its height (the right's is the mirror). */
  readonly shoulderX: number
  readonly shoulderY: number
  /** The left leg's line, built: out from the middle. */
  readonly legX: number
  /** The arms' length and the breadth of the limbs, as multiples of the reference body's (`Build`). */
  readonly arms: number
  readonly girth: number
}

export function capeFrameOf(b: Build): CapeFrame {
  deform(b, BONE.armL, JOINT.shoulderX, JOINT.shoulder, 0, PT)
  const shoulderX = PT[0]!
  const shoulderY = PT[1]!
  deform(b, BONE.legL, JOINT.hipX, JOINT.hip, 0, PT)
  return { shoulderX, shoulderY, legX: PT[0]!, arms: b.arms, girth: b.girth }
}

/** The height of a build's hips and the top of its head, metres: for gear placed on it, and the gait's sink. */
export function heightsOf(b: Build): { readonly hip: number; readonly top: number } {
  deform(b, BONE.head, 0, JOINT.head + 0.122, 0, PT)
  return { hip: JOINT.hip * b.legs, top: PT[1]! }
}
