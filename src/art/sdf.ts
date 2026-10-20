import { BoxGeometry, BufferAttribute, BufferGeometry } from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * Bodies authored as signed distance functions and meshed once, at build time: a short list of
 * ellipsoids and capsules fused by a smooth minimum, sculpted by bumps, then a cube-sphere shrink-wrapped
 * onto the surface. One closed surface means the ink outline has no seams where parts would cross, and
 * normals taken from the field's gradient shade like a mesh ten times denser (docs/research/creature-craft.md).
 */

export type V3 = readonly [number, number, number]

export type Prim =
  | { readonly kind: 'ellipsoid'; readonly at: V3; readonly r: V3; readonly blend: number }
  | { readonly kind: 'capsule'; readonly a: V3; readonly b: V3; readonly r: number; readonly blend: number }
  /** A sculpt brush: positive inflates, negative dents; Wendland falloff, so it ends exactly at `radius`. Must follow the shapes it sculpts. */
  | { readonly kind: 'bump'; readonly at: V3; readonly radius: number; readonly amount: number }

/** Quilez's polynomial smooth minimum: `k` is the fillet's width. */
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

/** Quilez's bound for an ellipsoid: the exact zero set, approximate distance elsewhere, which is all meshing needs. */
// Math.sqrt over sums, never Math.hypot: hypot is several times slower in V8, and the mesher calls these ~10^6 times.
const len = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z)

function ellipsoidDistance(x: number, y: number, z: number, [rx, ry, rz]: V3): number {
  const k0 = len(x / rx, y / ry, z / rz)
  const k1 = len(x / (rx * rx), y / (ry * ry), z / (rz * rz))
  return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz)
}

function capsuleDistance(x: number, y: number, z: number, a: V3, b: V3, r: number): number {
  const [bx, by, bz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const [px, py, pz] = [x - a[0], y - a[1], z - a[2]]
  const h = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)))
  return len(px - bx * h, py - by * h, pz - bz * h) - r
}

const wendland = (q: number) => (q >= 1 ? 0 : (1 - q) ** 4 * (4 * q + 1))

export type Field = (x: number, y: number, z: number) => number

export function field(prims: readonly Prim[]): Field {
  return (x, y, z) => {
    let d = Infinity
    for (const s of prims) {
      if (s.kind === 'bump') {
        d -= s.amount * wendland(len(x - s.at[0], y - s.at[1], z - s.at[2]) / s.radius)
        continue
      }
      const di = s.kind === 'ellipsoid' ? ellipsoidDistance(x - s.at[0], y - s.at[1], z - s.at[2], s.r) : capsuleDistance(x, y, z, s.a, s.b, s.r)
      d = d === Infinity ? di : smin(d, di, s.blend)
    }
    return d
  }
}

/**
 * The field's gradient, normalized: the surface normal on the zero set. Quilez's tetrahedral differences,
 * four samples instead of central differences' six.
 */
export function gradient(f: Field, x: number, y: number, z: number, e = 1e-3): [number, number, number] {
  const a = f(x + e, y - e, z - e)
  const b = f(x - e, y - e, z + e)
  const c = f(x - e, y + e, z - e)
  const d = f(x + e, y + e, z + e)
  const gx = a - b - c + d
  const gy = -a - b + c + d
  const gz = -a + b - c + d
  const l = len(gx, gy, gz) || 1
  return [gx / l, gy / l, gz / l]
}

export interface WrapOptions {
  /** Cube-sphere segments per face edge: the triangle count is exactly 12 n². */
  readonly segments: number
  /** The ellipsoid the cube-sphere starts as: roughly the body's bounds, centered on it. */
  readonly center: V3
  readonly radii: V3
  readonly iterations?: number
}

/**
 * Shrink-wrap a cube-sphere onto the field's zero set: alternately project every vertex onto the
 * surface (p -= d * grad) and relax it toward its neighbors' average within the tangent plane, so
 * triangles spread evenly instead of bunching on convex areas. Fails on deep concavities and thin
 * protrusions, which is why ears, legs and tails are separate rigid parts.
 */
