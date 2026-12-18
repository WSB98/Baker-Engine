import type { Point3 } from './stage'

/**
 * A cutaway for a camera close among buildings: what stands between the lens and what it looks at
 * (the focus) is cut down the way a section drawing cuts a house, so the focus shows and the walls
 * round it still stand. Pure: the same test in JavaScript (`cutawayHeight`, for clicks and tests)
 * and in GLSL (`cutawayGlsl`, for the frame), so what a click finds is what the screen shows.
 *
 * The cut is a height over the ground plan, not a hole: inside a wedge from the lens to the focus,
 * opening toward the lens as the view does, everything built over the cut's height is discarded.
 * The height is the lower of two: the line from the lens to a figure's head at the focus, less a
 * margin (so nothing between hides that figure), and what a building keeps, a storey near the focus
 * and only a kerb's height from the lens out to `kerb` of the way (what stands there covers the
 * bottom of the frame, in front of the ground the focus stands on). Toward the wedge's
 * sides the height rises smoothly out of sight, and as the cut's strength falls it rises the same
 * way: walls are sliced from the roofs down, never speckled or faded, so nothing is sorted and
 * nothing flickers. Behind the focus and behind the lens nothing is cut.
 *
 * What the cut is drawn on is the caller's: built things only. The ground, people and anything held
 * must use a material without it, so they are never hidden.
 */

/** The cut's shape, in the game's own units. */
export interface CutawayShape {
  /** Half the cut's width at the focus. */
  readonly width: number
  /** How much wider the cut is for each unit back toward the lens: it opens as the view does. */
  readonly spread: number
  /** A figure's height at the focus: the line from the lens to its head is kept clear. */
  readonly head: number
  /** How far under that line the cut goes, so the head has room round it. */
  readonly margin: number
  /** The most a building keeps in the cut near the focus, over the focus's ground: about a storey. */
  readonly storey: number
  /** All a building keeps in the cut close to the lens: a kerb, a step, the paving. */
  readonly floor: number
  /**
   * How far from the lens, as a share of the way to the focus, only `floor` is kept; the cut eases to
   * `storey` over the next fifth. What stands there covers the bottom of the frame, in front of the
   * ground the focus stands on.
   */
  readonly kerb: number
}

/** The share of the way over which the cut eases from `floor` up to `storey`, after `kerb`. */
const EASE = 0.2
/** Where across the wedge (a share of its half width) its height starts to rise out of sight. */
const RIM = 0.6
/** How high the cut's height rises per unit of easing: storeys. Any larger than a building, and it is out of sight. */
const RISE = 4

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * How high a built point at (x, z) may stand before the cut takes it: Infinity outside the wedge or
 * with `strength` 0. `strength`, 0 to 1, how far the cut is open: the game eases it in and out.
 */
export function cutawayHeight(shape: CutawayShape, eye: Point3, focus: Point3, strength: number, x: number, z: number): number {
  const dx = focus.x - eye.x
  const dz = focus.z - eye.z
  const long2 = dx * dx + dz * dz
  if (strength <= 0 || long2 < 1e-12) return Infinity
  const px = x - eye.x
  const pz = z - eye.z
  const along = (px * dx + pz * dz) / long2
  if (along <= 0 || along >= 1) return Infinity
  const long = Math.sqrt(long2)
  const side = Math.abs(px * dz - pz * dx) / long
  const half = shape.width + shape.spread * long * (1 - along)
  if (side >= half) return Infinity
  const sight = eye.y + (focus.y + shape.head - eye.y) * along - shape.margin
  const keep = focus.y + shape.floor + (shape.storey - shape.floor) * smooth(shape.kerb, shape.kerb + EASE, along)
  const open = (1 - smooth(RIM, 1, side / half)) * Math.min(1, strength)
  return Math.min(keep, sight) + RISE * shape.storey * (1 / Math.max(open, 1e-6) - 1)
}

/** Whether the cut takes a built point: `cutawayHeight` at its place on the ground, under its height. */
export const isCutAway = (shape: CutawayShape, eye: Point3, focus: Point3, strength: number, point: Point3): boolean =>
  point.y > cutawayHeight(shape, eye, focus, strength, point.x, point.z)

const num = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n))

/**
 * The fragment GLSL for a shape: `head` at file scope declares `uniform vec4 uCut` (the focus in xyz,
 * the strength in w) and the test; `body`, first in main, discards what the cut takes. It reads
 * `vWorld` (the fragment's world position, a varying the material provides) and three's
 * `cameraPosition`. Its names differ from `cutawayHeight`'s where GLSL ES reserves them (long, half).
 */
export function cutawayGlsl(shape: CutawayShape): { readonly head: string; readonly body: string } {
  return {
    head: /* glsl */ `
      uniform vec4 uCut;
      float cutawayHeight(vec3 eye, vec3 focus, float strength, vec2 at) {
        vec2 d = focus.xz - eye.xz;
        float reach2 = dot(d, d);
        if (strength <= 0.0 || reach2 < 1e-12) return 1e9;
        vec2 p = at - eye.xz;
        float along = dot(p, d) / reach2;
        if (along <= 0.0 || along >= 1.0) return 1e9;
        float reach = sqrt(reach2);
        float side = abs(p.x * d.y - p.y * d.x) / reach;
        float wide = ${num(shape.width)} + ${num(shape.spread)} * reach * (1.0 - along);
        if (side >= wide) return 1e9;
        float sight = eye.y + (focus.y + ${num(shape.head)} - eye.y) * along - ${num(shape.margin)};
        float keep = focus.y + ${num(shape.floor)} + ${num(shape.storey - shape.floor)} * smoothstep(${num(shape.kerb)}, ${num(shape.kerb + EASE)}, along);
        float open = (1.0 - smoothstep(${num(RIM)}, 1.0, side / wide)) * min(1.0, strength);
        return min(keep, sight) + ${num(RISE * shape.storey)} * (1.0 / max(open, 1e-6) - 1.0);
      }`,
    body: /* glsl */ `
      if (uCut.w > 0.0 && vWorld.y > cutawayHeight(cameraPosition, uCut.xyz, uCut.w, vWorld.xz)) discard;`,
  }
}

/**
 * How far out along its boom, from the focus (0) to where the rig put it (1), the camera can stand
 * outside anything: the first point from the focus outward that `inside` says is in something, after
 * the line has left whatever the focus itself stands in, stops it there. A third-person camera's
 * spring arm: the caller snaps in at once and eases back out. `steps` samples along the boom.
 */
export function clearBoom(focus: Point3, eye: Point3, inside: (x: number, y: number, z: number) => boolean, steps = 16): number {
  let left = false
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const hit = inside(focus.x + (eye.x - focus.x) * t, focus.y + (eye.y - focus.y) * t, focus.z + (eye.z - focus.z) * t)
    if (!hit) left = true
    else if (left) return (i - 1) / steps
  }
  return 1
}
