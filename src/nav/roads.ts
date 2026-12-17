import type { Point2 } from './graph'
import { Heap } from './heap'

/**
 * Roads between sites on a heightfield, generated. From Ensonya RTS's `world/roads.ts` (2026-12-14).
 * - Which sites join: the shortest network that joins them all, then a few more links where that
 *   network would send a traveller far round, so the map reads as a web, not a tree (`roadLinks`).
 * - Where a road goes: A* over the land on a grid of whole land samples near `step`, costing climbs
 *   steeply (so roads take valleys and passes, and zigzag up a flank), refusing cliffs and deep water,
 *   and crossing narrow water on a bridge only where it must. Later roads run cheaper along earlier
 *   ones, so they merge.
 * - Inside a site its own streets take over: a road stops at the site's reach.
 * Everything is in the game's units (`RoadSpec`).
 */

/** A heightfield, as Baker's `terrain` builds one: samples row by row from a corner, and the sea's height. */
export interface HeightField {
  readonly nx: number
  readonly nz: number
  readonly spacing: number
  readonly x0: number
  readonly z0: number
  readonly heights: ArrayLike<number>
  readonly seaLevel: number
}

/**
 * A place roads join: where it stands, and how far its own ground reaches, where a road stops. With
 * `gates`, its streets meet the roads there instead: each road to it ends at the gate nearest the
 * site at its other end (straight line), and keeps out of its reach but for that gate, so no road
 * crosses it. A gate stands at the reach or a little past it, where the site's own streets run in.
 */
export interface RoadSite extends Point2 {
  readonly reach: number
  readonly gates?: readonly Point2[]
}

/** How roads are laid, in the game's units. */
export interface RoadSpec {
  /** The search grid's step: rounded to a whole number of land samples. */
  readonly step: number
  /** How far apart a finished road's points lie. */
  readonly sample: number
  /** How dear a climb is: a step's cost is its length times 1 plus this times its grade squared. */
  readonly climb: number
  /** Grades steeper than this are cliffs no road takes. */
  readonly cliff: number
  /** Water up to this deep a road may bridge, at `bridgeCost` times the cost of land. */
  readonly ford: number
  readonly bridgeCost: number
  /** The longest bridge built: a river's width and its banks. Across more, a boat. */
  readonly longestBridge: number
  /** Routes shorter than this carry no carts: a stub between a site's edge and a shore. */
  readonly shortestRoute: number
  /** The cost of a step along a road already built, as a share of new ground. */
  readonly reuse: number
  /** Extra links: between sites this close, where the roads so far go `detour` times further than the crow flies. */
  readonly linkReach: number
  readonly detour: number
  /** How far over the sea ground must stand to be land a road runs on. */
  readonly shore: number
  /** A bridge's deck: at least this far over the sea, and this much over its higher bank. */
  readonly deck: number
  readonly deckLift: number
  /**
   * Bridges from the banks' tops (added 2026-12-17). Left out, a bridge starts where the road meets
   * the water, so a road in a cut river valley drops down its bank to the deck and climbs out again.
   * Given, each end moves back up its bank while the ground climbs away from the water steeper than
   * `grade`, at most `reach` along the road, and no higher than the other bank's top (a deck is
   * level), so the deck spans from top to top; only where the whole deck stays within `longestBridge`.
   */
  readonly banks?: { readonly reach: number; readonly grade: number }
}

export interface Road {
  /** The centreline, x and z, about `RoadSpec.sample` apart. */
  readonly points: readonly (readonly [number, number])[]
  /**
   * How much wider either side it is drawn than the network's own roads: a site's street drawn the
   * same way (`roadField`). Left out, 0; less than 0, narrower.
   */
  readonly widen?: number
}

/**
 * A way a cart can drive from end to end: a road between two sites' edges or a shore with no
 * bridge, running on over its bridges. x, y (the ground, or a bridge's deck) and z, `sample` apart.
 */
