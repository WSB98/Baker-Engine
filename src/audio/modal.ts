import type { Rand, Strike } from './recipe'

/** Partials above this only cost samples; most speakers barely reproduce them. */
const MAX_PARTIAL_HZ = 14000
/** ln(1000): a partial's "life" is its decay to -60 dB. */
const SILENT = Math.log(1000)
/** Per-strike spread: each partial's tuning (cents), level, and decay, and the strike's overall level. */
const SPREAD = { cents: 7, level: 0.25, decay: 0.12, gain: 0.17 } as const

const swing = (rand: Rand, amount: number) => 1 + (rand() * 2 - 1) * amount

/**
 * Renders one strike of a resonator into samples: a sum of exponentially decaying sines (modal
 * synthesis) plus a contact click, which is what makes it ceramic or wooden rather than a tone.
 * Every call re-rolls the strike: each partial's tuning, level and decay move independently, so
 * the timbre changes from hit to hit and never sounds like one sample replayed. Each partial runs
 * as a two-multiply recurrence instead of Math.sin, so a strike costs well under a millisecond.
 */
export function renderStrike(s: Strike, rate: number, rand: Rand): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.ceil(rate * (s.life * (1 + SPREAD.decay) + 0.03)))
  const ceiling = Math.min(MAX_PARTIAL_HZ, rate * 0.45)

  s.ratios.forEach((ratio, i) => {
    const r = ratio * 2 ** (((rand() * 2 - 1) * SPREAD.cents) / 1200)
    const f = s.f * r
    if (f > ceiling) return
    // Where the strike lands decides which partials it excites; a soft strike barely reaches the high ones.
    const shape = Math.abs(Math.sin(Math.PI * (i + 1) * s.pos)) ** 0.6
    const level = ((shape * s.force ** (i * 0.45)) / (1 + i * 0.5)) * swing(rand, SPREAD.level)
    if (level < 0.002) return
    const life = (s.life / r ** 0.9) * swing(rand, SPREAD.decay)
    const g = Math.exp(-SILENT / (life * rate))
    const w = (2 * Math.PI * f) / rate
    const c = 2 * g * Math.cos(w)
    const g2 = g * g
    // y[n] = level * g^n * sin(w n), as y[n] = c y[n-1] - g^2 y[n-2].
    let before = 0
    let last = level * g * Math.sin(w)
    const end = Math.min(out.length, Math.ceil(life * rate))
    if (end > 1) out[1]! += last
    for (let n = 2; n < end; n++) {
      const y = c * last - g2 * before
      out[n]! += y
      before = last
      last = y
    }
  })

  // The contact: a harder strike is a shorter, brighter click, as a harder hammer's contact is.
  const click = Math.max(8, Math.round((0.003 + (1 - s.force) * 0.008) * rate))
  const band = bandpass(s.contact * (0.7 + 0.6 * s.force), 0.8, rate)
  for (let n = 0; n < click && n < out.length; n++) out[n]! += band((rand() * 2 - 1) * (1 - n / click)) * 0.9 * s.force

  if (s.thock) {
    const thock = Math.round(0.025 * rate)
    const k = 1 - Math.exp((-2 * Math.PI * 700) / rate)
    let low = 0
    for (let n = 0; n < thock && n < out.length; n++) {
      low += k * ((rand() * 2 - 1) - low)
      out[n]! += low * Math.exp((-5 * n) / thock) * 1.4 * s.force
    }
  }

  // Normalize, so loudness follows force and peak rather than how many partials happened to ring.
  let max = 0
  for (const v of out) max = Math.max(max, Math.abs(v))
  if (max > 0) {
    const scale = (s.peak * (0.25 + 0.75 * s.force) * swing(rand, SPREAD.gain)) / max
    for (let n = 0; n < out.length; n++) out[n]! *= scale
  }
  return out
}

/** An RBJ band-pass biquad (0 dB peak), as a stateful per-sample function. */
function bandpass(fc: number, q: number, rate: number): (x: number) => number {
  const w0 = (2 * Math.PI * Math.min(fc, rate * 0.45)) / rate
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  const b0 = alpha / a0
  const a1 = (-2 * Math.cos(w0)) / a0
  const a2 = (1 - alpha) / a0
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  return (x) => {
    const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    return y
  }
}
