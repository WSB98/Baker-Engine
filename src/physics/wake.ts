/**
 * A hull's wake from the path it has sailed: Kelvin's ship waves, the churned water behind the stern,
 * both bending with every turn the hull made and fading with age.
 *
 * `WakeTrail` keeps a hull's recent moments (time, where its bow was, its heading and its speed), one
 * every `every` seconds for `life` seconds, plus the moment now. Each moment leaves water that goes on
 * moving after the hull has left it: the Kelvin cusp waves made there travel at their group velocity,
 * half the phase speed of waves running at 35.26 degrees to the course, which works out to a third of
 * the hull's speed then forward along its heading then, and `sqrt(2) / 6` (0.2357) of it out to each
 * side (`CUSP`). On a straight course that puts the arms at the Kelvin angle, 19.47 degrees off the
 * course (tan 0.3536) from the bow; on a curved one each arm is the line through where each moment's
 * cusps have got to, so a turn bends it; and a hull that slows or stops leaves its old arms spreading
 * and fading where they were rather than folding them up behind it.
 *
 * `wakeStrips` turns trails into ribbons for a renderer to draw into a field the water reads
 * (`world/wake-field.ts`): a strip along each arm, one filling the V between them, and one along the
 * bow's path for the churned water, each vertex carrying its signed distance across the strip and the
 * age, speed and distance along the path of the water there. What that looks like is the game's
 * shader.
 *
 * Pure: plain numbers in and out, no Three, no clock. Deterministic for the same records.
 */

/** tan of the Kelvin angle (19.47 degrees, asin 1/3): how far the arms lie out for each unit astern of the bow on a straight course. */
export const KELVIN = Math.SQRT2 / 4

/**
 * Where a moment's cusp waves have got to, as shares of the hull's speed then times their age: forward
 * along its heading then, and out to either side. The group velocity of the waves standing in the
 * cusp, 35.26 degrees to the course: half their phase speed `U cos 35.26`, so `U / 2 * cos^2` forward
 * (1/3) and `U / 2 * cos * sin` out (sqrt(2) / 6). Out over astern of the bow is then
 * `(sqrt(2) / 6) / (1 - 1/3)`, `KELVIN`.
 */
export const CUSP = { ahead: 1 / 3, out: Math.SQRT2 / 6 } as const

export interface WakeOptions {
  /** Seconds between the moments kept. */
  readonly every: number
  /** Seconds a moment is kept: the wake's length, in time. */
  readonly life: number
  /** A hull slower than this, world units a second, makes no wake and keeps no moments. Default 0.001. */
  readonly still?: number
  /** A move further than this between two records, world units, starts the trail again: the hull was placed anew. Default Infinity. */
  readonly jump?: number
}

/** One moment of a trail: stage seconds, where the bow was (world x, z), its heading (radians about y, 0 toward +z) and speed (world units a second). */
export interface WakeMoment {
  t: number
  x: number
  z: number
  heading: number
  speed: number
}

/** Numbers a moment takes in the ring. */
const FIELDS = 5

/**
 * A hull's recent path. `record` it once a frame (or a step) with where its bow is now; the moment now
 * is always the trail's first, and earlier ones are kept every `every` seconds while the hull moves.
 */
export class WakeTrail {
  /** The most moments it holds, the moment now among them. */
  readonly most: number
  private readonly every: number
  private readonly life: number
  private readonly still: number
  private readonly jump: number
  /** Kept moments, oldest first, in a ring. */
  private readonly ring: Float64Array
  private first = 0
  private kept = 0
  /** The moment now. */
  private readonly head: WakeMoment = { t: 0, x: 0, z: 0, heading: 0, speed: 0 }
  private hasHead = false

  constructor(options: WakeOptions) {
    if (!(options.every > 0) || !(options.life > 0)) throw new Error('A wake trail needs every and life above 0.')
    this.every = options.every
    this.life = options.life
    this.still = options.still ?? 0.001
    this.jump = options.jump ?? Infinity
    this.most = Math.ceil(options.life / options.every) + 2
    this.ring = new Float64Array((this.most - 1) * FIELDS)
  }

  /** Moments held, the moment now among them. */
  get size(): number {
    return this.hasHead ? this.kept + 1 : 0
  }

  /** Forgets everything. */
  clear(): void {
    this.first = 0
    this.kept = 0
    this.hasHead = false
  }

