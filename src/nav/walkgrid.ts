import type { Point2 } from './graph'
import { Heap } from './heap'
import { sagAt, type Walkway } from './walkway'

/**
 * Where people can walk in a place, read from the place's own triangles: no hand-drawn streets, so a
 * place built in code gets lanes between its houses for free. From Ensonya RTS's `life/streets.ts`
 * (2026-12-14).
 *
 * A grid of cells over the place, each with a floor (the height a walker stands at) and open or shut:
 * - The floor is the ground under it; over water, or for a floating place, it is the highest
 *   up-facing surface over the cell, and a cell with none is open air.
 * - Anything standing more than `stands` above a cell's floor shuts it (walls, houses, trees, a pond's
 *   rim), unless all of it is `overhead` (eaves, a jetty, an arch). Low plates (field plots, tracks)
 *   stay open, so people cross fields and walk roads.
 * - Water and too steep a step between neighbours shut the way, so a roof a walker can't climb onto
 *   is an island no route reaches.
 * Routes are weighted A* over the grid (8 neighbours, no corner cutting), then pulled straight wherever
 * a walker can see ahead, so they run as lines between houses rather than stairs of cells.
 *
 * Everything is in the place's own frame and the game's units: the scale is the game's (`WalkScale`).
 */

/** The ground under a place: its height, and whether a point is dry land. */
export interface WalkGround {
  heightAt(x: number, z: number): number
  dry(x: number, z: number): boolean
}

/** A walking grid's scale, in the game's units. */
export interface WalkScale {
  /** A cell's side: under half the narrowest lane walked. */
  readonly cell: number
  /** How far above a floor something must stand to block it. */
  readonly stands: number
  /** How far above a floor something is walked under: a person's height and a hand more. */
  readonly overhead: number
  /** The steepest step walked, rise over run. */
  readonly steep: number
  /** How hard a search leans toward its goal: 1 is plain A*, shortest but floods open ground. */
  readonly greed: number
  /** The most cells one search takes off its heap before it gives up. */
  readonly budget: number
  /**
   * What a step's grade adds to its cost (added 2026-12-17): a step costs its length times
   * `1 + climb * grade²`, so a search goes round by a gentler way where there is one and still
   * climbs where there is none; a step along a walkway costs its length alone. Unset, every walkable
   * step costs its length alone.
   */
  readonly climb?: number
  /**
   * The steepest grade a route is pulled straight across (added 2026-12-17): with `climb`, a pulled
   * line would otherwise cut back across the slope the search went round. Unset, `steep`.
   */
  readonly gentle?: number
}

/** Triangles as plain arrays: x, y, z a vertex, and three indices a triangle (or none: every three vertices). */
export interface Triangles {
  readonly position: ArrayLike<number>
  readonly index?: ArrayLike<number> | null
}

/** Something standing in the way that is not among the triangles: a tree's trunk, a house, a rock. */
export interface Obstacle {
  readonly x: number
  readonly z: number
  readonly halfWidth: number
  readonly halfDepth: number
  readonly yaw: number
}

const SQRT2 = Math.SQRT2
/** The four neighbours the areas are flooded through: the diagonals add nothing a search can't reach. */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

export class WalkGrid {
  /** Cells per side, and the place-frame corner of cell 0. */
  readonly n: number
  readonly x0: number
  readonly cell: number
  readonly floor: Float32Array
  readonly open: Uint8Array
  /** The walkway over each cell laid on one (`walkGridOf`'s `walkways`). */
  readonly laid = new Map<number, Walkway>()
  /** The place's walkways. */
  walkways: readonly Walkway[] = []

  constructor(
    readonly reach: number,
    private readonly ground: WalkGround,
    readonly floating: boolean,
    readonly scale: WalkScale,
  ) {
    this.cell = scale.cell
    this.n = Math.ceil((2 * reach) / scale.cell)
    this.x0 = -reach
    this.floor = new Float32Array(this.n * this.n).fill(Number.NaN)
    this.open = new Uint8Array(this.n * this.n)
  }

