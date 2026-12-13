/**
 * Brushes: convex solids as sets of planes, the Quake/Source way of describing level collision.
 *
 * A brush is the intersection of the half-spaces behind its planes (`n·p <= d`). Boxes, ramps,
 * wedges and any convex prism are brushes; a level is a list of them.
 * (Coordinates: y is up, as in Three.js.) A moving box is traced
 * against a brush by pushing each plane out by the box's extent along its normal (the Minkowski
 * sum of a box and a plane is a plane), which is exact and cheap. Where two non-axial faces meet,
 * that push leaves the box able to clip a corner; the axial "bevel" planes every brush carries
 * (its bounding box's faces, where it doesn't already have them) close that gap, as Quake's map
 * compiler does.
 *
 * Pure data and arithmetic only: no trig, no allocation after construction.
 */

import type { Vec3 } from './flight'

export interface Plane {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  /** Distance from the origin along the normal: points on the plane satisfy n·p = d. */
  readonly d: number
}

export interface Brush {
  /** Faces first (in the order built), then bevels. Only faces are drawn; all collide. */
  readonly planes: readonly Plane[]
  /** How many of `planes` are real faces (the rest are bevels). */
  readonly faces: number
  readonly min: Vec3
  readonly max: Vec3
  /** The game's surface id: what the brush is made of, for friction, sounds, rules (surf, kill, boost). */
  readonly surface: number
}

/** A brush from its face planes; its bounds and bevels are derived. Planes need not be normalized. */
export function brushFromPlanes(planes: readonly Plane[], surface = 0): Brush {
  const faces = planes.map(normalize)
  const vertices = brushVertices(faces)
  if (vertices.length < 4) throw new Error('brushFromPlanes: the planes do not enclose a solid')
  const min = { x: Infinity, y: Infinity, z: Infinity }
  const max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const v of vertices) {
    min.x = Math.min(min.x, v.x); min.y = Math.min(min.y, v.y); min.z = Math.min(min.z, v.z)
    max.x = Math.max(max.x, v.x); max.y = Math.max(max.y, v.y); max.z = Math.max(max.z, v.z)
  }
  // `+ 0` turns a -0 from a vertex solve into 0, so bounds compare and print cleanly.
  min.x += 0; min.y += 0; min.z += 0; max.x += 0; max.y += 0; max.z += 0
  const bevels: Plane[] = []
  const axial: readonly Plane[] = [
    { nx: 1, ny: 0, nz: 0, d: max.x }, { nx: -1, ny: 0, nz: 0, d: -min.x },
    { nx: 0, ny: 1, nz: 0, d: max.y }, { nx: 0, ny: -1, nz: 0, d: -min.y },
    { nx: 0, ny: 0, nz: 1, d: max.z }, { nx: 0, ny: 0, nz: -1, d: -min.z },
  ]
  for (const a of axial) {
    if (!faces.some((f) => f.nx * a.nx + f.ny * a.ny + f.nz * a.nz > 1 - 1e-9)) bevels.push(a)
  }
  return { planes: [...faces, ...bevels], faces: faces.length, min, max, surface }
}

/** An axis-aligned box. */
export function boxBrush(min: Vec3, max: Vec3, surface = 0): Brush {
  return brushFromPlanes(
    [
      { nx: 1, ny: 0, nz: 0, d: max.x }, { nx: -1, ny: 0, nz: 0, d: -min.x },
      { nx: 0, ny: 1, nz: 0, d: max.y }, { nx: 0, ny: -1, nz: 0, d: -min.y },
      { nx: 0, ny: 0, nz: 1, d: max.z }, { nx: 0, ny: 0, nz: -1, d: -min.z },
    ],
    surface,
  )
}

/**
 * A convex polygon in a vertical plane, extruded along a horizontal axis: ramps, wedges, chamfered
 * curbs, surf ramps. `profile` is [u, y] points of a convex polygon, where u is the other horizontal
 * axis (z when extruding along x, x when extruding along z), in either winding; the solid spans
 * `from`..`to` along the axis.
 */
export function prismBrush(axis: 'x' | 'z', profile: readonly (readonly [number, number])[], from: number, to: number, surface = 0): Brush {
  const n = profile.length
  if (n < 3) throw new Error('prismBrush: a profile needs at least three points')
  // Signed area (shoelace): positive is counter-clockwise in (u, y), the winding the normals below assume.
  let area = 0
  for (let i = 0; i < n; i++) {
    const [u0, y0] = profile[i]!
    const [u1, y1] = profile[(i + 1) % n]!
    area += u0 * y1 - u1 * y0
  }
  const ring = area >= 0 ? profile : [...profile].reverse()
  const planes: Plane[] = []
  for (let i = 0; i < n; i++) {
    const [u0, y0] = ring[i]!
    const [u1, y1] = ring[(i + 1) % n]!
    // The outward normal of a counter-clockwise edge (du, dy) is (dy, -du) in (u, y).
    const nu = y1 - y0
    const ny = -(u1 - u0)
    const d = nu * u0 + ny * y0
    planes.push(axis === 'x' ? { nx: 0, ny, nz: nu, d } : { nx: nu, ny, nz: 0, d })
  }
  const lo = Math.min(from, to)
  const hi = Math.max(from, to)
  if (axis === 'x') planes.push({ nx: 1, ny: 0, nz: 0, d: hi }, { nx: -1, ny: 0, nz: 0, d: -lo })
  else planes.push({ nx: 0, ny: 0, nz: 1, d: hi }, { nx: 0, ny: 0, nz: -1, d: -lo })
  return brushFromPlanes(planes, surface)
}

