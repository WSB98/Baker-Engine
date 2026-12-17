import { dcos, dsin } from '../math'

/**
 * Contact between bodies on the ground plane, with mass: one impulse at the point where they touch,
 * so a hit off the centre line turns the body as well as shoving it, and friction along the touch
 * (at most `friction` times the push) drags it. A body of zero inverse mass is a wall or a post.
 *
 * Shapes are capsules, a segment along the body's heading with a radius round it (a cart and its
 * horse, a person seen from above, a boat), and discs (a capsule of no length). It is a solver of
 * one contact at a time, not rigid-body physics: no stacking, no resting contact, which arcade
 * bodies on the ground don't need.
 *
 * Directions as `nav` has them: heading 0 faces +z, turning toward +x; `spin` is the heading's rate,
 * radians a second, so a point ahead of the middle moves toward +x when it is positive. Pure and
 * deterministic.
 */

export interface Planar {
  x: number
  z: number
  vx: number
  vz: number
  heading: number
  spin: number
  /** 1 / mass; 0 for a body that doesn't move (a wall). */
  invMass: number
  /** 1 / moment of inertia about the up axis; 0 for one that doesn't turn. */
  invInertia: number
}

/** A capsule: `half` each way along the heading from a middle `ahead` of the body's point, and `radius` round. */
export interface PlanarShape {
  readonly radius: number
  readonly half: number
  readonly ahead?: number
}

export interface PlanarContact {
  /** Unit normal, from the first body toward the second. */
  nx: number
  nz: number
  depth: number
  /** The touching point, between the two surfaces. */
  x: number
  z: number
}

export interface ContactMaterial {
  /** Share of the closing speed given back: 0 dead, 1 elastic. */
  readonly restitution: number
  /** Coulomb friction: the drag along the touch is at most this times the push. */
  readonly friction: number
}

/** What one impulse did: the push along the normal and the drag along the touch, as impulses (mass times speed). */
export interface ContactImpulse {
  normal: number
  tangent: number
  /** The closing speed at the point, before. */
  closing: number
}

export const emptyPlanarContact = (): PlanarContact => ({ nx: 0, nz: 0, depth: 0, x: 0, z: 0 })
export const emptyContactImpulse = (): ContactImpulse => ({ normal: 0, tangent: 0, closing: 0 })

/** A body's moment of inertia about its middle: a capsule as a box of its length and width. */
export function capsuleInertia(mass: number, shape: PlanarShape): number {
  const length = 2 * (shape.half + shape.radius)
  const width = 2 * shape.radius
  return (mass * (length * length + width * width)) / 12
}

/** The two capsules' segments, tail then nose, reused. */
const seg: [number, number, number, number][] = [
  [0, 0, 0, 0],
  [0, 0, 0, 0],
]

function segment(b: Planar, s: PlanarShape, which: 0 | 1): void {
  const fx = dsin(b.heading)
  const fz = dcos(b.heading)
  const ahead = s.ahead ?? 0
  const mx = b.x + fx * ahead
  const mz = b.z + fz * ahead
  const out = seg[which]!
  out[0] = mx - fx * s.half
  out[1] = mz - fz * s.half
  out[2] = mx + fx * s.half
  out[3] = mz + fz * s.half
}

/**
 * Whether two capsules overlap; fills `out` when they do. The closest points of the two segments
 * (clamped, so the round ends count), the normal between them, how deep they are in each other.
 */
export function contactOf(a: Planar, sa: PlanarShape, b: Planar, sb: PlanarShape, out: PlanarContact): boolean {
  segment(a, sa, 0)
  segment(b, sb, 1)
  const [p1x, p1z, q1x, q1z] = seg[0]!
  const [p2x, p2z, q2x, q2z] = seg[1]!
  const [s, t] = closestOnSegments(p1x, p1z, q1x, q1z, p2x, p2z, q2x, q2z)
  const cax = p1x + (q1x - p1x) * s
  const caz = p1z + (q1z - p1z) * s
  const cbx = p2x + (q2x - p2x) * t
  const cbz = p2z + (q2z - p2z) * t
  const dx = cbx - cax
  const dz = cbz - caz
  const reach = sa.radius + sb.radius
  const d2 = dx * dx + dz * dz
  if (d2 >= reach * reach) return false
  const d = Math.sqrt(d2)
  // On top of each other: part them across the first's heading.
  out.nx = d > 1e-9 ? dx / d : dcos(a.heading)
  out.nz = d > 1e-9 ? dz / d : -dsin(a.heading)
  out.depth = reach - d
  out.x = cax + out.nx * (sa.radius - out.depth / 2)
  out.z = caz + out.nz * (sa.radius - out.depth / 2)
  return true
}