  cellAt(x: number, z: number): number {
    const i = Math.floor((x - this.x0) / this.cell)
    const j = Math.floor((z - this.x0) / this.cell)
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i
  }

  centre(c: number): Point2 {
    return { x: this.x0 + ((c % this.n) + 0.5) * this.cell, z: this.x0 + (Math.floor(c / this.n) + 0.5) * this.cell }
  }

  /** The height a walker stands at here: the ground on land, a deck or a floor elsewhere. */
  heightAt(x: number, z: number): number {
    const c = this.cellAt(x, z)
    // On a walkway the deck's own curve, not the cell's one height: a bridge climbs steeply. Before the
    // ground, since a deck crosses dry land too.
    const w = this.laid.get(c)
    if (w) return heightOn(w, x, z)
    if (!this.floating && this.ground.dry(x, z)) return this.ground.heightAt(x, z)
    const f = c < 0 ? Number.NaN : this.floor[c]!
    return Number.isNaN(f) ? this.ground.heightAt(x, z) : f
  }

  /** Whether a point is on a walkway, where a walker keeps to the deck's line. */
  onWalkway(x: number, z: number): boolean {
    return this.laid.has(this.cellAt(x, z))
  }

  /** How far a point is from the nearest walkway's end: Infinity where the place has none. */
  toWalkway(x: number, z: number): number {
    let best = Infinity
    for (const w of this.walkways) best = Math.min(best, Math.hypot(w.from[0] - x, w.from[2] - z), Math.hypot(w.to[0] - x, w.to[2] - z))
    return best
  }

