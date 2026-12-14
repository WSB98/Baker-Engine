/**
 * Operations on sample grids: `nx` by `nz` values in a flat array, row by row (index = j * nx + i).
 */

const clampIndex = (v: number, n: number): number => (v < 0 ? 0 : v >= n ? n - 1 : v)

/** One box-blur pass along x then z, radius `r` samples, edges clamped. Running sums: O(n) whatever `r`. */
function boxPass(src: Float32Array, nx: number, nz: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  const width = 2 * r + 1
  for (let j = 0; j < nz; j++) {
    const row = j * nx
    let sum = 0
    for (let k = -r; k <= r; k++) sum += src[row + clampIndex(k, nx)]!
    for (let i = 0; i < nx; i++) {
      tmp[row + i] = sum / width
      sum += src[row + clampIndex(i + r + 1, nx)]! - src[row + clampIndex(i - r, nx)]!
    }
  }
  for (let i = 0; i < nx; i++) {
    let sum = 0
    for (let k = -r; k <= r; k++) sum += tmp[clampIndex(k, nz) * nx + i]!
    for (let j = 0; j < nz; j++) {
      out[j * nx + i] = sum / width
      sum += tmp[clampIndex(j + r + 1, nz) * nx + i]! - tmp[clampIndex(j - r, nz) * nx + i]!
    }
  }
  return out
}

/** A smooth blur: three box passes approximate a Gaussian of about `r` samples' spread. */
export function blur(src: Float32Array, nx: number, nz: number, r: number): Float32Array {
  if (r < 1) return src.slice()
  const step = Math.max(1, Math.round(r / 1.7))
  return boxPass(boxPass(boxPass(src, nx, nz, step), nx, nz, step), nx, nz, step)
}

const FAR = 1e20

/** Exact 1D squared distance transform (Felzenszwalb and Huttenlocher), in place over `f`, `n` values. */
function edt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0
  v[0] = 0
  z[0] = -FAR
  z[1] = FAR
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!)
    while (s <= z[k]!) {
      k--
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!)
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = FAR
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++
    d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!
  }
  for (let q = 0; q < n; q++) f[q] = d[q]!
}

/**
 * For every sample inside `mask`, the distance in samples to the nearest sample outside it; 0
 * outside. A range's massif rises with this, so it peaks in the middle of the range, not at its edge.
 */
export function distanceInside(mask: Uint8Array, nx: number, nz: number): Float32Array {
  const n = Math.max(nx, nz)
  const f = new Float64Array(n)
  const d = new Float64Array(n)
  const v = new Int32Array(n)
  const z = new Float64Array(n + 1)
  const grid = new Float64Array(nx * nz)
  for (let i = 0; i < grid.length; i++) grid[i] = mask[i] ? FAR : 0
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) f[j] = grid[j * nx + i]!
    edt1(f, nz, d, v, z)
    for (let j = 0; j < nz; j++) grid[j * nx + i] = f[j]!
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) f[i] = grid[j * nx + i]!
    edt1(f, nx, d, v, z)
    for (let i = 0; i < nx; i++) grid[j * nx + i] = f[i]!
  }
  const out = new Float32Array(nx * nz)
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(grid[i]!)
  return out
}

/** Bilinear sample of a grid at fractional sample coordinates, clamped to the edges. */
export function bilinear(data: Float32Array, nx: number, nz: number, fi: number, fj: number): number {
  const i0 = clampIndex(Math.floor(fi), nx)
  const j0 = clampIndex(Math.floor(fj), nz)
  const i1 = clampIndex(i0 + 1, nx)
  const j1 = clampIndex(j0 + 1, nz)
  const tx = Math.min(1, Math.max(0, fi - i0))
  const tz = Math.min(1, Math.max(0, fj - j0))
  const a = data[j0 * nx + i0]!
  const b = data[j0 * nx + i1]!
  const c = data[j1 * nx + i0]!
  const d = data[j1 * nx + i1]!
  const top = a + (b - a) * tx
  return top + (c + (d - c) * tx - top) * tz
}

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
