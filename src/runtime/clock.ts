/**
 * The presentation clock, in seconds. Everything that animates (tweens, and shaders through the
 * stage's time uniform) reads one of these, never `performance.now()` directly, so freezing it pins
 * every animation at once: deterministic screenshots, pause, scrubbing. Sound is the exception: the
 * mixer schedules on wall time and the audio context's own clock, and keeps playing under a freeze.
 * Game rules never read it; they get time only as intents from their host.
 */
export class FrameClock {
  private frozen: number | null = null
  private held: number | null = null
  /** The latest time read from the source, so a held frame time never runs backwards past it. */
  private seen = -Infinity

  constructor(private readonly source: () => number = () => performance.now() / 1000) {}

  now(): number {
    if (this.frozen !== null) return this.frozen
    if (this.held !== null) return this.held
    this.seen = this.source()
    return this.seen
  }

  /** Pins the clock at `at` seconds; null resumes real time. */
  freeze(at: number | null): void {
    this.frozen = at
  }

  get isFrozen(): boolean {
    return this.frozen !== null
  }

  /**
   * Holds `now()` at a frame's time (its animation-frame timestamp, in the source's seconds) until the
   * next `hold`: every pose drawn in a frame, and every motion started between frames, reads the
   * instant the display shows rather than whenever its callback happened to run, which wobbles by
   * milliseconds. Never earlier than a time already read. Null goes back to reading the source.
   */
  hold(at: number | null): void {
    this.held = at === null ? null : Math.max(at, this.held ?? this.seen)
  }
}