  /** The open cell of the main area nearest a point, within `within`: a doorstep for a district that is one building. */
  nearestOpen(p: Point2, within: number): Point2 | null {
    const rings = Math.ceil(within / this.cell)
    const c0 = this.cellAt(p.x, p.z)
    if (c0 < 0) return null
    const i0 = c0 % this.n
    const j0 = Math.floor(c0 / this.n)
    for (let r = 0; r <= rings; r++) {
      let best: number | null = null
      let bestD = Infinity
      for (let j = j0 - r; j <= j0 + r; j++) {
        for (let i = i0 - r; i <= i0 + r; i++) {
          if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r || i < 0 || j < 0 || i >= this.n || j >= this.n) continue
          const c = j * this.n + i
          if (!this.open[c] || this.areaOf(c) !== this.main) continue
          const d = (i - i0) ** 2 + (j - j0) ** 2
          if (d < bestD) [best, bestD] = [c, d]
        }
      }
      if (best !== null) return this.centre(best)
    }
    return null
  }

  /**
   * Each open cell's connected area, and the largest one: the place's streets proper. A courtyard
   * walled all round or a rooftop is an area of its own, so trips are drawn from the main area only
   * and every search has an answer: a search that can't succeed costs the most time of all.
   */
  private areas: Int32Array | null = null
  private main = -1

  /**
   * Whether a point is open ground a walker reaches: on the main area, where trips start and end. A
   * pocket walled in all round, such as a house's inside under its roof, is open to the grid but not
   * to anyone walking.
   */
  isOpen(x: number, z: number): boolean {
    const c = this.cellAt(x, z)
    return c >= 0 && this.open[c] === 1 && this.areaOf(c) === this.main
  }

  private areaOf(c: number): number {
    if (!this.areas) this.label()
    return this.areas![c]!
  }

  /** Floods the open cells into areas: run once, when the grid is built. */
  label(): void {
    const { n, open } = this
    const areas = new Int32Array(n * n).fill(-1)
    const stack: number[] = []
    let best = 0
    let id = 0
    for (let start = 0; start < n * n; start++) {
      if (!open[start] || areas[start] !== -1) continue
      let size = 0
      areas[start] = id
      stack.push(start)
      while (stack.length) {
        const c = stack.pop()!
        size++
        const ci = c % n
        const cz = Math.floor(c / n)
        for (const [dx, dz] of NEIGHBOURS) {
          const i = ci + dx
          const j = cz + dz
          if (i < 0 || j < 0 || i >= n || j >= n) continue
          const next = j * n + i
          if (!open[next] || areas[next] !== -1 || !this.joins(c, next, this.cell)) continue
          areas[next] = id
          stack.push(next)
        }
      }
      if (size > best) [best, this.main] = [size, id]
      id++
    }
    this.areas = areas
  }

  /**
   * The walkable path from one point to another, pulled straight, or null when none joins them. A
   * walkway the route crosses, on at one end and off at the other, is crossed end to end along its own
   * line: its cells are a deck's width only in name. One it only touches, on and off by the same end
   * (a route along the top of a stair over its top cell), is ground.
   */
  path(from: Point2, to: Point2): Point2[] | null {
    const a = this.cellAt(from.x, from.z)
    const b = this.cellAt(to.x, to.z)
    if (a < 0 || b < 0 || !this.open[a] || !this.open[b]) return null
    const cells = this.search(a, b)
    if (!cells) return null
    const out: Point2[] = []
    // The cells between walkways, pulled straight from the point before them to the point after.
    let start = from
    let run: Point2[] = []
    for (let k = 1; k < cells.length; k++) {
      const w = this.laid.get(cells[k]!)
      if (!w) {
        if (k < cells.length - 1) run.push(this.centre(cells[k]!))
        continue
      }
      // Onto the deck at the end nearer the walker's last step before it (the cell the search came from,
      // not where the route or the last deck began: a stair's foot can be nearer the start of a route
      // that reaches the stair from its top), off it at the other, past the last of its cells the route
      // takes: a route may step beside the deck onto cells its planks floor and back.
      const before = this.centre(cells[k - 1]!)
      const nearFrom = (p: Point2) => Math.hypot(w.from[0] - p.x, w.from[2] - p.z) <= Math.hypot(w.to[0] - p.x, w.to[2] - p.z)
      const near = nearFrom(before)
      let leave = k
      for (let j = cells.length - 1; j > k; j--) {
        if (this.laid.get(cells[j]!) === w) {
          leave = j
          break
        }
      }
      // Off by the end nearer the walker's first step after it (a behaviour fix the owner approved on
      // 2026-12-17): where that is the end they came on by, the route only crossed the deck's end, and
      // taking it end to end sent a walker down a whole stair and back up through what stood beside it.
      const after = leave + 1 < cells.length ? this.centre(cells[leave + 1]!) : to
      if (nearFrom(after) === near) {
        if (k < cells.length - 1) run.push(this.centre(cells[k]!))
        continue
      }
      const [on, off] = near ? [w.from, w.to] : [w.to, w.from]
      const onto = { x: on[0], z: on[2] }
      out.push(...this.pulled(start, run, onto), onto)
      start = { x: off[0], z: off[2] }
      run = []
      k = leave
    }
    out.push(...this.pulled(start, run, to), to)
    return out
  }

  /** `from`, then the corners of the way through `between` to `to` (not included) a walker can't see past. */
  private pulled(from: Point2, between: readonly Point2[], to: Point2): Point2[] {
    // Keep a corner only where the straight line from the last one kept is blocked.
    const out: Point2[] = [from]
    let anchor = from
    for (let k = 0; k < between.length; k++) {
      const next = k === between.length - 1 ? to : between[k + 1]!
      if (!this.clear(anchor, next)) {
        anchor = between[k]!
        out.push(anchor)
      }
    }
    return out
  }

  /**
   * Whether the straight line between two points stays on open cells with no step too steep. Every
   * cell the line crosses is visited, edge to edge (a grid traversal): points sampled along it can
   * miss the corner of a shut cell between two samples, and a walker then cuts through a wall's end.
   */
  clear(a: Point2, b: Point2): boolean {
    const { cell, n, x0 } = this
    const start = this.cellAt(a.x, a.z)
    const end = this.cellAt(b.x, b.z)
    if (start < 0 || end < 0 || !this.open[start]) return false
    let i = start % n
    let j = Math.floor(start / n)
    const endI = end % n
    const endJ = Math.floor(end / n)
    const dx = b.x - a.x
    const dz = b.z - a.z
    // How far along the line, 0 to 1, it next crosses a column's edge and a row's, and one cell's worth.
    const spanI = cell / Math.abs(dx)
    const spanJ = cell / Math.abs(dz)
    const inI = (a.x - x0) / cell - i
    const inJ = (a.z - x0) / cell - j
    let nextI = dx > 0 ? (1 - inI) * spanI : dx < 0 ? inI * spanI : Infinity
    let nextJ = dz > 0 ? (1 - inJ) * spanJ : dz < 0 ? inJ * spanJ : Infinity
    let last = start
    for (let steps = Math.abs(endI - i) + Math.abs(endJ - j); steps > 0; steps--) {
      // Rounding can't carry the walk past the end cell's column or row.
      if (j === endJ || (i !== endI && nextI < nextJ)) {
        i += Math.sign(dx)
        nextI += spanI
      } else {
        j += Math.sign(dz)
        nextJ += spanJ
      }
      const c = j * n + i
      if (!this.open[c] || !this.joins(last, c, cell, this.scale.gentle)) return false
      last = c
    }
    return true
  }

  private joins(a: number, b: number, run: number, steepest = this.scale.steep): boolean {
    return Math.abs(this.floor[a]! - this.floor[b]!) <= Math.min(steepest, this.scale.steep) * run
  }

  /**
   * A step's cost over its length: 1 on the level, more the steeper it climbs when `climb` is set. A
   * step along a walkway is 1 however it climbs: a stair or a bridge is built to be walked, and priced
   * as ground, a stair at a grade of 0.76 cost more than the bare bank beside it at 0.7.
   */
  private price(a: number, b: number, run: number): number {
    const climb = this.scale.climb
    if (!climb || (this.laid.has(a) && this.laid.has(b))) return 1
    const grade = (this.floor[a]! - this.floor[b]!) / run
    return 1 + climb * grade * grade
  }

  /** A search's working arrays, kept between searches; a cell's cost counts only when its stamp is this search's. */
  private cost: Float32Array | null = null
  private came: Int32Array | null = null
  private stamps: Uint32Array | null = null
  private closed: Uint32Array | null = null
  private stamp = 0
  private readonly heap = new Heap()

  /**
   * Weighted A* on the grid with a binary heap. The weight leans the search toward the goal, so open
   * ground is crossed without flooding it; a route may come out a few percent longer than the
   * shortest, which no one watching a walker can tell.
   */
  private search(from: number, to: number): number[] | null {
    const { n, open } = this
    const total = n * n
    this.cost ??= new Float32Array(total)
    this.came ??= new Int32Array(total)
    this.stamps ??= new Uint32Array(total)
    this.closed ??= new Uint32Array(total)
    const { cost, came, stamps, closed, heap } = this
    const stamp = ++this.stamp
    const greed = this.scale.greed
    heap.clear()
    const costOf = (c: number) => (stamps[c] === stamp ? cost[c]! : Infinity)
    const tx = to % n
    const tz = Math.floor(to / n)
    const guess = (c: number) => {
      const dx = Math.abs((c % n) - tx)
      const dz = Math.abs(Math.floor(c / n) - tz)
      return greed * (Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz))
    }
    cost[from] = 0
    stamps[from] = stamp
    heap.push(from, guess(from))
    // A search that can't succeed would otherwise visit every cell it can reach before giving up. A
    // walker with no way there just doesn't set out.
    let budget = this.scale.budget
    while (heap.size && budget-- > 0) {
      const c = heap.pop()
      // A cell can sit in the heap more than once (no decrease-key): expand it only the first time.
      if (closed[c] === stamp) continue
      closed[c] = stamp
      if (c === to) {
        const path = [to]
        while (path[path.length - 1] !== from) path.push(came[path[path.length - 1]!]!)
        return path.reverse()
      }
      const ci = c % n
      const cz = Math.floor(c / n)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue
          const i = ci + dx
          const j = cz + dz
          if (i < 0 || j < 0 || i >= n || j >= n) continue
          const next = j * n + i
          if (!open[next]) continue
          // No cutting a corner past a shut cell.
          if (dx && dz && (!open[cz * n + i] || !open[j * n + ci])) continue
          const step = dx && dz ? SQRT2 : 1
          if (!this.joins(c, next, step * this.cell)) continue
          const g = cost[c]! + step * this.price(c, next, step * this.cell)
          if (g < costOf(next)) {
            cost[next] = g
            stamps[next] = stamp
            came[next] = c
            heap.push(next, g + guess(next))
          }
        }
      }
    }
    return null
  }
}

