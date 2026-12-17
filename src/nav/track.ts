import { datan2, dcos, dsin, stream, wrapAngle } from '../math'

/**
 * A closed race track from a seed: a centre line round a loop, its width, where it rises and falls
 * with the ground, how it banks, a start line on its straightest stretch, checkpoints and a start
 * grid. Game-agnostic: the game says how big, where, over what ground and what to keep off (water,
 * buildings, cliffs), in its own units, and draws the track how it likes.
 *
 * The loop is a ring of control points round a middle, each at its own angle and radius from the
 * seed, the ring stretched one way and turned, through a centripetal Catmull-Rom spline (no cusps or
 * loops between uneven points), resampled at an even spacing. A candidate is refused if a turn is
 * tighter than `minTurn` or the loop comes back within a track's width of itself; of those left, the
 * cheapest under `cost` wins. Every attempt draws from its own seeded stream, so a track never
 * changes because another attempt was added or refused.
 *
 * Directions: a heading is radians, 0 facing +z and turning toward +x, as `Route` has it. A track's
 * left at heading h is (cos h, -sin h), toward +x when facing +z with y up. `lateral` is the offset
 * to the left of the centre line; `turn` is the heading's change per unit along it, positive bending
 * left. Deterministic: `dtrig`, arithmetic and `Math.sqrt` only, so a server and every client build
 * the same track from the same seed.
 */

export interface TrackGridOptions {
  /** Slots on the grid. Default 8. */
  readonly slots?: number
  /** Slots a row. Default 2. */
  readonly across?: number
  /** Distance between rows, units. Default the track's width / 2. */
  readonly rowGap?: number
  /** Distance from the start line back to the first row, units. Default `rowGap`. */
  readonly setBack?: number
}

export interface RaceTrackOptions {
  readonly seed: number
  /** The loop's middle. */
  readonly x: number
  readonly z: number
  /** The loop's mean distance from its middle, units. */
  readonly radius: number
  /** The road's full width, units. */
  readonly width: number
  /** Control points round the loop: more is twistier. Default 9. */
  readonly corners?: number
  /** How far a control point's distance strays from the mean, as a share of it: 0 is a circle. Default 0.35. */
  readonly wobble?: number
  /** Most the ring is stretched along one axis (and squeezed along the other, keeping its area). Default 1.6. */
  readonly stretch?: number
  /** Tightest turn allowed, as a radius of the centre line, units. Default 1.5 widths. */
  readonly minTurn?: number
  /** Samples' spacing along the centre line, units. Default a quarter of the width. */
  readonly step?: number
  /** Checkpoints a lap, the start line the first. Default 8. */
  readonly checkpoints?: number
  /** The ground's height. Default flat at 0. */
  readonly height?: (x: number, z: number) => number
  /** How bad a point is to race over (water, a wall, a steep side), 0 for fine. Default 0 everywhere. */
  readonly cost?: (x: number, z: number) => number
  /** Loops tried; the cheapest that passes wins. Default 8. */
  readonly attempts?: number
  /** Most banking, radians, reached at `minTurn`. Default 0, flat. */
  readonly bank?: number
  /** The height follows the ground smoothed over this distance either side, units. Default the width. */
  readonly smooth?: number
  readonly grid?: TrackGridOptions
}

/** A point on the centre line, filled in place by `RaceTrack.at`. */
export interface TrackPoint {
  x: number
  y: number
  z: number
  heading: number
  turn: number
  bank: number
  /** Rise per unit along the line: + climbing. */
  grade: number
}

/** Where a point is on the track, filled in place by `RaceTrack.nearest`. */
export interface TrackPlace {
  /** Distance along the centre line from the start line, 0 up to `length`. */
  s: number
  /** Offset to the left of the centre line, units. */
  lateral: number
  /** The sample at or before `s`: pass it back as the next search's hint. */
  index: number
}

/** An edge touched, filled in place by `RaceTrack.contact`: how deep, and the way back onto the road (unit, x and z). */
export interface EdgeContact {
  depth: number
  nx: number
  nz: number
}

export interface GridSlot {
  readonly x: number
  readonly z: number
  readonly heading: number
  /** Where it is along the line (just short of `length`: behind the start) and across it. */
  readonly s: number
  readonly lateral: number
}

