/**
 * sfc32: small, fast, passes PractRand, and its whole state is four uint32s, so it lives inside
 * the game state and keeps every reducer a pure function of (state, intent).
 */
export type Rng = readonly [number, number, number, number]

export function seedRng(seed: number): Rng {
  let rng: Rng = [0x9e3779b9, 0x243f6a88, 0xb7e15162, seed >>> 0]
  // Discard early outputs so nearby seeds diverge immediately.
  for (let i = 0; i < 12; i++) rng = nextU32(rng)[1]
  return rng
}

export function nextU32([a, b, c, d]: Rng): [number, Rng] {
  const t = (((a + b) | 0) + d) | 0
  const next: Rng = [b ^ (b >>> 9), (c + (c << 3)) | 0, ((c << 21) | (c >>> 11)) + t | 0, (d + 1) | 0]
  return [t >>> 0, next]
}

/**
 * Uniform integer in [0, n), without modulo bias. `n` is a whole number from 1 to 2^32: 0 or a
 * fraction made the limit NaN, and the loop below never ended (found 2026-12-14), so they throw.
 */
export function nextInt(rng: Rng, n: number): [number, Rng] {
  if (!Number.isInteger(n) || n < 1 || n > 0x1_0000_0000) throw new RangeError(`nextInt: n must be a whole number from 1 to 2^32, not ${n}`)
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % n)
  let state = rng
  for (;;) {
    const [x, next] = nextU32(state)
    state = next
    if (x < limit) return [x % n, state]
  }
}

/** Anything that carries an RNG: a game-state draft, or a bot's own stream. */
export interface Rolls {
  rng: Rng
}

/** `nextInt` that advances the holder's stream in place; for drafts and private bot streams. */
export function roll(holder: Rolls, n: number): number {
  const [value, next] = nextInt(holder.rng, n)
  holder.rng = next
  return value
}

/** Index chosen in proportion to its integer weight, or -1 when every weight is zero. */
export function pickWeighted(holder: Rolls, weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return -1
  let r = roll(holder, total)
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!
    if (r < 0) return i
  }
  return -1
}

/** Fisher-Yates into a new array. */
export function shuffle<T>(holder: Rolls, items: readonly T[]): T[] {
  const out = items.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = roll(holder, i + 1)
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}