/**
 * Calls `visit` with every cell a triangle covers, seen from above: cells whose centre lies inside it,
 * and cells along its edges, so a wall standing edge-on (a line from above) still shuts its cells.
 */
function cover(s: WalkGrid, ax: number, az: number, bx: number, bz: number, cx: number, cz: number, visit: (c: number) => void): void {
  const { n, x0, cell } = s
  const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell))
  const i1 = Math.min(n - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell))
  const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - x0) / cell))
  const j1 = Math.min(n - 1, Math.floor((Math.max(az, bz, cz) - x0) / cell))
  if (i0 > i1 || j0 > j1) return
  const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
  if (Math.abs(area) > 1e-9) {
    for (let j = j0; j <= j1; j++) {
      const z = x0 + (j + 0.5) * cell
      for (let i = i0; i <= i1; i++) {
        const x = x0 + (i + 0.5) * cell
        const w0 = (bx - x) * (cz - z) - (bz - z) * (cx - x)
        const w1 = (cx - x) * (az - z) - (cz - z) * (ax - x)
        const w2 = (ax - x) * (bz - z) - (az - z) * (bx - x)
        if ((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0)) visit(j * n + i)
      }
    }
  }
  for (const [px, pz, qx, qz] of [
    [ax, az, bx, bz],
    [bx, bz, cx, cz],
    [cx, cz, ax, az],
  ] as const) {
    const steps = Math.max(1, Math.ceil(Math.hypot(qx - px, qz - pz) / (cell * 0.5)))
    for (let k = 0; k <= steps; k++) {
      const c = s.cellAt(px + ((qx - px) * k) / steps, pz + ((qz - pz) * k) / steps)
      if (c >= 0) visit(c)
    }
  }
}

