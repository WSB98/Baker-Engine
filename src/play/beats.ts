/**
 * A turn-based ruling played back as motion. The rules decide a whole action at once ("the pass is
 * 15 against 10: caught"); the view lays what happened out as beats on a timeline (a run of so many
 * seconds, a wind-up, a flight, a catch) and plays them on its clock, and the rules wait for the next
 * choice until the timeline is done. A beat starts when the last one ends, or `lead` seconds before
 * (a catcher's arms come up as the ball is still flying); `step(now)` says which started and which
 * ended since the last step, for one-shot things (a swing, a sound) and for settling a beat's final
 * state; `playing(now)` gives each running beat with how far through it is. Pure: the clock is the
 * game's.
 */

export interface Beat {
  /** Seconds it plays for. */
  readonly seconds: number
}

export interface Scheduled<B extends Beat> {
  readonly beat: B
  readonly start: number
  readonly end: number
}

export class Beats<B extends Beat> {
  private readonly queue: Scheduled<B>[] = []
  private readonly fired = new Set<Scheduled<B>>()
  /** When the last beat ends. */
  end = -Infinity

  /**
   * Lays `beat` after the last, `lead` seconds before it ends (but never before `now`); returns it as
   * scheduled. A `lead` as long as the last beat plays the two together.
   */
  push(now: number, beat: B, lead = 0): Scheduled<B> {
    const start = Math.max(now, this.end - lead)
    const s = { beat, start, end: start + beat.seconds }
    this.queue.push(s)
    this.end = Math.max(this.end, s.end)
    return s
  }

  /** A pause in the playing: nothing happens for `seconds`. */
  rest(now: number, seconds: number): void {
    this.end = Math.max(now, this.end) + seconds
  }

  /** Whether anything is still to play at `now`. */
  busy(now: number): boolean {
    return now < this.end
  }

  /** Beats that started and that ended since the last step, each in the order laid. Ended ones are let go. */
  step(now: number): { readonly started: readonly Scheduled<B>[]; readonly ended: readonly Scheduled<B>[] } {
    const started: Scheduled<B>[] = []
    const ended: Scheduled<B>[] = []
    let keep = 0
    for (const s of this.queue) {
      if (s.start <= now && !this.fired.has(s)) {
        this.fired.add(s)
        started.push(s)
      }
      if (s.end <= now) {
        ended.push(s)
        this.fired.delete(s)
      } else this.queue[keep++] = s
    }
    this.queue.length = keep
    return { started, ended }
  }

  /** The beats playing at `now`, each with how far through it is (0 to 1). */
  playing(now: number): { readonly beat: B; readonly k: number; readonly start: number }[] {
    const out: { beat: B; k: number; start: number }[] = []
    for (const s of this.queue) {
      if (s.start > now || s.end <= now) continue
      out.push({ beat: s.beat, k: s.end > s.start ? (now - s.start) / (s.end - s.start) : 1, start: s.start })
    }
    return out
  }

  clear(): void {
    this.queue.length = 0
    this.fired.clear()
    this.end = -Infinity
  }
}