  /**
   * Where the hull's bow is at stage time `t`. A clock gone back, or a move past `jump`, starts the
   * trail again; a frozen clock (the same `t`) only updates the moment now.
   */
  record(t: number, x: number, z: number, heading: number, speed: number): void {
    const h = this.head
    if (this.hasHead && (t < h.t || Math.hypot(x - h.x, z - h.z) > this.jump)) this.clear()
    if (this.hasHead && t > h.t) {
      // The moment now becomes a kept one once it is `every` past the last kept, while the hull moves.
      const last = this.kept > 0 ? this.ring[this.slot(this.kept - 1)]! : -Infinity
      if (h.t - last >= this.every && h.speed > this.still) this.push(h)
    }
    // Moments past their life go; the ring's oldest first.
    while (this.kept > 0 && t - this.ring[this.slot(0)]! > this.life) {
      this.first = (this.first + 1) % (this.most - 1)
      this.kept--
    }
    h.t = t
    h.x = x
    h.z = z
    h.heading = heading
    h.speed = Math.max(0, speed)
    this.hasHead = true
  }

  /** Moment `i`, newest first (0 is the moment now), into `out`. */
  at(i: number, out: WakeMoment): WakeMoment {
    if (i < 0 || i >= this.size) throw new RangeError(`No moment ${i} in a trail of ${this.size}.`)
    if (i === 0) {
      const h = this.head
      out.t = h.t
      out.x = h.x
      out.z = h.z
      out.heading = h.heading
      out.speed = h.speed
      return out
    }
    const k = this.slot(this.kept - i)
    out.t = this.ring[k]!
    out.x = this.ring[k + 1]!
    out.z = this.ring[k + 2]!
    out.heading = this.ring[k + 3]!
    out.speed = this.ring[k + 4]!
    return out
  }

  /** Whether any of it still makes a wake at stage time `t`: the hull moving now, or a kept moment younger than `life`. */
  alive(t: number): boolean {
    if (!this.hasHead) return false
    if (this.head.speed > this.still) return true
    return this.kept > 0 && t - this.ring[this.slot(this.kept - 1)]! <= this.life
  }

  /** The ring offset of kept moment `k`, 0 the oldest. */
  private slot(k: number): number {
    return ((this.first + k) % (this.most - 1)) * FIELDS
  }

  private push(m: WakeMoment): void {
    if (this.kept === this.most - 1) {
      this.first = (this.first + 1) % (this.most - 1)
      this.kept--
    }
    const k = this.slot(this.kept)
    this.ring[k] = m.t
    this.ring[k + 1] = m.x
    this.ring[k + 2] = m.z
    this.ring[k + 3] = m.heading
    this.ring[k + 4] = m.speed
    this.kept++
  }
}

/**
 * Where a moment's cusp has got to by stage time `t`, on its `side` (1 the hull's right, -1 its left;
 * right is +x at heading 0), starting `beam` out from the bow (the hull's half beam there, say): world
 * x and z into `out`.
 */
export function cuspOf(m: WakeMoment, side: 1 | -1, beam: number, t: number, out: { x: number; z: number }): { x: number; z: number } {
  const run = m.speed * Math.max(0, t - m.t)
  const s = Math.sin(m.heading)
  const c = Math.cos(m.heading)
  const out_ = side * (CUSP.out * run + beam)
  out.x = m.x + s * CUSP.ahead * run + c * out_
  out.z = m.z + c * CUSP.ahead * run - s * out_
  return out
}

/** The strips `wakeStrips` lays, as each vertex names its own (`position`'s y). */
export const STRIP = { arm: 0, fill: 1, churn: 2 } as const

/**
 * How wide the strips are, world units, as the game's shader needs room: an arm's half-width at the
 * bow and its growth for each unit astern of the bow on a straight course (two thirds of the run since
 * the water was made); the churned track's half-width at the stern, its growth for each unit along the
 * path past the stern and for each second of age.
 */
export interface WakeStyle {
  readonly arm: readonly [atBow: number, perAstern: number]
  readonly churn: readonly [atStern: number, perAlong: number, perSecond: number]
}

/** A trail to lay, and the hull's numbers it needs. */
export interface WakeRow {
  readonly trail: WakeTrail
  /** How far out from the bow the arms start, world units: part of the hull's half beam, say. */
  readonly beam: number
  /** Half the hull's length and half its beam, world units, handed to every vertex (`b.zw`) for the game's shader. */
  readonly hull: readonly [halfLength: number, halfBeam: number]
  /** Take every `stride`th kept moment (default 1): fewer, longer segments; the moment now and the oldest always. */
  readonly stride?: number
}

