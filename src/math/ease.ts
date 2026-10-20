/**
 * Easing curves and the one tween primitive every animation reads: a start time plus a duration,
 * read against a clock. Nothing here keeps time itself, so the same tween drives a CPU position,
 * a camera glide, or the matching GPU attribute (`start`, `seconds`) in a shader.
 */

export type Ease = (k: number) => number

export const clamp01 = (k: number): number => Math.min(1, Math.max(0, k))
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k

export const linear: Ease = (k) => k
/** Smooth start and stop; the engine's default for camera glides and UI motion. */
export const smoothstep: Ease = (k) => k * k * (3 - 2 * k)
export const easeOutCubic: Ease = (k) => 1 - (1 - k) ** 3
export const easeInOutCubic: Ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2)
/**
 * Overshoots and settles: a landing, a pop-in. `overshoot` sets how far past 1 it swings;
 * 1.70158 is the common default (about 10%), Churn's table and pedestals use a gentler 1.2.
 */
export const outBack =
  (overshoot: number): Ease =>
  (k) =>
    1 + (overshoot + 1) * (k - 1) ** 3 + overshoot * (k - 1) ** 2
export const easeOutBack: Ease = outBack(1.70158)

/** A motion that starts at `start` and lasts `seconds`, on whatever clock reads it. */
export interface Tween {
  readonly start: number
  readonly seconds: number
  readonly ease?: Ease
}

/** Eased progress 0..1 at `now`: 0 before the start, 1 from the end on. */
export function progress({ start, seconds, ease = smoothstep }: Tween, now: number): number {
  if (seconds <= 0) return now >= start ? 1 : 0
  return ease(clamp01((now - start) / seconds))
}

/** True once the tween has finished at `now`. */
export const done = ({ start, seconds }: Tween, now: number): boolean => now >= start + seconds

/** The equivalent angle within half a turn of `from`, so a glide between angles never spins the long way round. */
export const nearestAngle = (from: number, to: number): number =>
  from + ((((to - from + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI
