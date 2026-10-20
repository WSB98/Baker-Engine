/**
 * The presentation clock, in seconds. Everything that animates (tweens, and shaders through the
 * stage's time uniform) reads one of these, never `performance.now()` directly, so freezing it pins
 * every animation at once: deterministic screenshots, pause, scrubbing. Sound is the exception: the
 * mixer schedules on wall time and the audio context's own clock, and keeps playing under a freeze.
 * Game rules never read it; they get time only as intents from their host.
 */
export class FrameClock {
  private frozen: number | null = null

  constructor(private readonly source: () => number = () => performance.now() / 1000) {}

  now(): number {
    return this.frozen ?? this.source()
  }

  /** Pins the clock at `at` seconds; null resumes real time. */
  freeze(at: number | null): void {
    this.frozen = at
  }

  get isFrozen(): boolean {
    return this.frozen !== null
  }
}