/** Where `wakeStrips` writes, sized by `wakeBuffers`. */
export interface WakeBuffers {
  /** x, kind (`STRIP`), z: a vertex's place on the water. */
  readonly position: Float32Array
  /** Across the strip (an arm's: world units from its line, outward positive; the fill's and churn's: -1 to 1 edge to edge), age (s), speed when made, distance along the path from the bow now. */
  readonly a: Float32Array
  /** A direction on the water (an arm's: outward from it; the fill's and churn's: the course), then the hull's half length and half beam. */
  readonly b: Float32Array
  readonly index: Uint16Array
}

/** Vertices a moment lays: two for each of the four strips (two arms, the fill, the churn). */
const PER_MOMENT = 8

/** Buffers for `rows` trails of up to `most` moments each. */
export function wakeBuffers(rows: number, most: number): WakeBuffers {
  const vertices = rows * most * PER_MOMENT
  if (vertices > 65536) throw new RangeError(`${vertices} wake vertices are past a 16-bit index.`)
  return { position: new Float32Array(vertices * 3), a: new Float32Array(vertices * 4), b: new Float32Array(vertices * 4), index: new Uint16Array(rows * (most - 1) * 4 * 6) }
}

/** Scratch for one trail's points while laying it. */
let scratch = new Float64Array(0)
const POINT = 16
/** The strips each trail lays: the offset of their line in a moment's point, side, kind, whether `b` is the normal. */
const STRIPS = [
  [7, 1, STRIP.arm, true],
  [9, -1, STRIP.arm, true],
  [0, 1, STRIP.fill, false],
  [0, 1, STRIP.churn, false],
] as const

/**
 * Lays `rows` as strips into `out` at stage time `t`, up to `most` moments of each: along each arm
 * (through each moment's cusps, `cuspOf`), across the V between them, and along the bow's path, each a
 * pair of vertices a moment joined by quads to the next. A strip's sides lie along the line's normal at
 * each moment, averaged across a bend, so a curving strip has no gaps or overlaps at its joints.
 * Returns the vertices, indices and rows written; rows past what `out` holds are left out, and so are
 * trails of fewer than two moments.
 */
