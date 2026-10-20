/**
 * A fixed-timestep loop for games that simulate continuously (an overworld, real-time combat).
 * Updates always run at the fixed rate whatever the display does; render gets `alpha`, how far
 * into the next tick it is, so motion is drawn at lerp(previous tick, current tick, alpha) and
 * stays smooth at any refresh rate. Turn-based screens don't need it: the stage renders on demand.
 */

import { divisor, RefreshMeter } from './pacing'

export interface StepOptions {
  /** Seconds per update; 1/60 by default. */
  readonly step?: number
  /** Most updates run for one frame, so a stall or a background tab can't spiral. */
  readonly maxCatchUp?: number
}

/** rAF intervals on a 60 Hz display land a hair either side of the step; this close to whole ticks counts as exact. */
const VSYNC_SNAP_MS = 0.3
const EPSILON_MS = 1e-6

/**
 * The accumulator, without the browser: feed it elapsed milliseconds, it says how many updates
 * to run and the render alpha. Pure apart from its own counter, so it is tested in Node.
 */
export class FixedStep {
  readonly stepMs: number
  private readonly maxCatchUp: number
  private accumulator = 0

  constructor({ step = 1 / 60, maxCatchUp = 5 }: StepOptions = {}) {
    this.stepMs = step * 1000
    this.maxCatchUp = maxCatchUp
  }

  advance(elapsedMs: number): { ticks: number; alpha: number } {
    let elapsed = elapsedMs
    // Without the snap, the accumulator alternates 0 and 2 ticks per frame on a 60 Hz display: visible stutter.
    const whole = Math.round(elapsed / this.stepMs)
    if (whole >= 1 && Math.abs(elapsed - whole * this.stepMs) < VSYNC_SNAP_MS) elapsed = whole * this.stepMs
    this.accumulator += Math.min(elapsed, this.stepMs * this.maxCatchUp)
    let ticks = 0
    // The tolerance absorbs float drift: 5 steps of 1000/60 ms summed and subtracted would otherwise count as 4.
    while (this.accumulator >= this.stepMs - EPSILON_MS) {
      this.accumulator = Math.max(0, this.accumulator - this.stepMs)
      ticks++
    }
    return { ticks, alpha: this.accumulator / this.stepMs }
  }
}

/** A visible but unfocused window (the player alt-tabbed) renders this often; nobody is watching closely. */
const UNFOCUSED_FPS = 15

export interface LoopOptions extends StepOptions {
  /** One fixed update; `dt` is the step in seconds. */
  readonly update: (dt: number) => void
  readonly render: (alpha: number) => void
}

/** `FixedStep` on requestAnimationFrame, with an optional render cap and a slower pace while the window is unfocused. */
export class FixedLoop {
  private readonly steps: FixedStep
  private readonly update: (dt: number) => void
  private readonly render: (alpha: number) => void
  private running = false
  private frame = 0
  private last = 0
  private lastRender = 0
  private capFps: number | null = null
  private readonly meter = new RefreshMeter()
  private focused = true
  throttleUnfocused = true

  constructor({ update, render, ...steps }: LoopOptions) {
    this.steps = new FixedStep(steps)
    this.update = update
    this.render = render
  }

  /** Renders at `fps`, as the nearest even fraction of the display's rate (`divisor`); null renders every display frame. Updates are unaffected. */
  setRenderCap(fps: number | null): void {
    this.capFps = fps
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.last = performance.now()
    this.focused = document.hasFocus()
    window.addEventListener('focus', this.onFocus)
    window.addEventListener('blur', this.onBlur)
    this.frame = requestAnimationFrame(this.tick)
  }

  stop(): void {
    this.running = false
    window.removeEventListener('focus', this.onFocus)
    window.removeEventListener('blur', this.onBlur)
    cancelAnimationFrame(this.frame)
  }

  private readonly onFocus = (): void => {
    this.focused = true
  }

  private readonly onBlur = (): void => {
    this.focused = false
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return
    const { ticks, alpha } = this.steps.advance(now - this.last)
    this.last = now
    const dt = this.steps.stepMs / 1000
    for (let i = 0; i < ticks; i++) this.update(dt)

    const period = this.meter.sample(now / 1000) * 1000
    const cap = this.focused || !this.throttleUnfocused ? this.capFps : Math.min(this.capFps ?? UNFOCUSED_FPS, UNFOCUSED_FPS)
    // A whole number of refreshes per render, so every frame lasts the same; half a refresh of slack for timestamp wobble.
    const n = cap === null ? 1 : divisor(1000 / period, cap)
    if (now - this.lastRender >= (n - 0.5) * period) {
      this.render(alpha)
      this.lastRender = now
    }
    this.frame = requestAnimationFrame(this.tick)
  }
}
