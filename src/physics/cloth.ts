/**
 * Capes as small lattices of points, stepped on the game's fixed step (research note
 * `2026-12-15-cloth-and-customization.md`, 3.4; `docs/modules/physics.md`, "Cloth"). Each cape is 4
 * strands of 4 points, the top row pinned at the shoulders, in its figure's own frame (metres of the
 * reference body, before its heading and scale), so the numbers stay small and the cast's shader
 * poses the cloth with the body.
 *
 * Position-based Verlet, as in Jakobsen's "Advanced Character Physics" (GDC 2001): positions and last
 * positions, then links, collisions and tethers projected. A step is two substeps of one projection
 * each, which beats more iterations for the same cost (Macklin and others, "Small Steps in Physics
 * Simulation", SCA 2019); the tethers keep the strands their length that one pass alone would not.
 * Forces on the free points:
 * - a soft pull back to the cape's hanging shape (it was made hanging, so gravity is in that shape:
 *   the pull is what swings it back, at about 0.9 swings a second, as the closed form in `art/cape.ts`);
 * - drag toward the air moving past the figure (the wind less the figure's own speed, so a walker's
 *   cape trails), more toward the hem;
 * - the figure's own acceleration and turn, as the cape lags them (a stop throws it forward).
 *
 * Collisions here are the back, an upright elliptic cylinder, and the limbs as capsules the caller
 * gives; the shader then keeps each vertex between the points off them too. A cape whose points have
 * all moved under 0.5 mm a step for 0.5 s, on a figure doing nothing new, sleeps until it does.
 *
 * Pure and deterministic: arithmetic and `Math.sqrt` only, so the same inputs give the same cape on
 * any machine (tested in Node).
 */

/** Points across and down a cape's lattice. */
export const LATTICE_ACROSS = 4
export const LATTICE_DOWN = 4
export const LATTICE_POINTS = LATTICE_ACROSS * LATTICE_DOWN

/** How a lattice moves: the numbers its closed-form twin in `art/cape.ts` matches. */
export const CLOTH = {
  /** The pull back to the hanging shape, per second squared: 5.5 radians a second, 0.9 swings. */
  pull: 30,
  /** Drag toward the moving air, per second, at the hem (none at the top, as v^1.5 down the cape). */
  drag: 5,
  /** Velocity kept a substep: the air's drag aside, the cloth's own loss. */
  keep: 0.985,
  /** Substeps a step. */
  substeps: 2,
  /**
   * Passes over the links a substep. With the tethers, one keeps each strand within 1.1% of its
   * length (a link within 3.4%) through a hard stop and a gale; a second takes 15% more time for a
   * link within 2.4%, the strand no closer.
   */
  passes: 1,
  /** Movement a step under which a point counts as still, metres, and the steps of stillness before sleep. */
  still: 0.0005,
  sleep: 15,
} as const

/** What moves a cape for a step, in its figure's frame (x its left, z ahead; metres and seconds). */
export interface ClothForces {
  /** The figure's own acceleration: the cape lags it. */
  ax: number
  az: number
  /** How fast the figure turns, radians a second (left positive): the hem swings out the other way. */
  spin: number
  /** The air moving past the figure: the wind less the figure's own velocity. */
  airX: number
  airZ: number
}

/** What a cape keeps off: the back (from the hips' height to the shoulders') and capsules (the limbs). */
export interface ClothBody {
  /** The back's half-breadth and half-depth, its foot and top, metres. */
  readonly backX: number
  readonly backZ: number
  readonly backBottom: number
  readonly backTop: number
  /** Capsules, 7 numbers each (a x y z, b x y z, radius), `count` of them. */
  readonly capsules: Float32Array
  readonly count: number
}

/** The body's middle line seen from above (z, metres): points are pushed straight out from it (`art/cape.ts`). */
const AXIS_Z = -0.02
/**
 * How far a point stands off a leg or the back, metres, past their own size: half the shader's, which
 * then pushes each vertex the rest of the way. At the shader's 4 cm, a cape thrown onto the back by a
 * hard stop was held 2.3% long between its pinned top and the back.
 */
const MARGIN = 0.02

/**
 * Links: pairs of points by index, two numbers a link. Down each strand, across each row, and
 * skipping one down each strand to resist bending; none between two pinned points. With each, the
 * share of the correction each end takes: none for a pinned point.
 */