export interface RoadRoute {
  readonly points: readonly (readonly [number, number, number])[]
}

export interface Bridge {
  /** Where it leaves the bank and lands on the far one, x and z, and its deck height. */
  readonly from: readonly [number, number]
  readonly to: readonly [number, number]
  readonly y: number
}

/** Which sites to join, by index: the shortest network joining them all (Kruskal), then the extra links. */
export function roadLinks(sites: readonly Point2[], linkReach: number, detour: number): [number, number][] {
  const pairs: [number, number, number][] = []
  for (let a = 0; a < sites.length; a++) for (let b = a + 1; b < sites.length; b++) pairs.push([a, b, Math.hypot(sites[a]!.x - sites[b]!.x, sites[a]!.z - sites[b]!.z)])
  pairs.sort((p, q) => p[2] - q[2])
  const root = sites.map((_, i) => i)
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)))
  const links: [number, number][] = []
  const rest: [number, number, number][] = []
  for (const pair of pairs) {
    const [a, b] = pair
    if (find(a) === find(b)) rest.push(pair)
    else {
      root[find(a)] = find(b)
      links.push([a, b])
    }
  }
  // The shortest way between two sites along the links so far, straight-line lengths (Dijkstra; a
  // map has a few dozen sites).
  const along = (from: number, to: number): number => {
    const best = sites.map(() => Infinity)
    const done = sites.map(() => false)
    best[from] = 0
    for (;;) {
      let c = -1
      for (let i = 0; i < sites.length; i++) if (!done[i] && best[i]! < Infinity && (c < 0 || best[i]! < best[c]!)) c = i
      if (c < 0 || c === to) return best[to]!
      done[c] = true
      for (const [p, q] of links) {
        const n = p === c ? q : q === c ? p : -1
        if (n >= 0) best[n] = Math.min(best[n]!, best[c]! + Math.hypot(sites[c]!.x - sites[n]!.x, sites[c]!.z - sites[n]!.z))
      }
    }
  }
  for (const [a, b, length] of rest) {
    if (length > linkReach) break
    if (along(a, b) > detour * length) links.push([a, b])
  }
  return links
}

const MOVES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const

