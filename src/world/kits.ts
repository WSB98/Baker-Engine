import { vec, type Rgb, type Solid, type SolidVertex, type V3 } from '../art'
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

/*
 * The building kit (2026-12-18, for Ensonya RTS's street level, where a house seen from its own street
 * shows what its walls and roof are made of): the pieces a house's openings, roof and stack are built
 * from, standing out of its faces so their sides catch the light. Each takes the face it stands on
 * (`OnFace`) and sizes in world units; each default fits a house about 2.7 m to the storey at Ensonya's
 * scale (a metre is about 0.055 units), and a game at another scale passes its own.
 *
 * Which pieces a house gets, and in what, is the game's: a people's look (shutters on plastered
 * walls, stone surrounds on masonry), and its levels of detail (fewer bars and no ledges further off).
 */

/**
 * Where a piece stands on a wall: a point on its face (an opening's foot, its middle), the face looking
 * along +z turned `yaw` about y, as a `Solid`'s boxes turn.
 */
export interface OnFace {
  readonly at: V3
  readonly yaw: number
}

/** The point `x` across, `y` up and `z` out of a face, in the solid's frame. */
export function onFace(f: OnFace, x: number, y: number, z: number): V3 {
  const c = Math.cos(f.yaw)
  const s = Math.sin(f.yaw)
  return [f.at[0] + x * c + z * s, f.at[1] + y, f.at[2] - x * s + z * c]
}

/**
 * A block standing out of a face: `w` across and `h` up from its foot's middle at (`x`, `y`), from
 * `z0` out to `z0 + d`. Its back, against the wall, is left out: 10 triangles.
 */
export function proud(out: Solid, f: OnFace, x: number, y: number, w: number, h: number, d: number, p: Paint, z0 = 0): void {
  const c = (i: number, j: number, k: number): V3 => onFace(f, x + (i - 0.5) * w, y + j * h, z0 + k * d)
  const mid = onFace(f, x, y + h / 2, z0 + d / 2)
  out.quad(c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1), p.rgb, p.code, mid)
  out.quad(c(0, 0, 0), c(0, 0, 1), c(0, 1, 1), c(0, 1, 0), p.rgb, p.code, mid)
  out.quad(c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1), p.rgb, p.code, mid)
  out.quad(c(0, 1, 0), c(0, 1, 1), c(1, 1, 1), c(1, 1, 0), p.rgb, p.code, mid)
  out.quad(c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1), p.rgb, p.code, mid)
}

/** A casement's sizes: its frame's bar and depth, and its lights across and up (a cross window is 2 by 2). */
export interface CasementSizes {
  readonly bar?: number
  readonly depth?: number
  readonly lights?: readonly [number, number]
}

/**
 * A window's casement over an opening `w` by `h` whose foot's middle is `f.at`: jambs and a head round
 * it, a sill ledge under it a little wider and deeper than the frame, and mullions and transoms
 * between its lights, thinner and set back. Two lights up put the transom at 0.62 of the height, as a
 * cross window's is. 60 triangles for a cross window.
 */
export function casement(out: Solid, f: OnFace, w: number, h: number, frame: Paint, o: CasementSizes & { readonly sill?: Paint } = {}): void {
  const bar = o.bar ?? 0.007
  const d = o.depth ?? 0.003
  const [across, up] = o.lights ?? [2, 2]
  proud(out, f, -(w + bar) / 2, 0, bar, h + bar, d, frame)
  proud(out, f, (w + bar) / 2, 0, bar, h + bar, d, frame)
  proud(out, f, 0, h, w + 2 * bar, bar, d, frame)
  proud(out, f, 0, -bar * 0.8, w + 2 * bar + 0.006, bar * 0.8, d + 0.002, o.sill ?? frame)
  const thin = bar * 0.55
  for (let i = 1; i < across; i++) proud(out, f, -w / 2 + (i * w) / across, 0, thin, h, d * 0.6, frame)
  for (let j = 1; j < up; j++) proud(out, f, 0, (up === 2 ? 0.62 : j / up) * h - thin / 2, w, thin, d * 0.6, frame)
}