export function wakeStrips(rows: readonly WakeRow[], t: number, style: WakeStyle, out: WakeBuffers, most: number): { readonly vertices: number; readonly indices: number; readonly rows: number } {
  const room = Math.floor(out.position.length / 3 / (most * PER_MOMENT))
  if (scratch.length < most * POINT) scratch = new Float64Array(most * POINT)
  const p = scratch
  const m: WakeMoment = { t: 0, x: 0, z: 0, heading: 0, speed: 0 }
  let v = 0
  let ix = 0
  let laid = 0
  for (const row of rows) {
    if (laid >= room) break
    const { trail, beam } = row
    const [hl, hb] = row.hull
    const stride = Math.max(1, Math.floor(row.stride ?? 1))
    // Each moment: bow x, z, forward x, z, age, speed, along, right cusp x, z, left cusp x, z, astern.
    let n = 0
    let along = 0
    for (let i = 0; i < trail.size && n < most; i++) {
      if (i > 0 && i % stride !== 0 && i !== trail.size - 1) continue
      trail.at(i, m)
      const k = n * POINT
      if (n > 0) {
        const dx = m.x - p[k - POINT]!
        const dz = m.z - p[k - POINT + 1]!
        along += Math.sqrt(dx * dx + dz * dz)
      }
      const age = Math.max(0, t - m.t)
      const s = Math.sin(m.heading)
      const c = Math.cos(m.heading)
      p[k] = m.x
      p[k + 1] = m.z
      p[k + 2] = s
      p[k + 3] = c
      p[k + 4] = age
      p[k + 5] = m.speed
      p[k + 6] = along
      // The cusps, as `cuspOf` places them (inlined: this runs for every moment of every trail a frame).
      const run = m.speed * age
      const ahead = CUSP.ahead * run
      const aside = CUSP.out * run + beam
      p[k + 7] = m.x + s * ahead + c * aside
      p[k + 8] = m.z + c * ahead - s * aside
      p[k + 9] = m.x + s * ahead - c * aside
      p[k + 10] = m.z + c * ahead + s * aside
      p[k + 11] = (2 / 3) * run
      n++
    }
    if (n < 2) continue
    const base = v
    /**
     * A strip's two vertices at each moment, either side of the line through the points at `off` (0 the
     * bow, 7 the right cusp, 9 the left), along the line's normal turned toward the hull's `side`.
     */
    const lay = (off: number, side: number, kind: number, dirIsNormal: boolean) => {
      for (let j = 0; j < n; j++) {
        const k = j * POINT
        // The line's direction here: the mean of the segments either side (from older to newer).
        const prev = Math.min(n - 1, j + 1) * POINT
        const next = Math.max(0, j - 1) * POINT
        let tx = p[next + off]! - p[prev + off]!
        let tz = p[next + off + 1]! - p[prev + off + 1]!
        let len = Math.sqrt(tx * tx + tz * tz)
        // A line with no length here (a hull at rest): the course.
        if (len < 1e-9) {
          tx = p[k + 2]!
          tz = p[k + 3]!
          len = 1
        }
        // The normal turned toward the hull's `side` (its right is (cos, -sin) of the heading).
        let nx = tz / len
        let nz = -tx / len
        if (nx * p[k + 3]! - nz * p[k + 2]! < 0 === side > 0) {
          nx = -nx
          nz = -nz
        }
        const half = kind === STRIP.arm ? style.arm[0] + style.arm[1] * p[k + 11]! : kind === STRIP.churn ? style.churn[0] + style.churn[1] * Math.max(0, p[k + 6]! - 2 * hl) + style.churn[2] * p[k + 4]! : 1
        // On the inside of a bend the strip is held narrower than the bend's radius there, or its edge
        // would cross the next joint's and the strip fold over. Where the line kinks by more than 60
        // degrees (the inner arm where a turn began: the cusps made before it and during it run apart)
        // both sides are held, so the strip pinches there rather than folds.
        let inner = 0
        let limit = Infinity
        let kink = false
        if (j > 0 && j < n - 1) {
          const ax = p[k + off]! - p[prev + off]!
          const az = p[k + off + 1]! - p[prev + off + 1]!
          const bx = p[next + off]! - p[k + off]!
          const bz = p[next + off + 1]! - p[k + off + 1]!
          const la = Math.sqrt(ax * ax + az * az)
          const lb = Math.sqrt(bx * bx + bz * bz)
          if (la > 1e-9 && lb > 1e-9) {
            // The turn between the segments, without trigonometry: tan(turn / 2) is |cross| / (la lb + dot),
            // and the turn is past 60 degrees where its cosine, dot / (la lb), is under a half.
            const cross = ax * bz - az * bx
            const dot = ax * bx + az * bz
            const tanHalf = Math.abs(cross) / Math.max(la * lb + dot, 1e-12)
            // The bend's inside: where the newer segment turns, against the older.
            inner = Math.sign((bx / lb - ax / la) * nx + (bz / lb - az / la) * nz)
            limit = (0.5 * Math.min(la, lb)) / Math.max(tanHalf, 1e-9)
            kink = dot < 0.5 * la * lb
          }
        }
        for (let s = -1; s <= 1; s += 2) {
          const w = kind === STRIP.fill ? half : s === inner || kink ? Math.min(half, limit) : half
          const q = v * 3
          const a = v * 4
          const cx = p[k + off]!
          const cz = p[k + off + 1]!
          if (kind === STRIP.fill) {
            // The fill runs from the left cusp (s -1) to the right (s 1).
            out.position[q] = s < 0 ? p[k + 9]! : p[k + 7]!
            out.position[q + 2] = s < 0 ? p[k + 10]! : p[k + 8]!
          } else {
            out.position[q] = cx + nx * w * s
            out.position[q + 2] = cz + nz * w * s
          }
          out.position[q + 1] = kind
          // Across: an arm's in world units; the churn's as a share of its full half-width, so a side held
          // narrower still reads its true distance.
          out.a[a] = kind === STRIP.arm ? w * s : kind === STRIP.churn ? (w / half) * s : s
          out.a[a + 1] = p[k + 4]!
          out.a[a + 2] = p[k + 5]!
          out.a[a + 3] = p[k + 6]!
          out.b[a] = dirIsNormal ? nx : p[k + 2]!
          out.b[a + 1] = dirIsNormal ? nz : p[k + 3]!
          out.b[a + 2] = hl
          out.b[a + 3] = hb
          v++
        }
      }
    }
    // Each strip's vertices are a run of 2n: quads between moments j and j + 1.
    for (const [off, side, kind, dirIsNormal] of STRIPS) {
      const start = v
      lay(off, side, kind, dirIsNormal)
      for (let j = 0; j + 1 < n; j++) {
        // Moment j's pair, then moment j + 1's: two triangles.
        const a0 = start + 2 * j
        out.index[ix++] = a0
        out.index[ix++] = a0 + 2
        out.index[ix++] = a0 + 1
        out.index[ix++] = a0 + 1
        out.index[ix++] = a0 + 2
        out.index[ix++] = a0 + 3
      }
    }
    if (v - base !== n * PER_MOMENT) throw new Error('wakeStrips laid the wrong count.')
    laid++
  }
  return { vertices: v, indices: ix, rows: laid }
}
