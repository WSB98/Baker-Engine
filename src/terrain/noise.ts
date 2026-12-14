/**
 * Deterministic 2D noise: an integer hash of lattice points, and only `+ - * /`, `Math.floor`,
 * `Math.abs` and `Math.sqrt` on floats, which IEEE 754 makes identical in every runtime. A `salt`
 * picks an independent stream, so one seed feeds many layers without them echoing each other.
 */

/** A 32-bit hash of a lattice point and a salt. */
export function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** The same hash as a number in [0, 1). */
export const hash01 = (x: number, y: number, salt: number): number => hash(x, y, salt) / 4294967296

/** Eight gradient directions, picked by the hash: no trig needed, and no bias along the axes. */
const GX = [1, -1, 1, -1, 1.4142, -1.4142, 0, 0]
const GY = [1, 1, -1, -1, 0, 0, 1.4142, -1.4142]

/** Quintic fade: continuous second derivative, so slopes (and lighting) have no creases at cell edges. */
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)

function corner(ix: number, iy: number, dx: number, dy: number, salt: number): number {
  const g = hash(ix, iy, salt) & 7
  return GX[g]! * dx + GY[g]! * dy
}

/** Gradient noise, about -1 to 1, one lattice cell per unit. */
export function gradient(x: number, y: number, salt: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const u = fade(fx)
  const v = fade(fy)
  const a = corner(ix, iy, fx, fy, salt)
  const b = corner(ix + 1, iy, fx - 1, fy, salt)
  const c = corner(ix, iy + 1, fx, fy - 1, salt)
  const d = corner(ix + 1, iy + 1, fx - 1, fy - 1, salt)
  const top = a + (b - a) * u
  const bottom = c + (d - c) * u
  // The diagonal gradients reach about 1.06 at most; scale back into -1 to 1.
  return (top + (bottom - top) * v) * 0.94
}

export interface Octaves {
  readonly octaves: number
  /** Frequency multiplier per octave. Default 2. */
  readonly lacunarity?: number | undefined
  /** Amplitude multiplier per octave. Default 0.5. */
  readonly gain?: number | undefined
}

/** Fractal sum of gradient noise, normalized to about -1 to 1: rolling land. */
export function fbm(x: number, y: number, salt: number, o: Octaves): number {
  const lacunarity = o.lacunarity ?? 2
  const gain = o.gain ?? 0.5
  let sum = 0
  let norm = 0
  let amp = 1
  let f = 1
  for (let k = 0; k < o.octaves; k++) {
    sum += amp * gradient(x * f, y * f, salt + k * 101)
    norm += amp
    amp *= gain
    f *= lacunarity
  }
  return sum / norm
}

/**
 * Ridged multifractal, 0 to 1: sharp crests where the noise crosses zero, each octave weighted by
 * the one before so detail gathers on the ridges and the valleys stay smooth. Mountain ranges.
 * `sharpness` is a whole number: the power each octave's crest is raised to.
 */
export function ridged(x: number, y: number, salt: number, o: Octaves, sharpness = 2): number {
  const lacunarity = o.lacunarity ?? 2
  const gain = o.gain ?? 0.5
  let sum = 0
  let norm = 0
  let amp = 1
  let f = 1
  let weight = 1
  for (let k = 0; k < o.octaves; k++) {
    const base = 1 - Math.abs(gradient(x * f, y * f, salt + k * 101))
    // An integer power by repeated multiplication: `**` isn't guaranteed identical across runtimes.
    let r = base
    for (let p = 1; p < sharpness; p++) r *= base
    sum += r * amp * weight
    norm += amp
    weight = Math.min(1, Math.max(0, r * 1.4))
    amp *= gain
    f *= lacunarity
  }
  return sum / norm
}

/** Billowed noise, about -1 to 1: rounded swells and creased hollows. Hills and dunes. */
export function billow(x: number, y: number, salt: number, o: Octaves): number {
  const lacunarity = o.lacunarity ?? 2
  const gain = o.gain ?? 0.5
  let sum = 0
  let norm = 0
  let amp = 1
  let f = 1
  for (let k = 0; k < o.octaves; k++) {
    sum += amp * (Math.abs(gradient(x * f, y * f, salt + k * 101)) * 2 - 1)
    norm += amp
    amp *= gain
    f *= lacunarity
  }
  return sum / norm
}
