import { vec, type Solid, type V3 } from '../art'
import type { Paint } from './materials'

/*
 * Building kits: the parts a wooden ship (or a boat, a barge, a cart's bed) is made of, drawn into a
 * `Solid` in `Paint`s (`materials.ts`). Three kits, as Ensonya RTS's cog was built from them
 * (2026-12-17): hull planking (`Hull`, from a ship's lines), rigging (`rope`, `shrouds`) and deck
 * fittings (`cask`, `crate`, `hatch`, `anchor`, `lantern`). Sizes are world units; each default is
 * the cog's (about 14 m long at 0.78 units), and a bigger ship passes its own.
 *
 * Levels of detail are the caller's: a far level simply calls fewer kits, with fewer stations.
 */

/**
 * A hull's lines: half its length; along it, `t` from -1 (stern) to 1 (bow), the sheer's height (its
 * top edge), the keel's and half the beam at the sheer; a half-section from the keel up to the sheer
 * as (share of the half-beam, share of the depth); the bulwark's height over the deck and its
 * thickness.
 */
export interface HullLines {
  readonly half: number
  readonly sheerAt: (t: number) => number
  readonly keelAt: (t: number) => number
  readonly beamAt: (t: number) => number
  readonly profile: readonly (readonly [number, number])[]
  readonly bulwark: number
  readonly thickness: number
}

/** `n` stations along a hull, `t` from -1 to 1, closer together toward the ends where it curves most. */
export const stations = (n: number): number[] => Array.from({ length: n }, (_, k) => Math.sin((k / (n - 1) - 0.5) * Math.PI))

/** Hull planking: a lofted hull from its lines, and what is built along it. */
export class Hull {
  constructor(readonly lines: HullLines) {}

  /** The hull's point at station `t`, profile row `k` (fractional between rows), side `s` (-1 port, 1 starboard). */
  at(t: number, k: number, s: number): V3 {
    const { profile, keelAt, sheerAt, beamAt, half } = this.lines
    const k0 = Math.min(profile.length - 1, Math.floor(k))
    const [a, b] = [profile[k0]!, profile[Math.min(profile.length - 1, k0 + 1)]!]
    const f = k - k0
    const [w, h] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    const keel = keelAt(t)
    return [s * beamAt(t) * w, keel + (sheerAt(t) - keel) * h, t * half]
  }

  /** The deck's height at station `t`: the bulwark's height under the sheer. */
  deckAt(t: number): number {
    return this.lines.sheerAt(t) - this.lines.bulwark
  }

  /** Half the width inside the bulwark at station `t`. */
  insideAt(t: number): number {
    const { beamAt, profile, thickness } = this.lines
    return beamAt(t) * profile[profile.length - 1]![0] - thickness
  }

  /**
   * The planking: each station's section from the port sheer down round the keel and up to the
   * starboard sheer, as one smooth sheet over the profile `rows` (indexes, from the keel up), each
   * strake in `strakes[row]`'s colour (one surface, the first strake's); the stern closed flat by a
   * transom.
   */
  plank(out: Solid, ts: readonly number[], rows: readonly number[], strakes: readonly Paint[], transom: Paint): void {
    const top = rows.length - 1
    const grid = ts.map((t) => [...rows.map((k) => this.at(t, k, -1)).reverse(), ...rows.slice(1).map((k) => this.at(t, k, 1))])
    const strake = (col: number): number => rows[Math.min(rows.length - 2, col < top ? top - 1 - col : col - top)]!
    out.sheet(grid, (_, col) => strakes[Math.min(strakes.length - 1, strake(col))]!.rgb, strakes[0]!.code, 1)
    const stern = grid[0]!
    const { keelAt, sheerAt, half } = this.lines
    const mid: V3 = [0, (keelAt(-1) + sheerAt(-1)) / 2, -half]
    for (let j = 0; j + 1 < stern.length; j++) out.face(mid, stern[j]!, stern[j + 1]!, transom.rgb, transom.code, [0, mid[1], 0])
  }