/** A walkway's deck height under a point: the point taken square onto its line. */
function heightOn(w: Walkway, x: number, z: number): number {
  const dx = w.to[0] - w.from[0]
  const dz = w.to[2] - w.from[2]
  const span = dx * dx + dz * dz
  // A walkway with no length is a point: its height is its end's.
  const t = span > 0 ? Math.min(1, Math.max(0, ((x - w.from[0]) * dx + (z - w.from[2]) * dz) / span)) : 0
  return w.from[1] + (w.to[1] - w.from[1]) * t - sagAt(t, w.sag)
}

/**
 * The cells a walkway crosses, from end to end, each sharing a side with the last: areas join by sides.
 * Where two samples step a cell across both ways, the corner cell between them is the one the line
 * crosses into first (a behaviour fix the owner approved, 2026-12-17: it was always the one beside the
 * last on its row, which left a slanted stair's own line passing through a shut cell it never laid).
 */
function cellsAlong(s: WalkGrid, w: Walkway): number[] {
  const [ax, , az] = w.from
  const [bx, , bz] = w.to
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (s.cell / 4)))
  const out: number[] = []
  let last = -1
  for (let k = 0; k <= steps; k++) {
    const c = s.cellAt(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps)
    if (c < 0 || c === last) continue
    const [i0, j0, i1, j1] = [last % s.n, Math.floor(last / s.n), c % s.n, Math.floor(c / s.n)]
    if (last >= 0 && i0 !== i1 && j0 !== j1) {
      // Where along the line it reaches the boundary between the two columns, and between the two rows.
      const across = (s.x0 + Math.max(i0, i1) * s.cell - ax) / (bx - ax)
      const along = (s.x0 + Math.max(j0, j1) * s.cell - az) / (bz - az)
      out.push(across < along ? j0 * s.n + i1 : j1 * s.n + i0)
    }
    out.push(c)
    last = c
  }
  return out
}