/**
 * A pair of plank shutters either side of an opening `w` by `h` (its foot's middle `f.at`), hung
 * `gap` past its edges and swung `open` radians out from closed (pi lies flat on the wall; the
 * default, 150 degrees, stands each leaf a little off it, so it throws a line of shade). With
 * `ledge`, two battens across each leaf on the side that faces out once it is open, as on a ledged
 * door. 24 triangles a pair, 72 with ledges.
 */
export function shutters(out: Solid, f: OnFace, w: number, h: number, leaf: Paint, o: { readonly open?: number; readonly gap?: number; readonly thick?: number; readonly ledge?: Paint } = {}): void {
  const a = o.open ?? 2.6
  const gap = o.gap ?? 0.008
  const t = o.thick ?? 0.0018
  const lw = w / 2
  for (const side of [-1, 1]) {
    // The leaf's run from its hinge, across (x) and out (z): toward the opening when closed.
    const dx = -side * Math.cos(a)
    const dz = Math.sin(a)
    const yaw = Math.atan2(-dz, dx)
    const hinge = side * (w / 2 + gap)
    const cx = hinge + (dx * lw) / 2
    const cz = (dz * lw) / 2 + t / 2
    out.box(onFace(f, cx, 0, cz), [lw, h, t], leaf.rgb, leaf.code, f.yaw + yaw)
    if (!o.ledge) continue
    // The leaf's own +z, out of the face it shows when closed; the battens go on whichever side faces out now.
    const nz = Math.cos(yaw)
    const nx = Math.sin(yaw)
    const k = nz >= 0 ? 1 : -1
    for (const share of [0.14, 0.76]) out.box(onFace(f, cx + k * nx * t, h * share, cz + k * nz * t), [lw * 0.86, h * 0.09, t], o.ledge.rgb, o.ledge.code, f.yaw + yaw)
  }
}

/**
 * A plank door's ironwork, on a door `w` by `h` (its foot's middle `f.at`): two strap hinges from its
 * hinged edge (`side`, -1 left) most of the way across, at a fifth and four fifths of its height, and
 * a ring pull by the other edge. 60 triangles.
 */
export function doorIron(out: Solid, f: OnFace, w: number, h: number, iron: Paint, side: -1 | 1 = -1): void {
  const strap = Math.max(0.002, h * 0.045)
  const reach = w * 0.78
  for (const share of [0.2, 0.8]) proud(out, f, side * (w / 2 - reach / 2), h * share - strap / 2, reach, strap, 0.0008, iron, 0.0004)
  // The ring: a loop of rod hanging from a boss, in the door's plane.
  const r = Math.max(0.0018, w * 0.07)
  const x = -side * (w / 2 - r * 2.2)
  const y = h * 0.46
  proud(out, f, x, y, r * 0.9, r * 0.9, 0.001, iron, 0.0004)
  const loop = Array.from({ length: 5 }, (_, k): V3 => {
    const t = (k / 5) * Math.PI * 2
    return onFace(f, x + Math.sin(t) * r, y - r + Math.cos(t) * r, 0.0018)
  })
  out.path(loop, r * 0.18, 3, iron.rgb, true)
}

/**
 * A pent roof: a lean-to of the roof's covering `w` wide over a door or a shop front, its back edge's
 * middle on the wall at `f.at`, running `reach` out and `drop` down, `thick` thick, on two brackets of
 * `timber` under its ends. 26 triangles.
 */
