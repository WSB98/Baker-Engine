/**
 * Frame profiler: named scope timers and per-frame counters with rolling percentiles. Off by
 * default, and every entry point returns on one boolean check, so instrumented hot paths cost
 * nothing measurable in a release build. With tracing on, scopes also appear in the DevTools
 * Performance panel as a custom track (performance.measure allocates, so never by default).
 */

/** One scope's or counter's summary over the last `WINDOW` frames. */
export interface ProfStat {
  readonly avg: number
  readonly p50: number
  readonly p95: number
  readonly p99: number
  readonly max: number
}

export interface ProfSnapshot {
  readonly frames: number
  /** Wall time between frames, GPU and compositor stalls included. */
  readonly interval: ProfStat
  /** Time inside the `update` and `render` scopes per frame. */
  readonly cpu: ProfStat
  readonly scopes: Readonly<Record<string, ProfStat>>
  readonly counters: Readonly<Record<string, ProfStat>>
  /** Scopes whose p95 is over their budget. */
  readonly over: readonly string[]
}

/** About four seconds at 60 fps. */
const WINDOW = 240
/** Scopes counted as the frame's CPU time. */
const CPU_SCOPES = new Set(['update', 'render'])

class Series {
  readonly buf = new Float64Array(WINDOW)
  n = 0
  i = 0

  push(v: number): void {
    this.buf[this.i] = v
    this.i = (this.i + 1) % WINDOW
    if (this.n < WINDOW) this.n++
  }

  stat(scratch: Float64Array): ProfStat {
    const n = this.n
    if (n === 0) return { avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }
    const s = scratch.subarray(0, n)
    s.set(this.buf.subarray(0, n))
    s.sort()
    let sum = 0
    for (let k = 0; k < n; k++) sum += s[k]!
    const at = (q: number): number => s[Math.min(n - 1, Math.floor(q * n))]!
    return { avg: sum / n, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: s[n - 1]! }
  }
}

interface Slot {
  readonly series: Series
  acc: number
  t0: number
}

export class Profiler {
  private on = false
  private trace = false
  private track = 'Baker'
  private budgets: Readonly<Record<string, number>> = {}
  private readonly slots = new Map<string, Slot>()
  private readonly counters = new Map<string, { series: Series; cur: number }>()
  private readonly interval = new Series()
  private readonly cpu = new Series()
  private readonly scratch = new Float64Array(WINDOW)
  private lastFrame = 0

  get enabled(): boolean {
    return this.on
  }

  setEnabled(on: boolean): void {
    if (on === this.on) return
    this.on = on
    this.lastFrame = 0
    if (!on) {
      this.slots.clear()
      this.counters.clear()
      this.interval.n = this.cpu.n = 0
    }
  }

  /** p95 budgets in ms per frame, by scope; a snapshot lists the scopes over theirs. */
  setBudgets(budgets: Readonly<Record<string, number>>): void {
    this.budgets = budgets
  }

  /** Mirror scopes into the DevTools Performance panel, on a track with this name. */
  setTrace(on: boolean, track = this.track): void {
    this.trace = on
    this.track = track
  }

  /** `?prof` turns profiling on; `?trace` also traces. For a dev page's boot, never an import side effect. */
  fromQuery(search: string): void {
    const q = new URLSearchParams(search)
    if (q.has('trace')) {
      this.setEnabled(true)
      this.setTrace(true)
    } else if (q.has('prof')) this.setEnabled(true)
  }

  begin(scope: string): void {
    if (!this.on) return
    this.slot(scope).t0 = performance.now()
  }

  end(scope: string): void {
    if (!this.on) return
    const s = this.slot(scope)
    const t = performance.now()
    s.acc += t - s.t0
    if (this.trace) {
      performance.measure(scope, { start: s.t0, end: t, detail: { devtools: { dataType: 'track-entry', track: this.track, color: 'primary' } } })
    }
  }

  /** Add to a per-frame counter: draw calls, bakes, cache hits. */
  count(name: string, n = 1): void {
    if (!this.on) return
    const c = this.counters.get(name)
    if (c) c.cur += n
    else this.counters.set(name, { series: new Series(), cur: n })
  }

  /** Close a frame: bank every scope and counter into its window. */
  frame(): void {
    if (!this.on) return
    const now = performance.now()
    if (this.lastFrame > 0) this.interval.push(now - this.lastFrame)
    this.lastFrame = now
    let cpu = 0
    for (const [scope, s] of this.slots) {
      s.series.push(s.acc)
      if (CPU_SCOPES.has(scope)) cpu += s.acc
      s.acc = 0
    }
    this.cpu.push(cpu)
    for (const c of this.counters.values()) {
      c.series.push(c.cur)
      c.cur = 0
    }
  }

  /** Sorts a copy of each window: call it a few times a second for an overlay, never per frame. */
  snapshot(): ProfSnapshot {
    const scopes: Record<string, ProfStat> = {}
    for (const [scope, s] of this.slots) scopes[scope] = s.series.stat(this.scratch)
    const counters: Record<string, ProfStat> = {}
    for (const [name, c] of this.counters) counters[name] = c.series.stat(this.scratch)
    const over = Object.entries(this.budgets)
      .filter(([scope, budget]) => (scopes[scope]?.p95 ?? 0) > budget)
      .map(([scope]) => scope)
    return { frames: this.interval.n, interval: this.interval.stat(this.scratch), cpu: this.cpu.stat(this.scratch), scopes, counters, over }
  }

  private slot(scope: string): Slot {
    let s = this.slots.get(scope)
    if (!s) {
      s = { series: new Series(), acc: 0, t0: 0 }
      this.slots.set(scope, s)
    }
    return s
  }
}

/** One page, one profiler: instrumented code anywhere reports into the same frame. */
export const prof = new Profiler()
