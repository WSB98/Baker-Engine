import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { Rgb } from './figure'
import type { V3 } from './sdf'

/**
 * Triangles gathered straight into one geometry, for things built in code from a few parts: flat
 * faces turned outward from a point inside, smooth sheets over a grid, boxes and round rods.
 * Non-indexed, with five attributes: `position`, `normal`, `color` (linear RGB, or whatever a material
 * reads there), `aSurface` (a `render` `surfaceCode`, 0 for none) and `aWind` (two floats a material may
 * read as it likes: a sway and a flutter). A material that wants fewer leaves the rest unread. The
 * building kits (`world/kits.ts`) draw into one.
 *
 * From Ensonya RTS's `kit/solid.ts` (2026-12-17), where its ships, carts and race track were built.
 */

/** The few vector sums a builder needs, on plain triples. */
export const vec = {
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  cross: (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  dot: (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  unit: (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1
    return [a[0] / l, a[1] / l, a[2] / l]
  },
  neg: (a: V3): V3 => [-a[0], -a[1], -a[2]],
  lerp: (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k],
} as const
const { sub, cross, dot, unit, neg } = vec

/** A vertex: where, its normal, its colour, and its two wind floats (`aWind`: `sway` first, then `wind`). */
export interface SolidVertex {
  readonly p: V3
  readonly n: V3
  readonly c: Rgb
  readonly wind?: number
  readonly sway?: number
}

export class Solid {
  private readonly pos: number[] = []
  private readonly nor: number[] = []
  private readonly col: number[] = []
  private readonly surf: number[] = []
  private readonly wind: number[] = []

  /** A triangle as given: the winding must face its normals' way (front faces only are drawn). */
  tri(a: SolidVertex, b: SolidVertex, c: SolidVertex, surface: number): void {
    for (const v of [a, b, c]) {
      this.pos.push(...v.p)
      this.nor.push(...v.n)
      this.col.push(...v.c)
      this.surf.push(surface)
      this.wind.push(v.sway ?? 0, v.wind ?? 0)
    }
  }

  /** A flat triangle turned to face away from `inside`, one normal for all three corners; a sliver is left out. */
  face(a: V3, b: V3, c: V3, rgb: Rgb, surface: number, inside: V3): void {
    let n = cross(sub(b, a), sub(c, a))
    const area = Math.hypot(...n)
    if (area < 1e-10) return
    n = unit(n)
    const mid: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
    if (dot(n, sub(mid, inside)) >= 0) this.tri({ p: a, n, c: rgb }, { p: b, n, c: rgb }, { p: c, n, c: rgb }, surface)
    else this.tri({ p: a, n: neg(n), c: rgb }, { p: c, n: neg(n), c: rgb }, { p: b, n: neg(n), c: rgb }, surface)
  }

  quad(a: V3, b: V3, c: V3, d: V3, rgb: Rgb, surface: number, inside: V3): void {
    this.face(a, b, c, rgb, surface, inside)
    this.face(a, c, d, rgb, surface, inside)
  }

  /**
   * A smooth sheet over a grid (rows by columns), each vertex normal from its neighbours, turned by
   * `sign` (1 keeps columns-cross-rows' way: across the grid's columns, then along its rows). Each
   * cell takes its own colour.
   */
  sheet(grid: readonly (readonly V3[])[], colour: (row: number, col: number) => Rgb, surface: number, sign: 1 | -1): void {
    const rows = grid.length
    const cols = grid[0]!.length
    const at = (i: number, j: number): V3 => grid[Math.min(rows - 1, Math.max(0, i))]![Math.min(cols - 1, Math.max(0, j))]!
    const normal = (i: number, j: number): V3 => {
      const n = cross(sub(at(i, j + 1), at(i, j - 1)), sub(at(i + 1, j), at(i - 1, j)))
      return unit(sign > 0 ? n : neg(n))
    }
    // (a, b, c) and (a, c, d) face along columns-cross-rows, the normals' way when `sign` is 1.
    const sliver = (p: SolidVertex, q: SolidVertex, r: SolidVertex) => Math.hypot(...cross(sub(q.p, p.p), sub(r.p, p.p))) < 1e-10
    for (let i = 0; i + 1 < rows; i++) {
      for (let j = 0; j + 1 < cols; j++) {
        const c = colour(i, j)
        const v = (r: number, k: number): SolidVertex => ({ p: at(r, k), n: normal(r, k), c })
        const [a, b, cc, d] = [v(i, j), v(i, j + 1), v(i + 1, j + 1), v(i + 1, j)]
        // A sliver (where a grid closes to a line, as a hull's sections do at the stem) is left out.
        if (!sliver(a, b, cc)) {
          if (sign > 0) this.tri(a, b, cc, surface)
          else this.tri(a, cc, b, surface)
        }
        if (!sliver(a, cc, d)) {
          if (sign > 0) this.tri(a, cc, d, surface)
          else this.tri(a, d, cc, surface)
        }
      }
    }
  }

  /** A box, axis-aligned but for `yaw` about y through its middle, standing on `foot`; `open` leaves out its top and bottom. */
  box(foot: V3, size: V3, rgb: Rgb, surface = 0, yaw = 0, open = false): void {
    const [w, h, d] = size
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    const at = (x: number, y: number, z: number): V3 => [foot[0] + x * c + z * s, foot[1] + y, foot[2] - x * s + z * c]
    const k: V3[] = [at(-w / 2, 0, -d / 2), at(w / 2, 0, -d / 2), at(w / 2, 0, d / 2), at(-w / 2, 0, d / 2), at(-w / 2, h, -d / 2), at(w / 2, h, -d / 2), at(w / 2, h, d / 2), at(-w / 2, h, d / 2)]
    const mid: V3 = [foot[0], foot[1] + h / 2, foot[2]]
    const q = (a: number, b: number, cc: number, dd: number) => this.quad(k[a]!, k[b]!, k[cc]!, k[dd]!, rgb, surface, mid)
    q(0, 1, 5, 4)
    q(1, 2, 6, 5)
    q(2, 3, 7, 6)
    q(3, 0, 4, 7)
    if (!open) {
      q(4, 5, 6, 7)
      q(0, 3, 2, 1)
    }
  }

  /**
   * A round rod from `a` to `b`, radii at each end, `sides` round: a mast, a spar, a rope, a log. With
   * `ends`, capped flat in `ends`' colour (`true`: the rod's own).
   */
  rod(a: V3, b: V3, r0: number, r1: number, sides: number, rgb: Rgb, surface = 0, ends: boolean | Rgb = false): void {
    const axis = unit(sub(b, a))
    const seed: V3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const u = unit(cross(axis, seed))
    const v = cross(axis, u)
    const ring = (o: V3, r: number, k: number): V3 => {
      const t = (k / sides) * Math.PI * 2
      return [o[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * r, o[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * r, o[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * r]
    }
    const outward = (k: number): V3 => {
      const t = ((k % sides) / sides) * Math.PI * 2
      return [u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)]
    }
    const cap = ends === true ? rgb : ends
    for (let k = 0; k < sides; k++) {
      const p0 = ring(a, r0, k)
      const p1 = ring(a, r0, k + 1)
      const q0 = ring(b, r1, k)
      const q1 = ring(b, r1, k + 1)
      const n0 = outward(k)
      const n1 = outward(k + 1)
      this.tri({ p: p0, n: n0, c: rgb }, { p: q1, n: n1, c: rgb }, { p: q0, n: n0, c: rgb }, surface)
      this.tri({ p: p0, n: n0, c: rgb }, { p: p1, n: n1, c: rgb }, { p: q1, n: n1, c: rgb }, surface)
      if (cap) {
        this.face(a, p1, p0, cap, surface, b)
        this.face(b, q0, q1, cap, surface, a)
      }
    }
  }

  /** A rod bent through points, each joint shared: a rope's sag, a strap round a body. `closed` joins the last point to the first. */
  path(points: readonly V3[], r: number, sides: number, rgb: Rgb, closed = false): void {
    const n = points.length
    for (let k = 0; k + 1 < n; k++) this.rod(points[k]!, points[k + 1]!, r, r, sides, rgb)
    if (closed && n > 2) this.rod(points[n - 1]!, points[0]!, r, r, sides, rgb)
  }

  get triangles(): number {
    return this.pos.length / 9
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3))
    g.setAttribute('aSurface', new Float32BufferAttribute(this.surf, 1))
    g.setAttribute('aWind', new Float32BufferAttribute(this.wind, 2))
    g.computeBoundingBox()
    g.computeBoundingSphere()
    return g
  }
}