export function shrinkWrap(f: Field, { segments: n, center, radii, iterations = 12 }: WrapOptions): BufferGeometry {
  const box = new BoxGeometry(2, 2, 2, n, n, n)
  box.deleteAttribute('uv')
  box.deleteAttribute('normal')
  const g = mergeVertices(box, 1e-6)
  const pos = g.attributes.position!
  const count = pos.count
  const p = new Float64Array(count * 3)
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)]
    // Cube to sphere without the corner crowding of a plain normalize (the "spherified cube" mapping).
    const sx = x * Math.sqrt(1 - (y * y) / 2 - (z * z) / 2 + (y * y * z * z) / 3)
    const sy = y * Math.sqrt(1 - (z * z) / 2 - (x * x) / 2 + (z * z * x * x) / 3)
    const sz = z * Math.sqrt(1 - (x * x) / 2 - (y * y) / 2 + (x * x * y * y) / 3)
    p[i * 3] = center[0] + sx * radii[0]
    p[i * 3 + 1] = center[1] + sy * radii[1]
    p[i * 3 + 2] = center[2] + sz * radii[2]
  }
  const index = g.index!.array
  const neighbors: Set<number>[] = Array.from({ length: count }, () => new Set())
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!]
    neighbors[a]!.add(b).add(c)
    neighbors[b]!.add(a).add(c)
    neighbors[c]!.add(a).add(b)
  }
  const links = neighbors.map((s) => [...s])
  const step = Math.min(...radii) * 0.25
  // Each vertex's last gradient: the relax step slides along it without evaluating the field again.
  const normal = new Float64Array(count * 3)
  const project = (i: number, steps: number) => {
    for (let k = 0; k < steps; k++) {
      const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!]
      const d = f(x, y, z)
      const [nx, ny, nz] = gradient(f, x, y, z)
      normal.set([nx, ny, nz], i * 3)
      // The bound distance overshoots far from the surface: clamp each step.
      const s = Math.max(-step, Math.min(step, d))
      p[i * 3] = x - nx * s
      p[i * 3 + 1] = y - ny * s
      p[i * 3 + 2] = z - nz * s
    }
  }
  const avg = new Float64Array(count * 3)
  for (let it = 0; it < iterations; it++) {
    // The first passes travel far from the starting ellipsoid; later ones only correct the relax step's drift.
    for (let i = 0; i < count; i++) project(i, it < 3 ? 3 : 1)
    if (it === iterations - 1) break
    for (let i = 0; i < count; i++) {
      let [ax, ay, az] = [0, 0, 0]
      for (const j of links[i]!) [ax, ay, az] = [ax + p[j * 3]!, ay + p[j * 3 + 1]!, az + p[j * 3 + 2]!]
      const m = links[i]!.length
      avg[i * 3] = ax / m
      avg[i * 3 + 1] = ay / m
      avg[i * 3 + 2] = az / m
    }
    for (let i = 0; i < count; i++) {
      const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!]
      const [nx, ny, nz] = [normal[i * 3]!, normal[i * 3 + 1]!, normal[i * 3 + 2]!]
      const [dx, dy, dz] = [avg[i * 3]! - x, avg[i * 3 + 1]! - y, avg[i * 3 + 2]! - z]
      const along = dx * nx + dy * ny + dz * nz
      // Tangential only: sliding along the surface, never off it.
      p[i * 3] = x + (dx - nx * along) * 0.5
      p[i * 3 + 1] = y + (dy - ny * along) * 0.5
      p[i * 3 + 2] = z + (dz - nz * along) * 0.5
    }
  }
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!]
    positions.set([x, y, z], i * 3)
    normals.set(gradient(f, x, y, z), i * 3)
  }
  const out = new BufferGeometry()
  out.setAttribute('position', new BufferAttribute(positions, 3))
  out.setAttribute('normal', new BufferAttribute(normals, 3))
  out.setIndex([...index])
  return out
}
