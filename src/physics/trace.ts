/**
 * Box traces through a world of brushes: "if this axis-aligned box moved from here to there, where
 * would it first touch something, and what is the surface's normal?". The primitive every character
 * controller is built from (Quake's CM_BoxTrace, Source's TraceRay with a hull).
 *
 * The box never rotates (a player's hull doesn't turn with their view), which is what makes the
 * plane push-out exact. A uniform grid over the brushes' bounds keeps a trace to the handful of
 * brushes near its path.
 *
 * Deterministic: arithmetic only, brushes tested in index order, ties go to the lower index.
 */

import type { Brush } from './brush'
import type { Vec3 } from './flight'

/** How far a trace stops short of a surface, so the next one starts outside it; about 1 mm. */
export const TRACE_EPSILON = 0.001

export interface Trace {
  /** 0..1 of the move completed before the hit; 1 means nothing was hit. */
  fraction: number
  /** Where the box's center ended up. */
  endX: number
  endY: number
  endZ: number
  /** The hit surface's normal (meaningless when fraction is 1). */
  nx: number
  ny: number
  nz: number
  /** The brush hit, by index into the world's list; -1 for none. */
  brush: number
  /** The hit brush's surface id; -1 for none. */
  surface: number
  /** The box started inside a brush. */
  startSolid: boolean
  /** The box stayed inside a brush for the whole move. */
  allSolid: boolean
}

export const emptyTrace = (): Trace => ({ fraction: 1, endX: 0, endY: 0, endZ: 0, nx: 0, ny: 0, nz: 0, brush: -1, surface: -1, startSolid: false, allSolid: false })

export interface Hull {
  /** Half extents of the box, world units. */
  readonly x: number
  readonly y: number
  readonly z: number
}

export class CollisionWorld {
  readonly brushes: readonly Brush[]
  private readonly cell: number
  private readonly grid = new Map<number, number[]>()
  /** Per-query stamps, so a brush in several cells is tested once without a Set per query. */
  private readonly stamps: Uint32Array
  private stamp = 0
  private readonly candidates: number[] = []

  /** `cell` is the grid's cell size in world units; a few times a typical brush's size works well. */
  constructor(brushes: readonly Brush[], cell = 4) {
    this.brushes = brushes
    this.cell = cell
    this.stamps = new Uint32Array(brushes.length)
    brushes.forEach((b, i) => {
      this.cells(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, (key) => {
        let list = this.grid.get(key)
        if (!list) this.grid.set(key, (list = []))
        list.push(i)
      })
    })
  }

  /**
   * Trace `hull` from `start` to `end` into `out` (reused, so a trace allocates nothing). A zero-length
   * trace is a placement test: `startSolid` says whether the box fits there.
   */
  trace(start: Vec3, end: Vec3, hull: Hull, out: Trace = emptyTrace()): Trace {
    out.fraction = 1
    out.brush = -1
    out.surface = -1
    out.nx = out.ny = out.nz = 0
    out.startSolid = false
    out.allSolid = false
    const list = this.gather(
      Math.min(start.x, end.x) - hull.x, Math.min(start.y, end.y) - hull.y, Math.min(start.z, end.z) - hull.z,
      Math.max(start.x, end.x) + hull.x, Math.max(start.y, end.y) + hull.y, Math.max(start.z, end.z) + hull.z,
    )
    for (const i of list) this.clip(i, start, end, hull, out)
    if (out.allSolid) {
      out.fraction = 0
    }
    out.endX = start.x + (end.x - start.x) * out.fraction
    out.endY = start.y + (end.y - start.y) * out.fraction
    out.endZ = start.z + (end.z - start.z) * out.fraction
    return out
  }

  /** Brushes whose bounds overlap a box, in index order: for triggers and queries other than traces. */
  overlapping(min: Vec3, max: Vec3): readonly number[] {
    return this.gather(min.x, min.y, min.z, max.x, max.y, max.z).filter((i) => {
      const b = this.brushes[i]!
      return b.min.x <= max.x && b.max.x >= min.x && b.min.y <= max.y && b.max.y >= min.y && b.min.z <= max.z && b.max.z >= min.z
    })
  }