const LINK_ENDS: Int32Array = (() => {
  const at = (i: number, j: number) => j * LATTICE_ACROSS + i
  const out: number[] = []
  for (let i = 0; i < LATTICE_ACROSS; i++) for (let j = 0; j + 1 < LATTICE_DOWN; j++) out.push(at(i, j), at(i, j + 1))
  for (let j = 1; j < LATTICE_DOWN; j++) for (let i = 0; i + 1 < LATTICE_ACROSS; i++) out.push(at(i, j), at(i + 1, j))
  for (let i = 0; i < LATTICE_ACROSS; i++) for (let j = 0; j + 2 < LATTICE_DOWN; j++) out.push(at(i, j), at(i, j + 2))
  return Int32Array.from(out)
})()
const LINK_COUNT = LINK_ENDS.length / 2
const pinned = (k: number) => k < LATTICE_ACROSS
const LINK_SHARE: Float64Array = (() => {
  const out = new Float64Array(LINK_ENDS.length)
  for (let l = 0; l < LINK_COUNT; l++) {
    const wa = pinned(LINK_ENDS[l * 2]!) ? 0 : 1
    const wb = pinned(LINK_ENDS[l * 2 + 1]!) ? 0 : 1
    out[l * 2] = wa / (wa + wb)
    out[l * 2 + 1] = wb / (wa + wb)
  }
  return out
})()

/** How far down the cape each row is (0 the pinned top, 1 the hem), and the drag each row takes. */
const ROW_V = Array.from({ length: LATTICE_DOWN }, (_, j) => j / (LATTICE_DOWN - 1))
const ROW_DRAG = ROW_V.map((v) => v * Math.sqrt(v))

/**
 * Many capes' lattices in flat arrays: a slot a cape. Positions in each figure's own frame. Slots are
 * reused; `add` gives one, `remove` frees it.
 */
export class Lattice {
  // Doubles, not floats: each read of a Float32Array converts, and the step is all reads (0.35 ms
  // for 48 capes in floats).
  /** Where each point is, three numbers a point, 16 points a slot. */
  readonly pos: Float64Array
  /** Where each point hangs at rest. */
  readonly rest: Float64Array
  private readonly prev: Float64Array
  private readonly lengths: Float64Array
  /** How far each point may be from its strand's pinned top: the strand's length to it, at rest. */
  private readonly tethers: Float64Array
  private readonly stillFor: Int32Array
  /** The air each cape last met: a change wakes it. */
  private readonly air: Float64Array
  private readonly used: Uint8Array
  private readonly free: number[] = []
  private made = 0

  constructor(readonly capacity: number) {
    const n = capacity * LATTICE_POINTS * 3
    this.pos = new Float64Array(n)
    this.rest = new Float64Array(n)
    this.prev = new Float64Array(n)
    this.lengths = new Float64Array(capacity * LINK_COUNT)
    this.tethers = new Float64Array(capacity * LATTICE_POINTS)
    this.stillFor = new Int32Array(capacity)
    this.air = new Float64Array(capacity * 2)
    this.used = new Uint8Array(capacity)
  }

  /** A slot for a cape hanging at `rest` (16 points, row by row from the top), started at `from` if given (a cape already swinging); null if full. */
  add(rest: ArrayLike<number>, from?: ArrayLike<number>): number | null {
    const slot = this.free.pop() ?? (this.made < this.capacity ? this.made++ : null)
    if (slot === null) return null
    const o = slot * LATTICE_POINTS * 3
    for (let k = 0; k < LATTICE_POINTS * 3; k++) {
      this.rest[o + k] = rest[k]!
      this.pos[o + k] = from ? from[k]! : rest[k]!
      this.prev[o + k] = this.pos[o + k]!
    }
    for (let l = 0; l < LINK_COUNT; l++) {
      const a = LINK_ENDS[l * 2]!
      const b = LINK_ENDS[l * 2 + 1]!
      const dx = rest[a * 3]! - rest[b * 3]!
      const dy = rest[a * 3 + 1]! - rest[b * 3 + 1]!
      const dz = rest[a * 3 + 2]! - rest[b * 3 + 2]!
      this.lengths[slot * LINK_COUNT + l] = Math.sqrt(dx * dx + dy * dy + dz * dz)
    }
    for (let k = 0; k < LATTICE_POINTS; k++) {
      const above = k - LATTICE_ACROSS
      const dx = rest[k * 3]! - (above >= 0 ? rest[above * 3]! : rest[k * 3]!)
      const dy = rest[k * 3 + 1]! - (above >= 0 ? rest[above * 3 + 1]! : rest[k * 3 + 1]!)
      const dz = rest[k * 3 + 2]! - (above >= 0 ? rest[above * 3 + 2]! : rest[k * 3 + 2]!)
      this.tethers[slot * LATTICE_POINTS + k] = (above >= 0 ? this.tethers[slot * LATTICE_POINTS + above]! : 0) + Math.sqrt(dx * dx + dy * dy + dz * dz)
    }
    this.stillFor[slot] = 0
    this.air[slot * 2] = 0
    this.air[slot * 2 + 1] = 0
    this.used[slot] = 1
    return slot
  }

