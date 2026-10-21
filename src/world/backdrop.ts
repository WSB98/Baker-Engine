import type { IUniform } from 'three'

/**
 * How alive a backdrop is. `still` costs nothing at rest: the world holds its pose and the stage keeps
 * its zero idle frames. `living` animates continuously at the stage's ambient frame rate.
 */
export type Liveliness = 'still' | 'living'

/**
 * The backdrop's own time, separate from the stage clock. It advances only while living, so a still
 * world doesn't lurch forward whenever a piece animation wakes the stage, and every world shader and
 * walker reads this instead of the stage's time.
 */
export class BackdropClock {
  readonly uniform: IUniform<number> = { value: 0 }
  private last: number | null = null
  /** Still, it runs on to here: what was in motion when it went still finishes rather than freezing mid-air. */
  private settleUntil = -Infinity
  liveliness: Liveliness = 'living'

  get now(): number {
    return this.uniform.value
  }

  /** Still but not yet stopped: finishing what was in motion. */
  get settling(): boolean {
    return this.liveliness === 'still' && this.uniform.value < this.settleUntil
  }

  /** Run on for `seconds` more of backdrop time once still, then stop. */
  settle(seconds: number): void {
    this.settleUntil = this.uniform.value + seconds
  }

  /** Step with the stage clock. Gaps over a tenth of a second (a hidden tab, a stall) count as a tenth. */
  advance(stageNow: number): number {
    const dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, stageNow - this.last))
    this.last = stageNow
    if (this.liveliness === 'living') this.uniform.value += dt
    else if (this.settling) this.uniform.value = Math.min(this.settleUntil, this.uniform.value + dt)
    return this.uniform.value
  }
}