  /** The keel's own timber under the hull, `width` wide and `depth` deep, most of the hull's length. */
  keel(out: Solid, p: Paint, width = 0.012, depth = 0.014): void {
    const { half } = this.lines
    out.box([0, depth * 0.15 - depth, -0.05 * half], [width, depth, half * 1.6], p.rgb, p.code)
  }

  /**
   * The deck inside the bulwark; with `bulwark`, the bulwark's inner face toward the deck and the rail's
   * cap over the planks' edge.
   */
  deck(out: Solid, ts: readonly number[], deck: Paint, bulwark?: { readonly inside: Paint; readonly rail: Paint }): void {
    const { half, sheerAt, profile } = this.lines
    const side = (s: number) => ts.map((t): V3 => [s * this.insideAt(t), this.deckAt(t), t * half])
    const [left, right] = [side(-1), side(1)]
    for (let i = 0; i + 1 < ts.length; i++) out.quad(left[i]!, right[i]!, right[i + 1]!, left[i + 1]!, deck.rgb, deck.code, [0, -1, left[i]![2]])
    if (!bulwark) return
    const top = profile.length - 1
    for (const s of [-1, 1]) {
      for (let i = 0; i + 1 < ts.length; i++) {
        const [t0, t1] = [ts[i]!, ts[i + 1]!]
        const in0: V3 = [s * this.insideAt(t0), sheerAt(t0), t0 * half]
        const in1: V3 = [s * this.insideAt(t1), sheerAt(t1), t1 * half]
        const lo0: V3 = [s * this.insideAt(t0), this.deckAt(t0), t0 * half]
        const lo1: V3 = [s * this.insideAt(t1), this.deckAt(t1), t1 * half]
        out.quad(lo0, lo1, in1, in0, bulwark.inside.rgb, bulwark.inside.code, [s * 2, this.deckAt(t0), t0 * half])
        out.quad(in0, in1, this.at(t1, top, s), this.at(t0, top, s), bulwark.rail.rgb, bulwark.rail.code, [0, -1, t0 * half])
      }
    }
  }

  /**
   * A wale: a heavy timber along each side at profile row `row` (fractional), standing proud of the
   * planks by `r`; with `beamEnds`, the deck beams' ends showing through the hull just above it at
   * those stations, as a cog's do.
   */
  wale(out: Solid, ts: readonly number[], row: number, p: Paint, r = 0.0045, beamEnds: readonly number[] = []): void {
    for (const s of [-1, 1]) {
      const along = ts.filter((t) => t > -0.97 && t < 0.93).map((t): V3 => {
        const a = this.at(t, row, s)
        return [a[0] + s * r * 0.67, a[1], a[2]]
      })
      out.path(along, r, 3, p.rgb)
      for (const t of beamEnds) {
        const [x, y, z] = this.at(t, Math.ceil(row), s)
        out.box([x + s * r, y + r, z], [r * 3.5, r * 2.7, r * 2.7], p.rgb, p.code)
      }
    }
  }

  /**
   * A castle from station `from` to `to`: a raised deck `rise` over the sheer on its walls, `narrow` of
   * the beam wide; with `rail`, a rail on posts round its top.
   */
  castle(out: Solid, from: number, to: number, rise: number, narrow: number, walls: Paint, rail?: Paint): void {
    const { half, sheerAt, beamAt } = this.lines
    const [z0, z1] = [from * half, to * half]
    const t = (from + to) / 2
    const width = 2 * beamAt(t) * narrow
    const floor = this.deckAt(t)
    out.box([0, floor, (z0 + z1) / 2], [width, sheerAt(t) - floor + rise, z1 - z0], walls.rgb, walls.code)
    if (!rail) return
    const y = sheerAt(t) + rise
    for (const x of [-width / 2, width / 2]) {
      out.box([x, y + 0.028, (z0 + z1) / 2], [0.006, 0.006, z1 - z0], rail.rgb, rail.code)
      for (const z of [z0 + 0.004, (z0 + z1) / 2, z1 - 0.004]) out.box([x, y, z], [0.005, 0.03, 0.005], rail.rgb)
    }
    for (const z of [z0 + 0.003, z1 - 0.003]) out.box([0, y + 0.028, z], [width, 0.006, 0.006], rail.rgb, rail.code)
  }