/** The roads joining `sites` over `field`, the bridges they cross and the routes carts drive. `heightAt` samples the field between samples. */
export function roadNetwork(
  field: HeightField,
  sites: readonly RoadSite[],
  spec: RoadSpec,
  heightAt: (x: number, z: number) => number,
): { readonly roads: Road[]; readonly bridges: Bridge[]; readonly routes: RoadRoute[] } {
  const ratio = Math.max(1, Math.round(spec.step / field.spacing))
  // The grid's own step: whole land samples, so a cell's height is a sample's.
  const step = field.spacing * ratio
  const nx = Math.floor((field.nx - 1) / ratio) + 1
  const nz = Math.floor((field.nz - 1) / ratio) + 1
  const sea = field.seaLevel
  const height = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) height[j * nx + i] = field.heights[j * ratio * field.nx + i * ratio]!
  const cellOf = (x: number, z: number) => {
    const i = Math.min(nx - 1, Math.max(0, Math.round((x - field.x0) / step)))
    const j = Math.min(nz - 1, Math.max(0, Math.round((z - field.z0) / step)))
    return j * nx + i
  }
  const built = new Uint8Array(nx * nz)
  // The cells inside a gated site's reach: no road crosses it, and each meets it only at a gate.
  const shut = new Uint8Array(nx * nz)
  for (const s of sites) {
    if (!s.gates?.length) continue
    const i0 = Math.max(0, Math.floor((s.x - s.reach - field.x0) / step))
    const i1 = Math.min(nx - 1, Math.ceil((s.x + s.reach - field.x0) / step))
    const j0 = Math.max(0, Math.floor((s.z - s.reach - field.z0) / step))
    const j1 = Math.min(nz - 1, Math.ceil((s.z + s.reach - field.z0) / step))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (Math.hypot(field.x0 + i * step - s.x, field.z0 + j * step - s.z) < s.reach) shut[j * nx + i] = 1
  }
  // Float64: the heap holds full-precision sums, and a Float32 store rounds them, so a cell can look improved forever.
  const cost = new Float64Array(nx * nz)
  const came = new Int32Array(nx * nz)
  const heap = new Heap()

  /** One road's cells from a to b, or null when no way exists (another landmass). */
  const route = (from: number, to: number): number[] | null => {
    cost.fill(Infinity)
    came.fill(-1)
    heap.clear()
    const tx = to % nx
    const tz = Math.floor(to / nx)
    const guess = (c: number) => Math.hypot((c % nx) - tx, Math.floor(c / nx) - tz) * step * spec.reuse
    cost[from] = 0
    heap.push(from, guess(from))
    while (heap.size) {
      const c = heap.pop()
      if (c === to) break
      const ci = c % nx
      const cj = Math.floor(c / nx)
      for (const [di, dj] of MOVES) {
        const i = ci + di
        const j = cj + dj
        if (i < 0 || j < 0 || i >= nx || j >= nz) continue
        const n = j * nx + i
        if (shut[n] && n !== to) continue
        const length = di && dj ? step * Math.SQRT2 : step
        const h = height[n]!
        let cross: number
        if (h < sea + spec.shore) {
          if (sea - h > spec.ford) continue
          cross = length * spec.bridgeCost
        } else {
          const grade = Math.abs(h - Math.max(sea, height[c]!)) / length
          if (grade > spec.cliff) continue
          cross = length * (1 + spec.climb * grade * grade)
        }
        if (built[n]) cross *= spec.reuse
        const total = cost[c]! + cross
        if (total >= cost[n]!) continue
        cost[n] = total
        came[n] = c
        heap.push(n, total + guess(n))
      }
    }
    if (came[to] === -1) return null
    const cells = [to]
    for (let c = to; c !== from; c = came[c]!) cells.push(came[c]!)
    return cells.reverse()
  }

  const roads: Road[] = []
  const bridges: Bridge[] = []
  const routes: RoadRoute[] = []
  const apart = ([a, b]: readonly [number, number]) => Math.hypot(sites[a]!.x - sites[b]!.x, sites[a]!.z - sites[b]!.z)
  const links = roadLinks(sites, spec.linkReach, spec.detour).sort((p, q) => apart(p) - apart(q))
  /** Where a road from `s` toward `other` leaves it: its gate nearest `other`, or its middle. */
  const endOf = (s: RoadSite, other: Point2): Point2 => {
    let best: Point2 = s
    let nearest = Infinity
    for (const g of s.gates ?? []) {
      const d = Math.hypot(g.x - other.x, g.z - other.z)
      if (d < nearest) [best, nearest] = [g, d]
    }
    return best
  }
  for (const [a, b] of links) {
    const sa = sites[a]!
    const sb = sites[b]!
    const ea = endOf(sa, sb)
    const eb = endOf(sb, sa)
    const cells = route(cellOf(ea.x, ea.z), cellOf(eb.x, eb.z))
    if (!cells) continue
    for (const c of cells) built[c] = 1
    const grid = cells.map((c): [number, number] => [field.x0 + (c % nx) * step, field.z0 + Math.floor(c / nx) * step])
    // A gate's road ends on the gate itself, not its cell's middle, so the street and the road meet.
    if (ea !== sa) grid[0] = [ea.x, ea.z]
    if (eb !== sb) grid[grid.length - 1] = [eb.x, eb.z]
    const line = smooth(grid)
    // Cut where it runs inside a site with no gates (its own streets take over); the search kept it
    // out of the gated ones. Painted roads also stop at water (a bridge carries them over); a cart's
    // route runs on over the bridge, and ends at water with none.
    let run: [number, number][] = []
    let wet: [number, number][] = []
    let way: [number, number, number][] = []
    const flush = () => {
      if (run.length > 1) roads.push({ points: run })
      run = []
    }
    const endRoute = () => {
      if (way.length * spec.sample > spec.shortestRoute) routes.push({ points: way })
      way = []
    }
    const points = resample(line, spec.sample)
    const banked = spec.banks ? banksOf(points, heightAt, sea + spec.shore, spec.banks, spec.longestBridge) : null
    for (let k = 0; k < points.length; k++) {
      const point = points[k]!
      const [x, z] = point
      if (sites.some((s) => !s.gates?.length && Math.hypot(x - s.x, z - s.z) < s.reach)) {
        flush()
        endRoute()
        wet = []
        continue
      }
      const h = heightAt(x, z)
      if (h < sea + spec.shore || banked?.[k]) {
        wet.push(point)
        continue
      }
      if (wet.length) {
        const from = run[run.length - 1] ?? wet[0]!
        // Wider water has no bridge: the road stops at both shores, a crossing by boat. The deck
        // meets the higher bank, so neither end leaves a step down onto it.
        if (Math.hypot(x - from[0], z - from[1]) <= spec.longestBridge) {
          const y = Math.max(sea + spec.deck, heightAt(from[0], from[1]), h) + spec.deckLift
          bridges.push({ from, to: point, y })
          for (const [wx, wz] of wet) way.push([wx, y, wz])
        } else endRoute()
        flush()
        wet = []
      }
      run.push(point)
      way.push([x, h, z])
    }
    flush()
    endRoute()
  }
  return { roads, bridges, routes }
}