const TAU = 6.283185307179586
/** Points per spline span before resampling: enough that the resampled spacing is even to well under 1%. */
const DENSE = 24
/** How many of the attempts' wobble is eased back on: a seed that can't find a loop at full wobble gets calmer ones. */
const CALMER = [1, 0.6, 0.35, 0]

export class RaceTrack {
  readonly seed: number
  readonly width: number
  readonly half: number
  /** Samples round the loop, and the spacing between them, units. Sample 0 is on the start line. */
  readonly count: number
  readonly step: number
  readonly length: number
  readonly xs: Float64Array
  readonly zs: Float64Array
  readonly ys: Float64Array
  readonly headings: Float64Array
  readonly turns: Float64Array
  readonly banks: Float64Array
  /** Distances along the line of each checkpoint; the first is the start line, 0. */
  readonly checkpoints: readonly number[]
  readonly grid: readonly GridSlot[]
  /** What the winning loop cost under the game's `cost`, and which attempt it was. */
  readonly cost: number
  readonly attempt: number

  constructor(o: RaceTrackOptions) {
    const width = o.width
    const step0 = o.step ?? width / 4
    const minTurn = o.minTurn ?? width * 1.5
    const attempts = Math.max(1, o.attempts ?? 8)
    const cost = o.cost ?? (() => 0)
    let best: Loop | null = null
    for (const calm of CALMER) {
      for (let a = 0; a < attempts; a++) {
        const loop = candidate(o, a, calm, step0)
        if (!passes(loop, width, minTurn)) continue
        const c = costOf(loop, width, cost)
        if (!best || c < best.cost) best = { ...loop, cost: c, attempt: a }
      }
      if (best) break
    }
    // A plain circle (calm 0) passes whenever the radius allows the tightest turn at all.
    if (!best) throw new Error(`No track fits: radius ${o.radius} is too tight for turns of ${minTurn}`)

    const n = best.xs.length
    this.seed = o.seed
    this.width = width
    this.half = width / 2
    this.count = n
    this.step = best.step
    this.length = n * best.step
    this.cost = best.cost
    this.attempt = best.attempt
    const turns = turnsOf(best.xs, best.zs, best.step)
    const start = straightest(turns, best.step, width)
    const roll = (a: Float64Array): Float64Array => {
      const out = new Float64Array(n)
      for (let i = 0; i < n; i++) out[i] = a[(i + start) % n]!
      return out
    }
    this.xs = roll(best.xs)
    this.zs = roll(best.zs)
    this.turns = roll(turns)
    this.headings = headingsOf(this.xs, this.zs)
    this.ys = heightsOf(this.xs, this.zs, best.step, o.height ?? (() => 0), o.smooth ?? width)
    const bankMax = o.bank ?? 0
    this.banks = new Float64Array(n)
    for (let i = 0; i < n; i++) this.banks[i] = bankMax * clamp(this.turns[i]! * minTurn, -1, 1)
    const k = Math.max(1, o.checkpoints ?? 8)
    this.checkpoints = Array.from({ length: k }, (_, i) => (i * this.length) / k)
    this.grid = this.gridOf(o.grid ?? {})
  }

  /** `s` into 0 up to `length`, whatever laps it has gone round or back. */
  wrap(s: number): number {
    return s - this.length * Math.floor(s / this.length)
  }

  /** The centre line at distance `s` (any distance: it wraps), linear between samples. */
  at(s: number, out: TrackPoint = emptyPoint()): TrackPoint {
    const u = this.wrap(s) / this.step
    const i = Math.floor(u) % this.count
    const j = (i + 1) % this.count
    const f = u - Math.floor(u)
    out.x = this.xs[i]! + (this.xs[j]! - this.xs[i]!) * f
    out.z = this.zs[i]! + (this.zs[j]! - this.zs[i]!) * f
    out.y = this.ys[i]! + (this.ys[j]! - this.ys[i]!) * f
    out.heading = this.headings[i]! + wrapAngle(this.headings[j]! - this.headings[i]!) * f
    out.turn = this.turns[i]! + (this.turns[j]! - this.turns[i]!) * f
    out.bank = this.banks[i]! + (this.banks[j]! - this.banks[i]!) * f
    out.grade = (this.ys[j]! - this.ys[i]!) / this.step
    return out
  }

  /** A point `lateral` to the left of the centre line at `s`, on the line's height. */
  offset(s: number, lateral: number, out: TrackPoint = emptyPoint()): TrackPoint {
    this.at(s, out)
    out.x += dcos(out.heading) * lateral
    out.z -= dsin(out.heading) * lateral
    return out
  }