  /** A rudder hung on the sternpost, `width` thick and `depth` fore and aft. */
  rudder(out: Solid, p: Paint, width = 0.012, depth = 0.05): void {
    const { half, sheerAt } = this.lines
    out.box([0, 0, -half - depth * 0.44], [width, sheerAt(-1) + 0.01, depth], p.rgb, p.code)
  }
}

/** A rope (or a stay, a sheet, a lift) from `a` to `b`, `r` thick, three-sided: thin lines need no more. */
export function rope(out: Solid, a: V3, b: V3, p: Paint, r = 0.0022): void {
  out.rod(a, b, r, r, 3, p.rgb)
}

/**
 * Shrouds from `head` (the masthead, on one side) down to each of `feet` at the rail; with `ratlines`,
 * rungs across them at those shares of the way up; with `chainPlate`, each shroud's deadeye and iron
 * down the hull's side outside its foot.
 */
export function shrouds(out: Solid, head: V3, feet: readonly V3[], p: Paint, o: { readonly ratlines?: readonly number[]; readonly chainPlate?: Paint; readonly r?: number } = {}): void {
  const r = o.r ?? 0.0022
  for (const foot of feet) {
    rope(out, head, foot, p, r)
    if (o.chainPlate) out.box([foot[0] + Math.sign(foot[0]) * 0.004, foot[1] - 0.016, foot[2]], [0.005, 0.02, 0.008], o.chainPlate.rgb, o.chainPlate.code)
  }
  for (const f of o.ratlines ?? []) {
    for (let k = 0; k + 1 < feet.length; k++) rope(out, vec.lerp(feet[k]!, head, f), vec.lerp(feet[k + 1]!, head, f), p, r * 0.64)
  }
}

/** A cask standing on `foot`, `r` round and `h` high, two hoops round it. */
export function cask(out: Solid, foot: V3, wood: Paint, hoop: Paint, r = 0.017, h = 0.04): void {
  const [x, y, z] = foot
  out.rod([x, y, z], [x, y + h, z], r, r, 7, wood.rgb, wood.code, true)
  for (const k of [0.2, 0.725]) out.rod([x, y + h * k, z], [x, y + h * (k + 0.075), z], r * 1.047, r * 1.047, 7, hoop.rgb)
}

/** A crate standing on `foot`, turned `yaw` about y. */
export function crate(out: Solid, foot: V3, size: V3, p: Paint, yaw = 0): void {
  out.box(foot, size, p.rgb, p.code, yaw)
}

/** A hatch over a hold, lying on the deck at `foot`. */
export function hatch(out: Solid, foot: V3, size: V3, p: Paint): void {
  out.box(foot, size, p.rgb, p.code)
}

/**
 * An anchor catted at a bow: hung from `top` by its shank, `length` long, its stock across fore and aft
 * and its two arms turned up.
 */
export function anchor(out: Solid, top: V3, iron: Paint, stock: Paint, length = 0.07): void {
  const [x, y, z] = top
  const arm = length * 0.31
  out.rod([x, y, z], [x, y - length, z], length * 0.05, length * 0.05, 4, iron.rgb)
  out.rod([x, y - 0.004, z - length * 0.36], [x, y - 0.004, z + length * 0.36], length * 0.043, length * 0.043, 4, stock.rgb, stock.code)
  for (const s of [-1, 1]) out.rod([x, y - length, z], [x, y - length + arm * 0.9, z + s * arm], length * 0.043, length * 0.021, 4, iron.rgb)
}

/** A lantern's glass, its middle at `at`; with `post`, standing on a post `post.length` long. */
export function lantern(out: Solid, at: V3, glass: Paint, post?: { readonly paint: Paint; readonly length: number }): void {
  const [x, y, z] = at
  out.box([x, y - 0.012, z], [0.016, 0.022, 0.016], glass.rgb, glass.code)
  if (post) out.rod([x, y - 0.012 - post.length, z], [x, y - 0.012, z], 0.003, 0.003, 4, post.paint.rgb)
}