/**
 * Which dry points of a road a bridge carries as well as its water (`RoadSpec.banks`): either side of
 * each stretch of water, the points up the bank while the ground climbs away from the water steeper
 * than `grade`, at most `reach` from the water's edge. A stretch keeps its banks only if the deck from
 * the top of one to the top of the other stays within `longest`.
 */
function banksOf(
  points: readonly (readonly [number, number])[],
  heightAt: (x: number, z: number) => number,
  land: number,
  banks: NonNullable<RoadSpec['banks']>,
  longest: number,
): Uint8Array {
  const n = points.length
  const h = points.map(([x, z]) => heightAt(x, z))
  const dry = h.map((y) => y >= land)
  const out = new Uint8Array(n)
  const apart = (a: number, b: number) => Math.hypot(points[a]![0] - points[b]![0], points[a]![1] - points[b]![1])
  /** The bank's top: the point up from the water's edge at `edge`, walking away by `dir`, where the ground stops climbing steeply. */
  const top = (edge: number, dir: 1 | -1) => {
    let k = edge
    for (;;) {
      const next = k + dir
      if (next < 0 || next >= n || !dry[next] || apart(edge, next) > banks.reach) return k
      if ((h[next]! - h[k]!) / apart(k, next) <= banks.grade) return k
      k = next
    }
  }
  for (let a = 0; a < n; a++) {
    if (dry[a]) continue
    let b = a
    while (b + 1 < n && !dry[b + 1]) b++
    // Water at either end of the road has no far bank: the road stops at its shore.
    if (a > 0 && b < n - 1) {
      let from = top(a - 1, -1)
      let to = top(b + 1, 1)
      // A deck is level: neither bank is carried above the other's top, or the deck would end in a drop
      // where it meets the lower one. The rest of the higher bank stays road.
      const level = Math.min(h[from]!, h[to]!)
      while (from < a - 1 && h[from]! > level) from++
      while (to > b + 1 && h[to]! > level) to--
      // The deck runs from top to top; the points between are carried.
      if (apart(from, to) <= longest) for (let k = from + 1; k < to; k++) out[k] = 1
    }
    a = b
  }
  return out
}