  /**
   * Where (x, z) is on the track: the nearest point of the centre line, and how far left of it.
   * With a `hint` (the last answer's `index`) only the samples within `reach` units of it are
   * searched, which is what a racer moving each step needs; without one, all of them. A body that
   * moved further than `reach` since the hint (a reset, a teleport, a long step) is not in the window,
   * and the window's nearest sample is then at its edge, or across the loop's infield more than a
   * road's width away: either way it searches them all. Until 2026-12-17 it answered from the window,
   * and `contact` found an edge that wasn't there.
   */
  nearest(x: number, z: number, out: TrackPlace = emptyPlace(), hint = -1, reach = this.width * 4): TrackPlace {
    const n = this.count
    let bestI = 0
    let bestK = 0
    let bestD = Infinity
    const span = hint < 0 ? n : Math.min(n, 2 * Math.ceil(reach / this.step) + 1)
    const first = hint < 0 ? 0 : hint - (span >> 1)
    for (let k = 0; k < span; k++) {
      const i = (((first + k) % n) + n) % n
      const dx = x - this.xs[i]!
      const dz = z - this.zs[i]!
      const d = dx * dx + dz * dz
      if (d < bestD) {
        bestD = d
        bestI = i
        bestK = k
      }
    }
    if (span < n && (bestK === 0 || bestK === span - 1 || bestD > this.width * this.width)) return this.nearest(x, z, out, -1)
    // Onto whichever of the two spans either side of the nearest sample is nearer.
    let s = 0
    let lateral = 0
    let index = bestI
    bestD = Infinity
    for (const i of [(bestI - 1 + n) % n, bestI]) {
      const j = (i + 1) % n
      const ex = this.xs[j]! - this.xs[i]!
      const ez = this.zs[j]! - this.zs[i]!
      const len2 = ex * ex + ez * ez
      const t = clamp(((x - this.xs[i]!) * ex + (z - this.zs[i]!) * ez) / len2, 0, 1)
      const px = this.xs[i]! + ex * t
      const pz = this.zs[i]! + ez * t
      const d = (x - px) * (x - px) + (z - pz) * (z - pz)
      if (d < bestD) {
        bestD = d
        index = i
        s = (i + t) * this.step
        // Left of the span is (ez, -ex) normalised: (cos h, -sin h) for h along it.
        lateral = ((x - px) * ez - (z - pz) * ex) / Math.sqrt(len2)
      }
    }
    out.s = this.wrap(s)
    out.lateral = lateral
    out.index = index
    return out
  }

  /**
   * Whether a round body of `radius` at (x, z) is over either edge of the road, and if so how deep
   * and which way is back: the walls a vehicle slides along (`physics` `stepVehicle`'s ground).
   */
  contact(x: number, z: number, radius: number, out: EdgeContact, place: TrackPlace = emptyPlace(), hint = -1): boolean {
    this.nearest(x, z, place, hint)
    const over = Math.abs(place.lateral) + radius - this.half
    if (over <= 0) return false
    const h = this.headingAt(place.s)
    const side = place.lateral > 0 ? -1 : 1
    out.depth = over
    out.nx = dcos(h) * side
    out.nz = -dsin(h) * side
    return true
  }

  /** The centre line's heading at `s`. */
  headingAt(s: number): number {
    const u = this.wrap(s) / this.step
    const i = Math.floor(u) % this.count
    const j = (i + 1) % this.count
    return this.headings[i]! + wrapAngle(this.headings[j]! - this.headings[i]!) * (u - Math.floor(u))
  }

  /** How far from `from` forward to `to` along the loop, -length / 2 up to length / 2: + is ahead. */
  ahead(from: number, to: number): number {
    const d = this.wrap(to - from)
    return d > this.length / 2 ? d - this.length : d
  }

  private gridOf(g: TrackGridOptions): GridSlot[] {
    const slots = g.slots ?? 8
    const across = Math.max(1, g.across ?? 2)
    const gap = g.rowGap ?? this.width / 2
    const back = g.setBack ?? gap
    const lane = this.width / across
    const p = emptyPoint()
    return Array.from({ length: slots }, (_, k) => {
      const row = Math.floor(k / across)
      const col = k % across
      // Staggered: each slot a little behind the one beside it, so the start isn't a wall of noses.
      const s = this.wrap(-(back + row * gap + (col * gap) / across))
      const lateral = (col - (across - 1) / 2) * lane * (row % 2 === 0 ? 1 : -1)
      this.offset(s, lateral, p)
      return { x: p.x, z: p.z, heading: p.heading, s, lateral }
    })
  }
}

