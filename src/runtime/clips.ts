/**
 * Idle clips for a small picture in the page's UI (a ruler's portrait that blinks, glances, now and
 * then sneezes): a scheduler that plays one clip at a time at its own rate, and a flip-book player
 * that steps a strip of frames across a window with the Web Animations API.
 *
 * Why not the Stage or a `FrameClock`: the picture is DOM, not the canvas. Its clips are compositor
 * animations of `transform`, so the page's stage is never woken and an idle map still draws nothing.
 * Between clips nothing animates and no frame is asked for: one timer waits for the next clip.
 */

/** One clip: how long it plays, milliseconds, and how long between plays, seconds (a random pick in the range). */
export interface ClipSpec {
  readonly ms: number
  readonly every: readonly [number, number]
}

/** The timers the scheduler sets, so a test can drive it. */
export interface Timers {
  set(fn: () => void, ms: number): number
  clear(id: number): void
}

export interface IdleOptions<C extends string> {
  /** The clips this picture has; one it lacks (a strip baked without it) is never played. */
  readonly clips: { readonly [K in C]?: ClipSpec }
  /** Plays a clip; the scheduler counts it done after its `ms`. */
  readonly play: (clip: C) => void
  /** May a clip play now? Asked when one is due; a no skips it until its next turn. Defaults to `idleAllowed`. */
  readonly may?: () => boolean
  /** 0 to 1. Defaults to `Math.random`: when an idle plays is presentation, never game state. */
  readonly random?: () => number
  /** Milliseconds. Defaults to `performance.now`. */
  readonly now?: () => number
  readonly timers?: Timers
}

const browserTimers: Timers = {
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => window.clearTimeout(id),
}

/** The page is in view and its reader hasn't asked for less motion. */
export function idleAllowed(): boolean {
  if (typeof document !== 'undefined' && document.hidden) return false
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/**
 * Plays each clip at its own rate, one at a time. A clip due while another plays, or while `may`
 * says no, waits for its next turn rather than queueing, so a picture never plays a backlog after a
 * hidden tab comes back.
 */
export class IdleClips<C extends string> {
  /** The clip playing now, or null. */
  playing: C | null = null
  /** How many clips have played, and for how long in all, milliseconds. */
  played = 0
  playedMs = 0
  private readonly names: readonly C[]
  private readonly due = new Map<C, number>()
  private timer: number | null = null
  private ending: number | null = null
  private running = false
  private readonly random: () => number
  private readonly now: () => number
  private readonly timers: Timers
  private readonly may: () => boolean

  constructor(private readonly o: IdleOptions<C>) {
    this.names = Object.keys(o.clips) as C[]
    this.random = o.random ?? Math.random
    this.now = o.now ?? (() => performance.now())
    this.timers = o.timers ?? browserTimers
    this.may = o.may ?? idleAllowed
  }

  /** Starts the clock on every clip from now. */
  start(): void {
    if (this.running) return
    this.running = true
    const now = this.now()
    for (const c of this.names) this.due.set(c, now + this.wait(c))
    this.arm()
  }

  /** Stops scheduling; a clip playing finishes. */
  stop(): void {
    this.running = false
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = null
  }

  /** Plays a clip now, if none is playing: false if one was, or if the picture has no such clip. */
  play(clip: C): boolean {
    const spec = this.o.clips[clip]
    if (this.playing !== null || !spec) return false
    this.playing = clip
    this.played++
    this.o.play(clip)
    const ms = spec.ms
    this.ending = this.timers.set(() => {
      this.ending = null
      this.playing = null
      this.playedMs += ms
    }, ms)
    return true
  }

  dispose(): void {
    this.stop()
    if (this.ending !== null) this.timers.clear(this.ending)
    this.ending = null
    this.playing = null
  }

  private wait(c: C): number {
    const [lo, hi] = this.o.clips[c]!.every
    return (lo + this.random() * (hi - lo)) * 1000
  }

  /** One timer, for the clip due soonest. */
  private arm(): void {
    if (!this.running || !this.names.length) return
    const next = this.names.reduce((a, c) => (this.due.get(c)! < this.due.get(a)! ? c : a))
    this.timer = this.timers.set(() => {
      this.timer = null
      this.due.set(next, this.now() + this.wait(next))
      if (this.may()) this.play(next)
      this.arm()
    }, Math.max(0, this.due.get(next)! - this.now()))
  }
}

/** Where a clip's frames sit in a strip: its first frame's index and how many it has. */
export interface StripClip {
  readonly from: number
  readonly frames: number
  readonly ms: number
}

/**
 * Steps a strip of equal frames, laid side by side, through one clip and back to frame 0: the strip
 * moves left a frame at a time (`steps()`), so the browser composites it with no layout or paint.
 * `width` is one frame's width in CSS pixels. Returns the animation, or null where the Web Animations
 * API is missing.
 */
export function flipStrip(strip: HTMLElement, clip: StripClip, width: number): Animation | null {
  if (typeof strip.animate !== 'function') return null
  const at = (frame: number) => ({ transform: `translateX(${-frame * width}px)` })
  const last = clip.from + Math.max(0, clip.frames - 1)
  // `jump-none` shows both ends, so n frames are n steps from the first to the last; one frame holds.
  const easing = clip.frames > 1 ? `steps(${clip.frames}, jump-none)` : 'linear'
  return strip.animate([at(clip.from), at(last)], { duration: clip.ms, easing, fill: 'none' })
}