/** The cells whose middles lie within `width / 2` of a walkway's line, between its ends: a wide deck's. */
function cellsAcross(s: WalkGrid, w: Walkway, width: number): number[] {
  const [ax, , az] = w.from
  const [bx, , bz] = w.to
  const dx = bx - ax
  const dz = bz - az
  const span = dx * dx + dz * dz
  const half = width / 2
  const out: number[] = []
  if (span === 0) return out
  const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - half - s.x0) / s.cell))
  const i1 = Math.min(s.n - 1, Math.floor((Math.max(ax, bx) + half - s.x0) / s.cell))
  const j0 = Math.max(0, Math.floor((Math.min(az, bz) - half - s.x0) / s.cell))
  const j1 = Math.min(s.n - 1, Math.floor((Math.max(az, bz) + half - s.x0) / s.cell))
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const { x, z } = s.centre(j * s.n + i)
      const t = ((x - ax) * dx + (z - az) * dz) / span
      if (t < 0 || t > 1) continue
      if (Math.abs((x - ax) * dz - (z - az) * dx) / Math.sqrt(span) <= half) out.push(j * s.n + i)
    }
  }
  return out
}

/** A walking grid as plain arrays: what a worker sends back, and `walkGridFrom` rebuilds. */
export interface WalkGridData {
  readonly reach: number
  readonly floating: boolean
  readonly scale: WalkScale
  readonly floor: Float32Array
  readonly open: Uint8Array
  /** Which walkway lays each cell, by its index in the grid's `walkways`; -1 for none. */
  readonly laid: Int32Array
}

/**
 * A grid's arrays: its own floor and open cells, not copies, so they can be transferred out of a
 * worker (after which that grid is spent).
 */
export function walkGridData(grid: WalkGrid): WalkGridData {
  const laid = new Int32Array(grid.n * grid.n).fill(-1)
  for (const [c, w] of grid.laid) laid[c] = grid.walkways.indexOf(w)
  return { reach: grid.reach, floating: grid.floating, scale: grid.scale, floor: grid.floor, open: grid.open, laid }
}

/** A grid again from its arrays, around `ground` and the same `walkways` it was built with, in their order. */
export function walkGridFrom(data: WalkGridData, ground: WalkGround, walkways: readonly Walkway[]): WalkGrid {
  const s = new WalkGrid(data.reach, ground, data.floating, data.scale)
  if (data.floor.length !== s.floor.length || data.open.length !== s.open.length || data.laid.length !== s.floor.length) {
    throw new Error(`walk grid data is for ${Math.sqrt(data.floor.length)} cells a side, not ${s.n}`)
  }
  s.floor.set(data.floor)
  s.open.set(data.open)
  s.walkways = walkways
  for (let c = 0; c < data.laid.length; c++) {
    const k = data.laid[c]!
    if (k < 0) continue
    const w = walkways[k]
    if (!w) throw new Error(`walk grid data lays cell ${c} with walkway ${k}, of ${walkways.length}`)
    s.laid.set(c, w)
  }
  s.label()
  return s
}

export interface WalkGridOptions {
  /** How far the grid reaches either side of the place's centre: a square `2 * reach` a side. */
  readonly reach: number
  /** A place in the air: every floor is a surface, none the ground. */
  readonly floating: boolean
  readonly scale: WalkScale
  /** Rectangles on the ground that shut their cells too. */
  readonly obstacles?: readonly Obstacle[]
  /** Decks that open their cells (`Walkway`). */
  readonly walkways?: readonly Walkway[]
}