export const emptyPoint = (): TrackPoint => ({ x: 0, y: 0, z: 0, heading: 0, turn: 0, bank: 0, grade: 0 })
export const emptyPlace = (): TrackPlace => ({ s: 0, lateral: 0, index: -1 })
export const emptyContact = (): EdgeContact => ({ depth: 0, nx: 0, nz: 0 })

interface Loop {
  readonly xs: Float64Array
  readonly zs: Float64Array
  readonly step: number
  readonly cost: number
  readonly attempt: number
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

/** One attempt's loop, evenly resampled. Its own stream: `seed` and the attempt, and the calm. */
function candidate(o: RaceTrackOptions, attempt: number, calm: number, step: number): Loop {
  const rand = stream((o.seed * 0x9e3779b1 + attempt * 0x85ebca6b + Math.round(calm * 100) * 0xc2b2ae35) >>> 0)
  const corners = Math.max(4, o.corners ?? 9)
  const wobble = (o.wobble ?? 0.35) * calm
  const stretch = 1 + ((o.stretch ?? 1.6) - 1) * rand() * (calm > 0 ? 1 : 0)
  const axis = rand() * TAU
  const clockwise = rand() < 0.5
  const sx = Math.sqrt(stretch)
  const ca = dcos(axis)
  const sa = dsin(axis)
  const px: number[] = []
  const pz: number[] = []
  for (let k = 0; k < corners; k++) {
    const angle = ((k + (rand() - 0.5) * 0.5 * calm) / corners) * TAU * (clockwise ? -1 : 1)
    const r = o.radius * (1 + wobble * (2 * rand() - 1))
    // Out from the middle, stretched along `axis` and squeezed across it.
    const u = dsin(angle) * r
    const v = dcos(angle) * r
    const a = (u * ca + v * sa) * sx
    const b = (-u * sa + v * ca) / sx
    px.push(o.x + a * ca - b * sa)
    pz.push(o.z + a * sa + b * ca)
  }
  return resample(spline(px, pz), step)
}

/** A closed centripetal Catmull-Rom spline through the points, `DENSE` points a span. */
function spline(px: readonly number[], pz: readonly number[]): { xs: number[]; zs: number[] } {
  const n = px.length
  const xs: number[] = []
  const zs: number[] = []
  const knot = (i: number, j: number): number => {
    const dx = px[j]! - px[i]!
    const dz = pz[j]! - pz[i]!
    return Math.sqrt(Math.sqrt(dx * dx + dz * dz)) || 1e-6
  }
  for (let k = 0; k < n; k++) {
    const i0 = (k - 1 + n) % n
    const i1 = k
    const i2 = (k + 1) % n
    const i3 = (k + 2) % n
    const t0 = 0
    const t1 = t0 + knot(i0, i1)
    const t2 = t1 + knot(i1, i2)
    const t3 = t2 + knot(i2, i3)
    for (let m = 0; m < DENSE; m++) {
      const t = t1 + ((t2 - t1) * m) / DENSE
      // Barry and Goldman's pyramid: three blends, then two, then one.
      const lerp = (ta: number, tb: number, pa: number, pb: number): number => ((tb - t) / (tb - ta)) * pa + ((t - ta) / (tb - ta)) * pb
      const at = (p: readonly number[]): number => {
        const a1 = lerp(t0, t1, p[i0]!, p[i1]!)
        const a2 = lerp(t1, t2, p[i1]!, p[i2]!)
        const a3 = lerp(t2, t3, p[i2]!, p[i3]!)
        return lerp(t1, t2, lerp(t0, t2, a1, a2), lerp(t1, t3, a2, a3))
      }
      xs.push(at(px))
      zs.push(at(pz))
    }
  }
  return { xs, zs }
}

/** A closed polyline resampled at an even spacing as near `step` as divides its length. */
function resample({ xs, zs }: { xs: number[]; zs: number[] }, step: number): Loop {
  const n = xs.length
  const marks = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    marks[i + 1] = marks[i]! + Math.sqrt((xs[j]! - xs[i]!) ** 2 + (zs[j]! - zs[i]!) ** 2)
  }
  const length = marks[n]!
  const count = Math.max(8, Math.round(length / step))
  const even = length / count
  const ox = new Float64Array(count)
  const oz = new Float64Array(count)
  let seg = 0
  for (let k = 0; k < count; k++) {
    const s = k * even
    while (marks[seg + 1]! < s) seg++
    const j = (seg + 1) % n
    const f = (s - marks[seg]!) / (marks[seg + 1]! - marks[seg]! || 1)
    ox[k] = xs[seg]! + (xs[j]! - xs[seg]!) * f
    oz[k] = zs[seg]! + (zs[j]! - zs[seg]!) * f
  }
  return { xs: ox, zs: oz, step: even, cost: 0, attempt: 0 }
}

