/**
 * Small number helpers that several layers repeated (found 2026-12-14): a seeded stream for effects
 * and scatter, and a remainder that is never negative.
 *
 * `stream` is for looks, not rules: a game's rules roll on `kernel`'s RNG, held in its state. It is
 * mulberry32, kept word for word from `fx/spells.ts` and `art/ground-cover.ts`, so their casts and
 * cover land where they did.
 */

/** A seeded stream of numbers from 0 to 1 (mulberry32): the same seed, the same numbers. */
export function stream(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `x` modulo `n`, from 0 up to `n` whatever the sign of `x` (JavaScript's `%` keeps the sign). */
export const mod = (x: number, n: number): number => x - n * Math.floor(x / n)