/** Whether a point is inside (or on) a brush, within `epsilon`. */
export function brushContains(brush: Brush, p: Vec3, epsilon = 1e-9): boolean {
  for (const pl of brush.planes) if (pl.nx * p.x + pl.ny * p.y + pl.nz * p.z - pl.d > epsilon) return false
  return true
}

/**
 * The corners of a brush, from its face planes: every three planes that meet at a point inside all
 * the others. O(n^4) in the plane count, which is fine for the handful of planes a brush has, and
 * done once at build time.
 */
export function brushVertices(planes: readonly Plane[]): Vec3[] {
  const out: Vec3[] = []
  const n = planes.length
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        const p = intersect3(planes[i]!, planes[j]!, planes[k]!)
        if (!p) continue
        let inside = true
        for (const pl of planes) {
          if (pl.nx * p.x + pl.ny * p.y + pl.nz * p.z - pl.d > 1e-7) {
            inside = false
            break
          }
        }
        if (inside && !out.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + Math.abs(q.z - p.z) < 1e-7)) out.push(p)
      }
    }
  }
  return out
}

/**
 * Each face of a brush as a convex polygon, wound counter-clockwise seen from outside: what a
 * renderer turns into triangles (fan from the first vertex). Sorted by a pseudo-angle, so no trig.
 */
export function brushFaces(brush: Brush): { readonly plane: Plane; readonly points: readonly Vec3[] }[] {
  const faces = brush.planes.slice(0, brush.faces)
  const corners = brushVertices(faces)
  return faces.map((plane) => {
    const on = corners.filter((p) => Math.abs(plane.nx * p.x + plane.ny * p.y + plane.nz * p.z - plane.d) < 1e-6)
    const c = on.reduce((a, p) => ({ x: a.x + p.x / on.length, y: a.y + p.y / on.length, z: a.z + p.z / on.length }), { x: 0, y: 0, z: 0 })
    // A basis in the face: u along the first corner, v = n x u.
    const first = on[0]!
    let ux = first.x - c.x, uy = first.y - c.y, uz = first.z - c.z
    const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1
    ux /= ul; uy /= ul; uz /= ul
    const vx = plane.ny * uz - plane.nz * uy
    const vy = plane.nz * ux - plane.nx * uz
    const vz = plane.nx * uy - plane.ny * ux
    const key = (p: Vec3): number => pseudoAngle((p.x - c.x) * ux + (p.y - c.y) * uy + (p.z - c.z) * uz, (p.x - c.x) * vx + (p.y - c.y) * vy + (p.z - c.z) * vz)
    return { plane, points: [...on].sort((a, b) => key(a) - key(b)) }
  })
}

/** Monotonic in the angle of (x, y), in [0, 4): orders points around a center without atan2. */
function pseudoAngle(x: number, y: number): number {
  const s = Math.abs(x) + Math.abs(y)
  if (s === 0) return 0
  const t = y / s
  return x >= 0 ? (y >= 0 ? t : 4 + t) : 2 - t
}

function normalize(p: Plane): Plane {
  const l = Math.sqrt(p.nx * p.nx + p.ny * p.ny + p.nz * p.nz)
  if (l === 0) throw new Error('brush plane with a zero normal')
  return { nx: p.nx / l, ny: p.ny / l, nz: p.nz / l, d: p.d / l }
}

function intersect3(a: Plane, b: Plane, c: Plane): Vec3 | null {
  // Cramer's rule on [a; b; c] p = [a.d; b.d; c.d].
  const bxc = { x: b.ny * c.nz - b.nz * c.ny, y: b.nz * c.nx - b.nx * c.nz, z: b.nx * c.ny - b.ny * c.nx }
  const det = a.nx * bxc.x + a.ny * bxc.y + a.nz * bxc.z
  if (Math.abs(det) < 1e-12) return null
  const cxa = { x: c.ny * a.nz - c.nz * a.ny, y: c.nz * a.nx - c.nx * a.nz, z: c.nx * a.ny - c.ny * a.nx }
  const axb = { x: a.ny * b.nz - a.nz * b.ny, y: a.nz * b.nx - a.nx * b.nz, z: a.nx * b.ny - a.ny * b.nx }
  return {
    x: (a.d * bxc.x + b.d * cxa.x + c.d * axb.x) / det,
    y: (a.d * bxc.y + b.d * cxa.y + c.d * axb.y) / det,
    z: (a.d * bxc.z + b.d * cxa.z + c.d * axb.z) / det,
  }
}