  remove(slot: number): void {
    if (!this.used[slot]) return
    this.used[slot] = 0
    this.free.push(slot)
  }

  /** Whether a slot's cape sleeps: it has been still long enough, and nothing new moved it since. */
  asleep(slot: number): boolean {
    return this.stillFor[slot]! >= CLOTH.sleep
  }

  /** Whether `forces` are something new for a cape: its figure speeding, slowing or turning, or the air past it changing (a gust, a start). */
  stirred(slot: number, forces: ClothForces): boolean {
    const moving = Math.abs(forces.ax) + Math.abs(forces.az) + Math.abs(forces.spin)
    return moving + Math.abs(forces.airX - this.air[slot * 2]!) + Math.abs(forces.airZ - this.air[slot * 2 + 1]!) > 1e-3
  }

  /**
   * Steps a cape by `dt` seconds (the game's fixed step). A sleeping cape is left as it is, unless
   * `forces` move it: then it wakes.
   */
  step(slot: number, dt: number, forces: ClothForces, body: ClothBody): void {
    const busy = this.stirred(slot, forces)
    this.air[slot * 2] = forces.airX
    this.air[slot * 2 + 1] = forces.airZ
    if (busy) this.stillFor[slot] = 0
    if (this.asleep(slot)) return
    const o = slot * LATTICE_POINTS * 3
    const h = dt / CLOTH.substeps
    let moved = 0
    for (let sub = 0; sub < CLOTH.substeps; sub++) {
      for (let k = LATTICE_ACROSS; k < LATTICE_POINTS; k++) {
        const j = Math.floor(k / LATTICE_ACROSS)
        const p = o + k * 3
        const x = this.pos[p]!
        const y = this.pos[p + 1]!
        const z = this.pos[p + 2]!
        const vx = (x - this.prev[p]!) / h
        const vy = (y - this.prev[p + 1]!) / h
        const vz = (z - this.prev[p + 2]!) / h
        const drag = CLOTH.drag * ROW_DRAG[j]!
        // The air as the turning body feels it (spin times the point's arm about the middle line): in a
        // turn to the left the cape lags, so in the figure's frame it moves to the figure's left, as the
        // ground behind someone turning left ends at their left.
        const ox = -forces.spin * (z - AXIS_Z)
        const oz = forces.spin * x
        const fx = CLOTH.pull * (this.rest[p]! - x) + drag * (forces.airX + ox - vx) - forces.ax
        const fy = CLOTH.pull * (this.rest[p + 1]! - y) - drag * vy
        const fz = CLOTH.pull * (this.rest[p + 2]! - z) + drag * (forces.airZ + oz - vz) - forces.az
        this.prev[p] = x
        this.prev[p + 1] = y
        this.prev[p + 2] = z
        this.pos[p] = x + vx * h * CLOTH.keep + fx * h * h
        this.pos[p + 1] = y + vy * h * CLOTH.keep + fy * h * h
        this.pos[p + 2] = z + vz * h * CLOTH.keep + fz * h * h
      }
      for (let pass = 0; pass < CLOTH.passes; pass++) this.links(slot)
      this.collide(slot, body)
      this.tether(slot)
    }
    for (let k = LATTICE_ACROSS; k < LATTICE_POINTS; k++) {
      const p = o + k * 3
      const dx = this.pos[p]! - this.prev[p]!
      const dy = this.pos[p + 1]! - this.prev[p + 1]!
      const dz = this.pos[p + 2]! - this.prev[p + 2]!
      moved = Math.max(moved, Math.sqrt(dx * dx + dy * dy + dz * dz) * CLOTH.substeps)
    }
    this.stillFor[slot] = moved < CLOTH.still && !busy ? this.stillFor[slot]! + 1 : 0
  }

  /**
   * Each point drawn back within its strand's length of the strand's pinned top: one pass over the
   * links leaves a strand long where a hard stop or a gust pulls hardest, and this takes the stretch
   * out at once (long-range attachments: Kim, Chentanez and Mueller, "Long Range Attachments", SCA 2012).
   */
  private tether(slot: number): void {
    const pos = this.pos
    const o = slot * LATTICE_POINTS * 3
    for (let k = LATTICE_ACROSS; k < LATTICE_POINTS; k++) {
      const p = o + k * 3
      const a = o + (k % LATTICE_ACROSS) * 3
      const dx = pos[p]! - pos[a]!
      const dy = pos[p + 1]! - pos[a + 1]!
      const dz = pos[p + 2]! - pos[a + 2]!
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const most = this.tethers[slot * LATTICE_POINTS + k]!
      if (length <= most) continue
      const s = most / length
      pos[p] = pos[a]! + dx * s
      pos[p + 1] = pos[a + 1]! + dy * s
      pos[p + 2] = pos[a + 2]! + dz * s
    }
  }