export function pentRoof(out: Solid, f: OnFace, w: number, reach: number, drop: number, cover: Paint, timber: Paint, thick = 0.003): void {
  const c = (i: number, top: boolean, z: number): V3 => onFace(f, (i - 0.5) * w, -drop * (z / reach) - (top ? 0 : thick), z)
  const mid = onFace(f, 0, -drop / 2 - thick / 2, reach / 2)
  out.quad(c(0, true, 0), c(1, true, 0), c(1, true, reach), c(0, true, reach), cover.rgb, cover.code, mid)
  out.quad(c(0, false, 0), c(0, false, reach), c(1, false, reach), c(1, false, 0), timber.rgb, timber.code, mid)
  out.quad(c(0, false, reach), c(0, true, reach), c(1, true, reach), c(1, false, reach), cover.rgb, cover.code, mid)
  for (const i of [0, 1]) out.quad(c(i, false, 0), c(i, true, 0), c(i, true, reach), c(i, false, reach), cover.rgb, cover.code, mid)
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - Math.min(0.006, w * 0.1))
    out.rod(onFace(f, x, -drop - reach * 1.1, 0.001), onFace(f, x, -drop * 0.8 - thick, reach * 0.8), thick * 0.5, thick * 0.5, 4, timber.rgb, timber.code)
  }
}

/** A dormer's sizes: its front's width and height, its roof's rise and overhang. */
export interface DormerSizes {
  readonly w: number
  readonly h: number
  readonly rise: number
  readonly overhang?: number
}

/**
 * A gabled dormer on a roof's slope: its front wall's foot's middle at `f.at`, looking along the
 * slope's fall, on a slope rising `pitch` (rise over run) behind it. Its front and cheeks, its own
 * small roof with the ridge running back into the slope, the gable over its front, and a window: a
 * glass light, and with `frame` a casement round it. Everything runs back until it is under the
 * slope, so no end shows. 17 triangles bare, 67 with its casement.
 */
export function dormer(out: Solid, f: OnFace, s: DormerSizes, pitch: number, paints: { readonly walls: Paint; readonly roof: Paint; readonly glass: Paint; readonly frame?: Paint }): void {
  const { w, h, rise } = s
  const over = s.overhang ?? w * 0.12
  // Back far enough that the ridge is under the slope there.
  const back = -((h + rise) / pitch) * 1.05
  const p = (x: number, y: number, z: number) => onFace(f, x, y, z)
  const inside = p(0, h / 2, back / 2)
  const { walls, roof } = paints
  out.quad(p(-w / 2, 0, 0), p(w / 2, 0, 0), p(w / 2, h, 0), p(-w / 2, h, 0), walls.rgb, walls.code, inside)
  for (const sx of [-1, 1]) out.quad(p((sx * w) / 2, 0, 0), p((sx * w) / 2, 0, back), p((sx * w) / 2, h, back), p((sx * w) / 2, h, 0), walls.rgb, walls.code, inside)
  out.face(p(-w / 2, h, 0), p(w / 2, h, 0), p(0, h + rise, 0), walls.rgb, walls.code, inside)
  // Its roof's slopes, eaves dropped so the slope passes through the cheeks' tops, and their edge's thickness at the front.
  const ex = w / 2 + over
  const drop = (rise * over) / (w / 2)
  const thick = Math.min(0.003, rise * 0.15)
  const under = p(0, h - drop - 1, 0)
  for (const sx of [-1, 1]) {
    out.quad(p(sx * ex, h - drop, back), p(sx * ex, h - drop, over), p(0, h + rise, over), p(0, h + rise, back), roof.rgb, roof.code, under)
    out.quad(p(sx * ex, h - drop - thick, over), p(0, h + rise - thick, over), p(0, h + rise, over), p(sx * ex, h - drop, over), roof.rgb, roof.code, p(0, h, 0))
  }
  // The window: two thirds of the front, a little above its foot.
  const ww = w * 0.6
  const wh = h * 0.62
  const at = onFace(f, 0, h * 0.18, 0.0005)
  const glass: OnFace = { at, yaw: f.yaw }
  out.quad(onFace(glass, -ww / 2, 0, 0), onFace(glass, ww / 2, 0, 0), onFace(glass, ww / 2, wh, 0), onFace(glass, -ww / 2, wh, 0), paints.glass.rgb, paints.glass.code, onFace(glass, 0, wh / 2, -1))
  if (paints.frame) casement(out, glass, ww, wh, paints.frame, { bar: Math.min(0.006, w * 0.08), lights: [2, 1] })
}