  /** One brush against the moving box (CM_ClipBoxToBrush): the latest entering plane before the earliest leaving one. */
  private clip(index: number, start: Vec3, end: Vec3, hull: Hull, out: Trace): void {
    const brush = this.brushes[index]!
    // Not -1: a box already closer than the epsilon to a face, creeping into it, gets an entering
    // fraction below -1 ((d1 - eps) / (d1 - d2) with a tiny d1 - d2). Starting at -1 missed that plane,
    // and the box passed into the brush and stuck there. The grid lets a box reach that close: it
    // gathers a brush only once the swept box overlaps it.
    let enter = -Infinity
    let leave = 1
    let hit = -1
    let startOut = false
    let endOut = false
    const planes = brush.planes
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p]!
      // The plane pushed out by the box's support along its normal: the Minkowski sum, exact for a box.
      const dist = pl.d + Math.abs(pl.nx) * hull.x + Math.abs(pl.ny) * hull.y + Math.abs(pl.nz) * hull.z
      const d1 = pl.nx * start.x + pl.ny * start.y + pl.nz * start.z - dist
      const d2 = pl.nx * end.x + pl.ny * end.y + pl.nz * end.z - dist
      if (d1 > 0) startOut = true
      if (d2 > 0) endOut = true
      // Outside this plane the whole way (or moving away while on its edge): it can't touch the brush.
      if (d1 > 0 && (d2 >= TRACE_EPSILON || d2 >= d1)) return
      if (d1 <= 0 && d2 <= 0) continue
      if (d1 > d2) {
        const f = (d1 - TRACE_EPSILON) / (d1 - d2)
        if (f > enter) {
          enter = f
          hit = p
        }
      } else {
        const f = (d1 + TRACE_EPSILON) / (d1 - d2)
        if (f < leave) leave = f
      }
    }
    if (!startOut) {
      out.startSolid = true
      if (!endOut) out.allSolid = true
      if (out.brush === -1) {
        out.brush = index
        out.surface = brush.surface
      }
      return
    }
    if (hit >= 0 && enter < leave) {
      const f = Math.max(0, enter)
      // Strictly less, so a tie keeps the lower brush index: deterministic whatever the grid order.
      if (f < out.fraction || (f === out.fraction && out.brush > index)) {
        const pl = planes[hit]!
        out.fraction = f
        out.nx = pl.nx
        out.ny = pl.ny
        out.nz = pl.nz
        out.brush = index
        out.surface = brush.surface
      }
    }
  }

  private gather(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): readonly number[] {
    this.stamp = (this.stamp + 1) >>> 0
    if (this.stamp === 0) {
      this.stamps.fill(0)
      this.stamp = 1
    }
    const found = this.candidates
    found.length = 0
    this.cells(x0, y0, z0, x1, y1, z1, (key) => {
      const list = this.grid.get(key)
      if (!list) return
      for (const i of list) {
        if (this.stamps[i] === this.stamp) continue
        this.stamps[i] = this.stamp
        found.push(i)
      }
    })
    // Index order whatever order the cells were visited in.
    found.sort((a, b) => a - b)
    return found
  }

  private cells(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, visit: (key: number) => void): void {
    const c = this.cell
    const ix0 = Math.floor(x0 / c), iy0 = Math.floor(y0 / c), iz0 = Math.floor(z0 / c)
    const ix1 = Math.floor(x1 / c), iy1 = Math.floor(y1 / c), iz1 = Math.floor(z1 / c)
    for (let ix = ix0; ix <= ix1; ix++)
      for (let iy = iy0; iy <= iy1; iy++)
        for (let iz = iz0; iz <= iz1; iz++) visit(cellKey(ix, iy, iz))
  }
}

/**
 * Cell coordinates packed into one exact integer key: 17 bits each (±65,536 cells), offset so
 * negatives fit, 51 bits in all, inside a double's exact integers.
 */
function cellKey(ix: number, iy: number, iz: number): number {
  const o = 65536
  return (ix + o) * 17179869184 + (iy + o) * 131072 + (iz + o)
}