  /** Each link back toward its length, sharing the move between its ends; the pinned row does not move. */
  private links(slot: number): void {
    const o = slot * LATTICE_POINTS * 3
    const pos = this.pos
    const lengths = slot * LINK_COUNT
    for (let l = 0; l < LINK_COUNT; l++) {
      const pa = o + LINK_ENDS[l * 2]! * 3
      const pb = o + LINK_ENDS[l * 2 + 1]! * 3
      const dx = pos[pb]! - pos[pa]!
      const dy = pos[pb + 1]! - pos[pa + 1]!
      const dz = pos[pb + 2]! - pos[pa + 2]!
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (length < 1e-9) continue
      const off = (length - this.lengths[lengths + l]!) / length
      const sa = off * LINK_SHARE[l * 2]!
      const sb = off * LINK_SHARE[l * 2 + 1]!
      pos[pa] = pos[pa]! + dx * sa
      pos[pa + 1] = pos[pa + 1]! + dy * sa
      pos[pa + 2] = pos[pa + 2]! + dz * sa
      pos[pb] = pos[pb]! - dx * sb
      pos[pb + 1] = pos[pb + 1]! - dy * sb
      pos[pb + 2] = pos[pb + 2]! - dz * sb
    }
  }

  /** Each free point pushed straight out from the body's middle line, off the back and the legs. */
  private collide(slot: number, body: ClothBody): void {
    const o = slot * LATTICE_POINTS * 3
    for (let k = LATTICE_ACROSS; k < LATTICE_POINTS; k++) {
      const p = o + k * 3
      const x = this.pos[p]!
      const y = this.pos[p + 1]!
      const z = this.pos[p + 2]!
      const out = Math.sqrt(x * x + (z - AXIS_Z) * (z - AXIS_Z)) || 1e-5
      const dx = x / out
      const dz = (z - AXIS_Z) / out
      let t = 0
      if (y > body.backBottom && y < body.backTop) t = exitBack(x, z, dx, dz, body.backX + MARGIN, body.backZ + MARGIN)
      const c = body.capsules
      for (let at = 0; at < body.count * 7; at += 7) {
        // Most points are nowhere near most capsules: above or below them.
        const r = c[at + 6]! + MARGIN
        if (y > Math.max(c[at + 1]!, c[at + 4]!) + r || y < Math.min(c[at + 1]!, c[at + 4]!) - r) continue
        t = Math.max(t, exitCapsule(x, y, z, dx, dz, c, at))
      }
      if (t > 0) {
        this.pos[p] = x + dx * t
        this.pos[p + 2] = z + dz * t
      }
    }
  }
}

/** How far along (dx, 0, dz) a point must move to leave an upright elliptic cylinder about the middle line. */
function exitBack(x: number, z: number, dx: number, dz: number, rx: number, rz: number): number {
  const a = (dx * dx) / (rx * rx) + (dz * dz) / (rz * rz)
  const b = 2 * ((x * dx) / (rx * rx) + (z * dz) / (rz * rz))
  const c = (x * x) / (rx * rx) + (z * z) / (rz * rz) - 1
  if (c >= 0 || a < 1e-8) return 0
  return (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a)
}

/** How far along (dx, 0, dz) a point must move to leave capsule `at` of `c` (its radius plus the margin). */
function exitCapsule(x: number, y: number, z: number, dx: number, dz: number, c: Float32Array, at: number): number {
  const ax = c[at]!, ay = c[at + 1]!, az = c[at + 2]!
  const abx = c[at + 3]! - ax, aby = c[at + 4]! - ay, abz = c[at + 5]! - az
  const r = c[at + 6]! + MARGIN
  const len2 = Math.max(abx * abx + aby * aby + abz * abz, 1e-8)
  const h = Math.min(1, Math.max(0, ((x - ax) * abx + (y - ay) * aby + (z - az) * abz) / len2))
  const wx = x - ax - abx * h, wy = y - ay - aby * h, wz = z - az - abz * h
  const ww = wx * wx + wy * wy + wz * wz
  if (ww >= r * r) return 0
  const along = (dx * abx + dz * abz) / len2
  const px = h > 0 && h < 1 ? dx - abx * along : dx
  const py = h > 0 && h < 1 ? -aby * along : 0
  const pz = h > 0 && h < 1 ? dz - abz * along : dz
  const dd = px * px + py * py + pz * pz
  if (dd < 1e-6) return r - Math.sqrt(ww)
  const wd = wx * px + wy * py + wz * pz
  return (-wd + Math.sqrt(Math.max(0, wd * wd - dd * (ww - r * r)))) / dd
}