/** A roof's slope: its eave from left to right, and its ridge above them, left to right (one point twice: a hip's end). */
export interface RoofSlope {
  readonly eave: readonly [V3, V3]
  readonly ridge: readonly [V3, V3]
}

/** How a slope's courses are laid: course and piece, up and across the slope; how proud a butt stands; how much the pieces' tones vary. */
export interface Courses {
  readonly course: number
  readonly butt: number
  /** Each course in pieces this wide, each its own tone; leave out for a course in one strip. */
  readonly piece?: number
  /** With pieces: each piece's butt proud by its own share of `butt` (0.8 to 1.25) and a little up or down, so the courses' lines and a verge's ends are ragged. */
  readonly ragged?: boolean
  readonly jitter?: number
  readonly seed?: number
}

/** A seeded share, 0 to 1, of three whole numbers: the same piece the same tone at every level. */
const share = (a: number, b: number, c: number): number => {
  const h = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453
  return h - Math.floor(h)
}

/**
 * A slope's covering laid in courses over it (tiles, slates, shingles): each course a wedge whose lower
 * edge, the butt, stands `butt` proud of the slope and whose upper edge lies on it, under the butt of
 * the course above, so every course line is a step that turns with the light and a verge's or hip's
 * edge shows each course's end. Up close each course is in pieces, each its own tone and, `ragged`,
 * its own butt. Drawn without a surface (`code` 0): the courses are the geometry's, and a pattern laid
 * by height would cross them. Each piece darkens up its course into the shade of the butt above, its
 * butt and ends a shade darker still. 4 triangles a piece, and one at each end of a course.
 */
export function roofCourses(out: Solid, s: RoofSlope, rgb: Rgb, c: Courses): void {
  const [e0, e1] = s.eave
  const [r0, r1] = s.ridge
  const mid = (a: V3, b: V3): V3 => vec.lerp(a, b, 0.5)
  const fall = vec.sub(mid(r0, r1), mid(e0, e1))
  const length = Math.hypot(...fall)
  if (length < 1e-6) return
  const n = vec.unit(vec.cross(vec.sub(e1, e0), fall))
  const up = n[1] < 0 ? vec.neg(n) : n
  const courses = Math.max(1, Math.round(length / c.course))
  const jitter = c.jitter ?? 0.14
  const seed = c.seed ?? 0
  const lift = (p: V3, by: number): V3 => [p[0] + up[0] * by, p[1] + up[1] * by, p[2] + up[2] * by]
  const tone = (k: number, f: number): Rgb => [rgb[0] * k * f, rgb[1] * k * f, rgb[2] * k * f]
  for (let k = 0; k < courses; k++) {
    const t0 = k / courses
    const t1 = (k + 1) / courses
    const [a0, b0] = [vec.lerp(e0, r0, t0), vec.lerp(e1, r1, t0)]
    const [a1, b1] = [vec.lerp(e0, r0, t1), vec.lerp(e1, r1, t1)]
    const across = Math.hypot(...vec.sub(b0, a0))
    if (across < 1e-6) continue
    const pieces = c.piece ? Math.max(1, Math.round(across / c.piece)) : 1
    // A running bond: every other course's joints fall half a piece over.
    const offset = c.piece && k % 2 ? 0.5 / pieces : 0
    const cuts = [0, ...Array.from({ length: pieces - (offset ? 0 : 1) }, (_, i) => (i + 1) / pieces - offset), 1]
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [u0, u1] = [cuts[i]!, cuts[i + 1]!]
      if (u1 - u0 < 1e-6) continue
      const r = share(seed, k, i)
      const b = c.butt * (c.ragged ? 0.8 + 0.45 * share(seed + 1, k, i) : 1)
      // A ragged piece's butt a little up or down the slope: a tenth of its course either way.
      const drop = c.ragged ? (share(seed + 2, k, i) - 0.5) * 0.2 * (t1 - t0) : 0
      const lo = (u: number): V3 => vec.lerp(vec.lerp(e0, r0, t0 + drop), vec.lerp(e1, r1, t0 + drop), u)
      const hi = (u: number): V3 => vec.lerp(a1, b1, u)
      const k1 = 1 + (r - 0.5) * jitter
      const [p0, p1] = [lift(lo(u0), b), lift(lo(u1), b)]
      const [q0, q1] = [hi(u0), hi(u1)]
      const [f0, f1] = [lo(u0), lo(u1)]
      // The top: lit at its butt, in the next course's shade at its head; wound to face up.
      const nTop = vec.unit(vec.cross(vec.sub(p1, p0), vec.sub(q0, p0)))
      const top = nTop[1] < 0 ? vec.neg(nTop) : nTop
      const lit = tone(k1, 1)
      const shade = tone(k1, 0.8)
      const upward = (a: SolidVertex, b: SolidVertex, d: SolidVertex) => (vec.dot(vec.cross(vec.sub(b.p, a.p), vec.sub(d.p, a.p)), top) > 0 ? out.tri(a, b, d, 0) : out.tri(a, d, b, 0))
      upward({ p: p0, n: top, c: lit }, { p: p1, n: top, c: lit }, { p: q1, n: top, c: shade })
      upward({ p: p0, n: top, c: lit }, { p: q1, n: top, c: shade }, { p: q0, n: top, c: shade })
      // The butt, facing down the slope, and the course's ends at the slope's edges: between two
      // pieces the wedge's side is a sliver over the slope's own colour, left out.
      const inside = vec.lerp(mid(f0, f1), mid(q0, q1), 0.5)
      out.quad(f0, f1, p1, p0, tone(k1, 0.62), 0, lift(inside, b * 0.5))
      if (i === 0) out.face(f0, p0, q0, tone(k1, 0.72), 0, mid(f1, q1))
      if (i + 2 === cuts.length) out.face(f1, p1, q1, tone(k1, 0.72), 0, mid(f0, q0))
    }
  }
}