/**
 * Parts two touching bodies (by their inverse masses) and applies one impulse at the contact point:
 * the push that stops them closing, plus `restitution` of it back, and friction along the touch.
 * Nothing happens to bodies already parting. Fills and returns `out`.
 */
export function resolve(a: Planar, b: Planar, c: PlanarContact, m: ContactMaterial, out: ContactImpulse = emptyContactImpulse()): ContactImpulse {
  out.normal = 0
  out.tangent = 0
  out.closing = 0
  const total = a.invMass + b.invMass
  if (total === 0) return out
  a.x -= c.nx * c.depth * (a.invMass / total)
  a.z -= c.nz * c.depth * (a.invMass / total)
  b.x += c.nx * c.depth * (b.invMass / total)
  b.z += c.nz * c.depth * (b.invMass / total)

  const rax = c.x - a.x
  const raz = c.z - a.z
  const rbx = c.x - b.x
  const rbz = c.z - b.z
  // Velocity of each body at the point: its own plus the spin's (spin x r, about the up axis).
  const rvx = b.vx + b.spin * rbz - (a.vx + a.spin * raz)
  const rvz = b.vz - b.spin * rbx - (a.vz - a.spin * rax)
  const along = rvx * c.nx + rvz * c.nz
  if (along >= 0) return out
  out.closing = -along
  const rna = cross(rax, raz, c.nx, c.nz)
  const rnb = cross(rbx, rbz, c.nx, c.nz)
  const kn = total + a.invInertia * rna * rna + b.invInertia * rnb * rnb
  const jn = (-(1 + m.restitution) * along) / kn
  apply(a, b, rax, raz, rbx, rbz, c.nx * jn, c.nz * jn)
  out.normal = jn

  // Friction: against the sliding along the touch, capped by the push.
  const tx = rvx - along * c.nx
  const tz = rvz - along * c.nz
  const slide = Math.hypot(tx, tz)
  if (slide > 1e-9 && m.friction > 0) {
    const ux = tx / slide
    const uz = tz / slide
    const rta = cross(rax, raz, ux, uz)
    const rtb = cross(rbx, rbz, ux, uz)
    const kt = total + a.invInertia * rta * rta + b.invInertia * rtb * rtb
    const jt = Math.min(slide / kt, m.friction * jn)
    apply(a, b, rax, raz, rbx, rbz, -ux * jt, -uz * jt)
    out.tangent = jt
  }
  return out
}

/** Impulse (jx, jz) on b at its r, and the opposite on a. */
function apply(a: Planar, b: Planar, rax: number, raz: number, rbx: number, rbz: number, jx: number, jz: number): void {
  a.vx -= jx * a.invMass
  a.vz -= jz * a.invMass
  a.spin -= a.invInertia * cross(rax, raz, jx, jz)
  b.vx += jx * b.invMass
  b.vz += jz * b.invMass
  b.spin += b.invInertia * cross(rbx, rbz, jx, jz)
}

/** The up component of r x j on the ground plane, as `spin` counts it. */
const cross = (rx: number, rz: number, jx: number, jz: number): number => rz * jx - rx * jz

/** The parameters (0 to 1) of the closest points of segments p1-q1 and p2-q2. */
function closestOnSegments(p1x: number, p1z: number, q1x: number, q1z: number, p2x: number, p2z: number, q2x: number, q2z: number): [number, number] {
  const d1x = q1x - p1x
  const d1z = q1z - p1z
  const d2x = q2x - p2x
  const d2z = q2z - p2z
  const rx = p1x - p2x
  const rz = p1z - p2z
  const a = d1x * d1x + d1z * d1z
  const e = d2x * d2x + d2z * d2z
  const f = d2x * rx + d2z * rz
  if (a <= 1e-12 && e <= 1e-12) return [0, 0]
  if (a <= 1e-12) return [0, clamp01(f / e)]
  const c = d1x * rx + d1z * rz
  if (e <= 1e-12) return [clamp01(-c / a), 0]
  const b = d1x * d2x + d1z * d2z
  const denom = a * e - b * b
  let s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0
  let t = (b * s + f) / e
  if (t < 0) {
    t = 0
    s = clamp01(-c / a)
  } else if (t > 1) {
    t = 1
    s = clamp01((b - c) / a)
  }
  return [s, t]
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
