/**
 * Lap and checkpoint timing for racers on a loop, and the standings. Game-agnostic: it is told each
 * racer's distance along the loop every step (a `RaceTrack`'s `nearest(...).s`, or anything that
 * measures a loop) and counts how far each has truly raced.
 *
 * The one number that matters is `raced`: the distance covered forward round the loop since the
 * start, less any covered backward. Laps, checkpoints, the finish and the order all follow from it.
 * A step that jumps further than `maxStep` (a cut across the infield, a respawn far ahead) counts for
 * nothing, so a racer can't gain by leaving the road; it then has the jump's distance still to drive.
 * A respawn onto the road where the racer already was gains nothing either, so it needs no special
 * case.
 *
 * Racers start on a grid behind the line, so `raced` begins below 0, and lap 1 begins at the line.
 * Times are in steps (a game's fixed step), and a finish is timed to the fraction of the step it
 * crossed the line in, so two racers finishing in one step are still told apart.
 *
 * Pure and deterministic: arithmetic only, no allocation per step.
 */

export interface LapOptions {
  /** The loop's length, the game's units. */
  readonly length: number
  /** Laps to race. */
  readonly laps: number
  /** Checkpoint distances along a lap, from the line: [0, ...] (the line itself is a checkpoint). Default the line only. */
  readonly checkpoints?: readonly number[]
  /** The longest move one step counts, units: more is a jump, and counts nothing. Default a tenth of a lap. */
  readonly maxStep?: number
}

export interface RacerLaps {
  /** Distance raced, units: below 0 on the grid, `laps * length` at the finish. */
  raced: number
  /** The lap being raced, from 1; 0 before the line is first crossed. `laps + 1` once finished. */
  lap: number
  /** Checkpoints passed in all, the line's crossings among them. */
  passed: number
  /** The step (fractional) each lap was completed at, in order. */
  readonly lapAt: number[]
  /** The step (fractional) the finish was crossed at; null until then. */
  finished: number | null
  /** The last distance along the loop seen, for the next step's delta. */
  s: number
}

export type LapEvent = 'checkpoint' | 'lap' | 'finish' | null

export class Laps {
  readonly racers: readonly RacerLaps[]
  readonly length: number
  readonly laps: number
  readonly checkpoints: readonly number[]
  private readonly maxStep: number

  /** `starts` is each racer's distance along the loop where it begins (a grid slot's `s`). */
  constructor(starts: readonly number[], o: LapOptions) {
    this.length = o.length
    this.laps = o.laps
    // The line is always the first checkpoint: a lap is counted where it is crossed.
    this.checkpoints = [...new Set([0, ...(o.checkpoints ?? [])].map((c) => this.wrap(c)))].sort((a, b) => a - b)
    this.maxStep = o.maxStep ?? o.length / 10
    this.racers = starts.map((s) => {
      const at = this.wrap(s)
      // Behind the line: a grid slot just short of `length` is that far short of 0.
      const raced = at > this.length / 2 ? at - this.length : at
      return { raced, lap: raced >= 0 ? 1 : 0, passed: 0, lapAt: [], finished: null, s: at }
    })
  }

  private wrap(s: number): number {
    return s - this.length * Math.floor(s / this.length)
  }

  /** The total distance a racer must reach to have passed checkpoint number `k` (from 0, the line at the start of lap 1). */
  private mark(k: number): number {
    const per = this.checkpoints.length
    return Math.floor(k / per) * this.length + this.checkpoints[k % per]!
  }

  /**
   * Racer `i` is at distance `s` along the loop at step `step`. Returns the most notable thing it did:
   * finished, completed a lap, passed a checkpoint, or nothing.
   */
  update(i: number, s: number, step: number): LapEvent {
    const r = this.racers[i]!
    let d = this.wrap(s) - r.s
    if (d > this.length / 2) d -= this.length
    else if (d < -this.length / 2) d += this.length
    r.s = this.wrap(s)
    if (r.finished !== null || Math.abs(d) > this.maxStep) return null
    const before = r.raced
    r.raced += d
    let event: LapEvent = null
    const goal = this.laps * this.length
    const per = this.checkpoints.length
    while (r.finished === null && r.raced >= this.mark(r.passed)) {
      const k = r.passed++
      const mark = this.mark(k)
      // Where in this step the mark was crossed, for a time finer than a step.
      const at = step - 1 + (mark - before) / (r.raced - before || 1)
      if (k % per !== 0) {
        event ??= 'checkpoint'
        continue
      }
      // The line: lap `done + 1` begins, `done` laps behind it.
      const done = k / per
      r.lap = done + 1
      if (done === 0) continue
      r.lapAt.push(at)
      event = 'lap'
      if (mark >= goal) {
        r.finished = at
        event = 'finish'
      }
    }
    return event
  }

  /** Racers by place, first first: the finished by their time, then the rest by distance raced, ties to the lower index. */
  standings(): number[] {
    return this.racers
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        const fa = a.r.finished
        const fb = b.r.finished
        if (fa !== null || fb !== null) {
          if (fa === null) return 1
          if (fb === null) return -1
          if (fa !== fb) return fa - fb
        } else if (a.r.raced !== b.r.raced) return b.r.raced - a.r.raced
        return a.i - b.i
      })
      .map((x) => x.i)
  }

  /** Each lap's own time in steps, for racer `i`: the first from `start` (the step the race began). */
  lapTimes(i: number, start = 0): number[] {
    const at = this.racers[i]!.lapAt
    return at.map((t, k) => t - (k === 0 ? start : at[k - 1]!))
  }

  /** Whether every racer has finished. */
  get done(): boolean {
    return this.racers.every((r) => r.finished !== null)
  }
}