/**
 * How far every point lies from the nearest road, on a grid of `step` over the land, one byte a cell
 * (0 on a road's centreline, 255 at `reach` or further): for a shader that draws roads sharp at any
 * zoom, and for scatter that keeps trees off them.
 */
export interface RoadField {
  readonly data: Uint8Array
  readonly nx: number
  readonly nz: number
  readonly x0: number
  readonly z0: number
  readonly step: number
  /** Distance to the nearest road, up to `reach`. */
  distanceAt(x: number, z: number): number
}

/** The distance map of a network's roads over a field's extent; kept for the same roads and field, as it costs tens of milliseconds. */
export function roadField(field: Pick<HeightField, 'nx' | 'nz' | 'x0' | 'z0' | 'spacing'>, roads: readonly Road[], step: number, reach: number): RoadField {
  const kept = fields.get(roads)
  if (kept && kept.field === field && kept.step === step && kept.reach === reach) return kept.map
  const map = buildRoadField(field, roads, step, reach)
  fields.set(roads, { field, step, reach, map })
  return map
}

const fields = new WeakMap<readonly Road[], { readonly field: object; readonly step: number; readonly reach: number; readonly map: RoadField }>()

function buildRoadField(field: Pick<HeightField, 'nx' | 'nz' | 'x0' | 'z0' | 'spacing'>, roads: readonly Road[], step: number, reach: number): RoadField {
  const nx = Math.ceil(((field.nx - 1) * field.spacing) / step) + 1
  const nz = Math.ceil(((field.nz - 1) * field.spacing) / step) + 1
  const { x0, z0 } = field
  const data = new Uint8Array(nx * nz).fill(255)
  for (const road of roads) {
    const widen = road.widen ?? 0
    const out = reach + Math.max(0, widen)
    for (let k = 1; k < road.points.length; k++) {
      const [ax, az] = road.points[k - 1]!
      const [bx, bz] = road.points[k]!
      const len = Math.hypot(bx - ax, bz - az)
      const dx = len ? (bx - ax) / len : 0
      const dz = len ? (bz - az) / len : 0
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - out - x0) / step))
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx) + out - x0) / step))
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - out - z0) / step))
      const j1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz) + out - z0) / step))
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const px = x0 + i * step - ax
          const pz = z0 + j * step - az
          const along = Math.min(len, Math.max(0, px * dx + pz * dz))
          const d = Math.round((Math.min(reach, Math.max(0, Math.hypot(px - dx * along, pz - dz * along) - widen)) / reach) * 255)
          const c = j * nx + i
          if (d < data[c]!) data[c] = d
        }
      }
    }
  }
  return {
    data,
    nx,
    nz,
    x0,
    z0,
    step,
    distanceAt(x, z) {
      const i = Math.round((x - x0) / step)
      const j = Math.round((z - z0) / step)
      if (i < 0 || j < 0 || i >= nx || j >= nz) return reach
      return (data[j * nx + i]! / 255) * reach
    },
  }
}

/** Corners cut twice (Chaikin), so a grid route reads as a road, not a staircase; the ends stay put. */
function smooth(line: [number, number][]): [number, number][] {
  let out = line
  for (let pass = 0; pass < 2; pass++) {
    if (out.length < 3) return out
    const next: [number, number][] = [out[0]!]
    for (let k = 0; k < out.length - 1; k++) {
      const [ax, az] = out[k]!
      const [bx, bz] = out[k + 1]!
      next.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75])
    }
    next.push(out[out.length - 1]!)
    out = next
  }
  return out
}

/** Points along a line at most `step` apart. */
function resample(line: readonly [number, number][], step: number): [number, number][] {
  const out: [number, number][] = []
  for (let k = 0; k < line.length - 1; k++) {
    const [ax, az] = line[k]!
    const [bx, bz] = line[k + 1]!
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let s = 0; s < n; s++) out.push([ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n])
  }
  if (line.length) out.push(line[line.length - 1]!)
  return out
}
