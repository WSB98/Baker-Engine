/**
 * Deterministic trigonometry: the same bits on every JavaScript engine.
 *
 * `Math.sin`, `cos`, `atan2` and friends are not specified to the last bit, and V8, SpiderMonkey and
 * JavaScriptCore do differ. A simulation that a server re-runs to check a client (prediction,
 * replay-verified results) must not touch them. These use only `+ - * /`, `Math.floor`, `Math.round`
 * and `Math.abs`, which IEEE 754 and the language spec pin exactly.
 *
 * Accuracy: within 1e-12 of `Math` across the ranges a game uses (|x| < 1e6 for sin/cos). That is far
 * below anything a player can see; what matters is that it is identical everywhere.
 */

const PI = 3.141592653589793
const HALF_PI = 1.5707963267948966
// Cody-Waite split of pi/2: the high part has trailing zero bits, so k * PIO2_HI is exact for the k a game sees.
const PIO2_HI = 1.5707963267341256
const PIO2_LO = 6.077100506506192e-11
const INV_HALF_PI = 0.6366197723675814

/** sin on [-pi/4, pi/4]: Taylor to x^15, error under 1e-16 there. */
function sinKernel(x: number): number {
  const x2 = x * x
  return x * (1 + x2 * (-1 / 6 + x2 * (1 / 120 + x2 * (-1 / 5040 + x2 * (1 / 362880 + x2 * (-1 / 39916800 + x2 * (1 / 6227020800 + x2 * (-1 / 1307674368000))))))))
}

/** cos on [-pi/4, pi/4]: Taylor to x^16. */
function cosKernel(x: number): number {
  const x2 = x * x
  return 1 + x2 * (-1 / 2 + x2 * (1 / 24 + x2 * (-1 / 720 + x2 * (1 / 40320 + x2 * (-1 / 3628800 + x2 * (1 / 479001600 + x2 * (-1 / 87178291200 + x2 * (1 / 20922789888000))))))))
}

/** x as k quarter turns plus a remainder in [-pi/4, pi/4]. */
function reduce(x: number): { k: number; r: number } {
  const k = Math.round(x * INV_HALF_PI)
  return { k, r: x - k * PIO2_HI - k * PIO2_LO }
}

export function dsin(x: number): number {
  const { k, r } = reduce(x)
  // ((k % 4) + 4) % 4 keeps negative quarter counts in 0..3.
  switch (((k % 4) + 4) % 4) {
    case 0: return sinKernel(r)
    case 1: return cosKernel(r)
    case 2: return -sinKernel(r)
    default: return -cosKernel(r)
  }
}

export function dcos(x: number): number {
  const { k, r } = reduce(x)
  switch (((k % 4) + 4) % 4) {
    case 0: return cosKernel(r)
    case 1: return -sinKernel(r)
    case 2: return -cosKernel(r)
    default: return sinKernel(r)
  }
}

const TAN_PI_12 = 0.2679491924311227
const SQRT3 = 1.7320508075688772
const PI_6 = 0.5235987755982988

/** atan on [0, tan(pi/12)]: Taylor to x^21, error under 1e-13 there. */
function atanKernel(x: number): number {
  const x2 = x * x
  return x * (1 + x2 * (-1 / 3 + x2 * (1 / 5 + x2 * (-1 / 7 + x2 * (1 / 9 + x2 * (-1 / 11 + x2 * (1 / 13 + x2 * (-1 / 15 + x2 * (1 / 17 + x2 * (-1 / 19 + x2 * (1 / 21)))))))))))
}

export function datan(x: number): number {
  if (x !== x) return x
  const negative = x < 0
  let a = negative ? -x : x
  let offset = 0
  // atan(a) = pi/2 - atan(1/a) brings large arguments into [0, 1].
  let flipped = false
  if (a > 1) {
    a = 1 / a
    flipped = true
  }
  // atan(a) = pi/6 + atan((a*sqrt3 - 1) / (a + sqrt3)) brings [tan(pi/12), 1] down near zero.
  if (a > TAN_PI_12) {
    a = (a * SQRT3 - 1) / (a + SQRT3)
    offset = PI_6
  }
  let result = offset + atanKernel(a)
  if (flipped) result = HALF_PI - result
  return negative ? -result : result
}

/** The angle of (x, y) from the +x axis, in (-pi, pi], with Math.atan2's signs for the axes. */
export function datan2(y: number, x: number): number {
  if (x === 0) {
    if (y > 0) return HALF_PI
    if (y < 0) return -HALF_PI
    return 0
  }
  const base = datan(y / x)
  if (x > 0) return base
  return y >= 0 ? base + PI : base - PI
}

/** An angle wrapped into (-pi, pi], arithmetic only. */
export function wrapAngle(a: number): number {
  const turns = Math.floor((a + PI) / (2 * PI))
  const w = a - turns * 2 * PI
  return w <= -PI ? w + 2 * PI : w
}