function headingsOf(xs: Float64Array, zs: Float64Array): Float64Array {
  const n = xs.length
  const h = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n
    const b = (i + 1) % n
    h[i] = datan2(xs[b]! - xs[a]!, zs[b]! - zs[a]!)
  }
  return h
}

/** The heading's change per unit along the line, over two samples either side so a kink doesn't spike it. */
function turnsOf(xs: Float64Array, zs: Float64Array, step: number): Float64Array {
  const h = headingsOf(xs, zs)
  const n = h.length
  const t = new Float64Array(n)
  for (let i = 0; i < n; i++) t[i] = wrapAngle(h[(i + 2) % n]! - h[(i - 2 + n) % n]!) / (4 * step)
  return t
}

/** No turn tighter than `minTurn`, and no part of the loop within a width and a half of another. */
function passes(loop: Loop, width: number, minTurn: number): boolean {
  const turns = turnsOf(loop.xs, loop.zs, loop.step)
  for (const t of turns) if (Math.abs(t) * minTurn > 1) return false
  const n = loop.xs.length
  const near = (width * 1.5) ** 2
  // Two samples count as different parts of the loop when the way round between them is longer than
  // the way across can bend in: a half turn at `minTurn` either side.
  const apart = Math.ceil((Math.PI * minTurn + width * 2) / loop.step)
  for (let i = 0; i < n; i++) {
    for (let j = i + apart; j < n; j++) {
      if (n - (j - i) < apart) break
      const dx = loop.xs[i]! - loop.xs[j]!
      const dz = loop.zs[i]! - loop.zs[j]!
      if (dx * dx + dz * dz < near) return false
    }
  }
  return true
}

/** What a loop costs: the game's cost at the centre and both edges of every sample, by distance. */
function costOf(loop: Loop, width: number, cost: (x: number, z: number) => number): number {
  const headings = headingsOf(loop.xs, loop.zs)
  let total = 0
  for (let i = 0; i < loop.xs.length; i++) {
    const x = loop.xs[i]!
    const z = loop.zs[i]!
    const lx = dcos(headings[i]!) * width * 0.5
    const lz = -dsin(headings[i]!) * width * 0.5
    total += (cost(x, z) + cost(x + lx, z + lz) + cost(x - lx, z - lz)) * loop.step
  }
  return total
}

/**
 * The sample to start from: the end of the straightest stretch, where the grid behind it lines up on
 * a straight and the field has a run to the first turn. Scored over two widths ahead and six behind.
 */
function straightest(turns: Float64Array, step: number, width: number): number {
  const n = turns.length
  const behind = Math.min(n >> 1, Math.ceil((6 * width) / step))
  const ahead = Math.min(n >> 2, Math.ceil((2 * width) / step))
  let best = 0
  let bestScore = Infinity
  for (let i = 0; i < n; i++) {
    let score = 0
    for (let k = -behind; k <= ahead; k++) score += Math.abs(turns[(i + k + n) % n]!)
    if (score < bestScore - 1e-12) [bestScore, best] = [score, i]
  }
  return best
}

/** The ground's height along the line, averaged over `smooth` either side so the road doesn't follow every bump. */
function heightsOf(xs: Float64Array, zs: Float64Array, step: number, height: (x: number, z: number) => number, smooth: number): Float64Array {
  const n = xs.length
  const raw = new Float64Array(n)
  for (let i = 0; i < n; i++) raw[i] = height(xs[i]!, zs[i]!)
  const k = Math.max(0, Math.min(n >> 1, Math.round(smooth / step)))
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let d = -k; d <= k; d++) sum += raw[(i + d + n) % n]!
    out[i] = sum / (2 * k + 1)
  }
  return out
}