/**
 * A roof's ridge from `a` to `b`: round ridge tiles `r` round, each `piece` long, its lower end lapping
 * the next a little proud of it; without `piece`, one roll (a slate roof's stone or lead ridge). Half
 * of each lies in the roof. 20 triangles a tile.
 */
export function ridgeRoll(out: Solid, a: V3, b: V3, r: number, p: Paint, piece?: number): void {
  const n = piece ? Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / piece)) : 1
  for (let k = 0; k < n; k++) out.rod(vec.lerp(a, b, k / n), vec.lerp(a, b, (k + 1) / n), r * (piece ? 1.12 : 1), r, 5, p.rgb, p.code, true)
}

/**
 * The top of a chimney stack `w` by `d` (turned `yaw`), its top's middle at `top`: two courses
 * oversailing the stack, the upper further out, and `pots` clay pots in a row along its longer side,
 * each with a collar at its mouth. The middle pot, or the only one, stands on the stack's middle,
 * where a game's smoke rises. 24 triangles and 36 a pot.
 */
export function stackTop(out: Solid, top: V3, w: number, d: number, yaw: number, stone: Paint, pot: Paint, pots = 1): void {
  const [x, y, z] = top
  out.box([x, y - 0.014, z], [w + 0.007, 0.006, d + 0.007], stone.rgb, stone.code, yaw)
  out.box([x, y - 0.008, z], [w + 0.013, 0.008, d + 0.013], stone.rgb, stone.code, yaw)
  const along = w >= d ? w : d
  const turn = w >= d ? yaw : yaw + Math.PI / 2
  for (let k = 0; k < pots; k++) {
    const off = pots > 1 ? (k / (pots - 1) - 0.5) * (along - 0.02) : 0
    const at: V3 = [x + off * Math.cos(turn), y, z - off * Math.sin(turn)]
    out.rod(at, [at[0], at[1] + 0.026, at[2]], 0.0095, 0.0075, 6, pot.rgb, pot.code)
    out.rod([at[0], at[1] + 0.024, at[2]], [at[0], at[1] + 0.03, at[2]], 0.009, 0.009, 6, pot.rgb, pot.code, true)
  }
}