/** The walking grid of a place from its triangles, in the place's own frame (y measured from its footing). */
export function walkGridOf(triangles: Triangles, ground: WalkGround, o: WalkGridOptions): WalkGrid {
  const s = new WalkGrid(o.reach, ground, o.floating, o.scale)
  const { stands, overhead, steep } = o.scale
  const walkways = o.walkways ?? []
  s.walkways = walkways
  const { n, floor, open } = s
  const { position, index } = triangles
  const corners = index ? index.length : position.length / 3
  const at = (k: number) => (index ? index[k]! : k)
  const X = (v: number) => position[v * 3]!
  const Y = (v: number) => position[v * 3 + 1]!
  const Z = (v: number) => position[v * 3 + 2]!

  // On land the floor is the ground. Over water (bridges, piers) and in the air (a floating place) it is
  // the highest up-facing surface over the cell.
  const wet = new Uint8Array(n * n)
  for (let c = 0; c < n * n; c++) {
    const { x, z } = s.centre(c)
    if (o.floating) wet[c] = 1
    else if (ground.dry(x, z)) floor[c] = ground.heightAt(x, z)
    else wet[c] = 1
  }
  for (let k = 0; k + 2 < corners; k += 3) {
    const a = at(k)
    const b = at(k + 1)
    const c = at(k + 2)
    const ux = X(b) - X(a)
    const uy = Y(b) - Y(a)
    const uz = Z(b) - Z(a)
    const vx = X(c) - X(a)
    const vy = Y(c) - Y(a)
    const vz = Z(c) - Z(a)
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    if (Math.abs(ny) < 0.95 * Math.hypot(nx, ny, nz)) continue
    const y = Math.max(Y(a), Y(b), Y(c))
    cover(s, X(a), Z(a), X(b), Z(b), X(c), Z(c), (cell) => {
      if (wet[cell] && !(floor[cell]! >= y)) floor[cell] = y
    })
  }

  // Anything standing over a floor shuts the cell, unless it is all over a walker's head: eaves, a
  // jetty, an arch. A house's inside, under its roof, is then open but walled in: a pocket no street
  // joins, which `isOpen` doesn't count. Each corner is measured over the floor under it, not the
  // cell's middle: paving laid in tilted runs on a slope has an end over the middle's floor, and would
  // read as a kerb.
  const shut = new Uint8Array(n * n)
  const floorUnder = (v: number): number => {
    const c = s.cellAt(X(v), Z(v))
    return c < 0 ? Number.NaN : floor[c]!
  }
  for (let k = 0; k + 2 < corners; k += 3) {
    const vs = [at(k), at(k + 1), at(k + 2)] as const
    const ys = vs.map(Y)
    const unders = vs.map(floorUnder)
    const [a, b, c] = vs
    cover(s, X(a), Z(a), X(b), Z(b), X(c), Z(c), (cell) => {
      const over = ys.map((y, i) => y - (Number.isNaN(unders[i]!) ? floor[cell]! : unders[i]!))
      if (Math.max(...over) > stands && !(Math.min(...over) >= overhead)) shut[cell] = 1
    })
  }
  // An obstacle is a turned rectangle on the ground: two triangles, covered like the place's.
  for (const ob of o.obstacles ?? []) {
    const cos = Math.cos(ob.yaw)
    const sin = Math.sin(ob.yaw)
    const corner = (a: number, b: number) => [ob.x + a * ob.halfWidth * cos + b * ob.halfDepth * sin, ob.z - a * ob.halfWidth * sin + b * ob.halfDepth * cos] as const
    const [p, q, r, t] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    const close = (cell: number) => void (shut[cell] = 1)
    cover(s, p[0], p[1], q[0], q[1], r[0], r[1], close)
    cover(s, p[0], p[1], r[0], r[1], t[0], t[1], close)
  }
  // A walkway's cells take the deck's height and are open whatever its own deck, posts and ropes stand
  // over them. A cell already floored within a cell's climb of the deck is the bridge itself (a flat
  // length at the sag's bottom, a post's top, the land at its ends, where the deck is steepest); one
  // floored below it is what the deck passes over (the air, a gorge's side) and is the deck's now; one
  // floored well above it is something else standing there, and kept.
  const laid = new Uint8Array(n * n)
  for (const w of walkways) {
    for (const c of w.width ? [...new Set([...cellsAlong(s, w), ...cellsAcross(s, w, w.width)])] : cellsAlong(s, w)) {
      const { x, z } = s.centre(c)
      const deck = heightOn(w, x, z)
      if (floor[c]! - deck > steep * s.cell) continue
      floor[c] = deck
      laid[c] = 1
      s.laid.set(c, w)
    }
  }
  for (let c = 0; c < n * n; c++) open[c] = !Number.isNaN(floor[c]!) && (!shut[c] || laid[c]) ? 1 : 0
  s.label()
  return s
}
