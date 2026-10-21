/**
 * Frame pacing on displays of any refresh rate. A browser can only show a frame on a display refresh,
 * so a rate that doesn't divide the refresh evenly can't be held: "30 fps" on a 144 Hz display is a
 * frame every 4.8 refreshes, which comes out as every 5th (28.8 fps) or an uneven 4-5-5-4 judder.
 * Rates here are whole divisors of the measured refresh instead: on 144 Hz, 144, 72, 48, 36, 28.8.
 */

/** Display refreshes per rendered frame for a target rate: the nearest whole divisor. 0 (or less) means every refresh. */
export function divisor(hz: number, fps: number): number {
  return fps > 0 ? Math.max(1, Math.round(hz / fps)) : 1
}

/** The frame rate a target actually gets on a display: 30 on 144 Hz is 28.8, 60 on 144 Hz is 72. */
export const cadence = (fps: number, hz: number): number => hz / divisor(hz, fps)

/**
 * Whether an animation frame at `t` is due to render, given the last rendered at `last`, `n` refreshes
 * per rendered frame, and the refresh `period` (any one time unit). Every refresh (`n` 1) is always
 * due: a check there only ever skipped a frame whose callback came early after a late one. That dropped
 * real frames, and with vsync off it cut a benchmark from 1,700 frames a second to 700. Slower rates
 * allow half a refresh of slack, so a frame due on this refresh doesn't slip to the next on a wobble.
 */
export const due = (t: number, last: number, n: number, period: number): boolean => n <= 1 || t - last >= (n - 0.5) * period

const GAPS = 31
/**
 * Gaps outside this window (ms) are a stall, a hidden tab or a timestamp tie, not the refresh. The floor
 * is far under any display (500 Hz is 2 ms) so an uncapped benchmark run (vsync off) is measured too.
 */
const PLAUSIBLE = [0.25, 50] as const

/**
 * The display's refresh period, measured from animation-frame timestamps: the median of the recent
 * gaps, so a dropped frame or a long task doesn't move it, and a window dragged to another monitor or a
 * battery saver halving the rate is picked up within a few dozen frames. Starts at 60 Hz.
 */
export class RefreshMeter {
  private readonly gaps = new Float64Array(GAPS)
  private readonly sorted = new Float64Array(GAPS)
  private n = 0
  private i = 0
  private last = -1
  /** Seconds between display refreshes. */
  period = 1 / 60

  get hz(): number {
    return 1 / this.period
  }

  /** Feed every animation frame's timestamp, seconds, whether or not it renders; returns the period. */
  sample(t: number): number {
    const gap = (t - this.last) * 1000
    const counted = this.last >= 0 && gap >= PLAUSIBLE[0] && gap <= PLAUSIBLE[1]
    this.last = t
    if (!counted) return this.period
    this.gaps[this.i] = gap / 1000
    this.i = (this.i + 1) % GAPS
    if (this.n < GAPS) this.n++
    const s = this.sorted.subarray(0, this.n)
    s.set(this.gaps.subarray(0, this.n))
    s.sort()
    this.period = s[this.n >> 1]!
    return this.period
  }

  /** The loop stopped: the next timestamp starts a new gap rather than measuring the pause. */
  pause(): void {
    this.last = -1
  }
}
