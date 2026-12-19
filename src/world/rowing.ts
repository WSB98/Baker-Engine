import type { Solid, V3 } from '../art'
import type { Paint } from './materials'

/*
 * Rowing (added 2026-12-18, for Ensonya RTS's marsh skiffs): an oar's build, the stroke a pair of
 * sculls is pulled through, and a crank that rows: one turn of a shaft across the boat carries each
 * oar's inboard end round a circle, so the blade digs in and pulls aft on half the turn and lifts
 * clear forward on the other. Closed forms of a phase or an angle, nothing stepped; sizes are the
 * caller's units, every default a design choice.
 *
 * A boat's frame here is x across (starboard positive), y up, z toward the bow; the water at y = 0.
 */

/** An oar: the handle at its inboard end, the loom, the blade at its outboard end. */
export interface OarSizes {
  /** Handle to blade tip. */
  readonly length: number
  /** The loom's radius, and the handle's share of the length. */
  readonly loom: number
  readonly handle: number
  /** The blade's share of the length, its width and its thickness. */
  readonly blade: number
  readonly width: number
  readonly thick: number
}

/**
 * An oar from its handle at the origin out along +z to its blade tip at `length`, the blade's broad
 * face across y, so that a matrix turning +z along the oar and +y up stands the blade square to the
 * water it pulls. The handle is thinner than the loom; the loom tapers into the blade.
 */
export function oar(out: Solid, s: OarSizes, wood: Paint, blade: Paint = wood, sides = 5): void {
  const handle = s.length * s.handle
  const neck = s.length * (1 - s.blade)
  out.rod([0, 0, 0], [0, 0, handle], s.loom * 0.75, s.loom * 0.75, sides, wood.rgb, wood.code, true)
  out.rod([0, 0, handle], [0, 0, neck], s.loom, s.loom * 0.7, sides, wood.rgb, wood.code)
  out.box([0, -s.width / 2, (neck + s.length) / 2], [s.thick, s.width, s.length - neck], blade.rgb, blade.code)
}

/**
 * A stroke: the share of the turn spent pulling (the drive; the rest is the recovery), how far the
 * blade swings toward the bow at the catch and toward the stern at the finish, radians from square
 * across the boat, and how far it is lifted clear on the recovery and dipped in the drive, radians.
 */
export interface StrokeSizes {
  readonly drive: number
  readonly reach: number
  readonly finish: number
  readonly lift: number
  readonly dip: number
}

/** A sculler's easy stroke. */
export const STROKE: StrokeSizes = { drive: 0.42, reach: 0.65, finish: 0.45, lift: 0.14, dip: 0.12 }

/** Where an oar is in its stroke: `sweep`, the blade toward the bow (radians, + forward); `lift`, the blade raised (radians, - in the water). */
export interface Stroked {
  readonly sweep: number
  readonly lift: number
  /** 1 through the drive, easing to 0 at the catch and the finish: how hard the oar pulls. */
  readonly pull: number
}

const ease = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)))
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * The stroke at `phase` (radians, one stroke a turn; 0 the catch): through the drive the blade, in
 * the water, swings from the catch to the finish; at the finish it lifts clear, swings back over the
 * recovery, and drops in again at the catch. Smooth through every turn.
 */
export function strokeAt(phase: number, s: StrokeSizes = STROKE): Stroked {
  const u = phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI))
  const sweep = u < s.drive ? s.reach - (s.reach + s.finish) * ease(u / s.drive) : -s.finish + (s.reach + s.finish) * ease((u - s.drive) / (1 - s.drive))
  // In the water through the drive, the blade going in and coming out over `edge` of a turn
  // straddling the catch and the finish (measured from half an edge before the catch).
  const edge = 0.06
  const v = u + edge / 2 - Math.floor(u + edge / 2)
  const pull = smooth(0, edge, v) * (1 - smooth(s.drive, s.drive + edge, v))
  return { sweep, lift: s.lift - (s.lift + s.dip) * pull, pull }
}

/**
 * A crank that rows, in a boat's frame: a shaft across the boat at `shaft` (height and station; it
 * runs along x), a crank at each end `throw` from it carrying the inboard end of an oar at
 * x = +-`span`, and the oar passing through a swivelling sleeve on a thole at `thole` (starboard; the
 * port one mirrored). Turning the shaft drives the oar's end round its circle; the oar, held in the
 * sleeve, pivots there, so the blade traces the circle turned over and scaled out: in the water and
 * moving aft while the crank pin is over the shaft and moving forward, clear and moving forward
 * while it is under. A grip `grip` from the shaft amidships, in line with the end cranks, takes the
 * rower's hands on a bar `bar` either side of the middle. The blade's loop is the pin's circle
 * turned over and scaled by the oar's length outboard of the thole over its length inboard.
 */
export interface CrankSizes {
  readonly shaft: readonly [y: number, z: number]
  readonly span: number
  readonly throw: number
  readonly grip: number
  readonly bar: number
  readonly thole: V3
  readonly oar: OarSizes
}

/** An oar driven by a crank at a turn: its inboard end (on the crank pin), its blade tip, and the unit direction from one to the other. */
export interface Cranked {
  readonly pin: V3
  readonly tip: V3
  readonly along: V3
}

/**
 * The crank pin at `angle` (radians; 0 under the shaft, a quarter turn aft of it, half over it, so it
 * goes forward over the top): `side` 1 starboard, -1 port. The crank drawn by `crank` turned about x
 * by `angle` puts its pins here.
 */
export function crankPin(c: CrankSizes, angle: number, side: 1 | -1): V3 {
  return [side * c.span, c.shaft[0] - c.throw * Math.cos(angle), c.shaft[1] - c.throw * Math.sin(angle)]
}

/** The rower's grip at `angle`: amidships, on the same throw's line as the end cranks. */
export function crankGrip(c: CrankSizes, angle: number): V3 {
  return [0, c.shaft[0] - c.grip * Math.cos(angle), c.shaft[1] - c.grip * Math.sin(angle)]
}

/** The oar on `side` with the crank at `angle`: from its pin through the thole's sleeve, out to its full length. */
export function crankOar(c: CrankSizes, angle: number, side: 1 | -1): Cranked {
  const pin = crankPin(c, angle, side)
  const thole: V3 = [side * c.thole[0], c.thole[1], c.thole[2]]
  const d: V3 = [thole[0] - pin[0], thole[1] - pin[1], thole[2] - pin[2]]
  const n = Math.hypot(d[0], d[1], d[2])
  const along: V3 = [d[0] / n, d[1] / n, d[2] / n]
  const L = c.oar.length
  return { pin, tip: [pin[0] + along[0] * L, pin[1] + along[1] * L, pin[2] + along[2] * L], along }
}

/**
 * The crank's turning part, drawn at angle 0 about its own shaft (the x axis through the origin), to
 * be turned about x by the crank's angle and set at `shaft`: the shaft across, a web out to each end
 * pin and to the grip, the pins and the grip bar. `wood` for the shaft, `iron` for the webs and pins.
 */
export function crank(out: Solid, c: CrankSizes, wood: Paint, iron: Paint, r = c.oar.loom * 1.1, sides = 5): void {
  const pinAt = (x: number, t: number): V3 => [x, -t, 0]
  out.rod([-c.span - r * 2, 0, 0], [c.span + r * 2, 0, 0], r, r, sides, wood.rgb, wood.code, true)
  for (const x of [-c.span, c.span]) {
    out.box([x, -c.throw - r, 0], [r * 1.4, c.throw + r * 2, r * 1.6], iron.rgb, iron.code)
    out.rod(pinAt(x - r * 2, c.throw), pinAt(x + r * 2, c.throw), r * 0.7, r * 0.7, sides, iron.rgb, iron.code, true)
  }
  // The grip: a web each side of the rower's hands and the bar between.
  const half = c.bar + r * 2
  for (const x of [-half, half]) out.box([x, -c.grip - r, 0], [r * 1.4, c.grip + r * 2, r * 1.6], iron.rgb, iron.code)
  out.rod(pinAt(-half, c.grip), pinAt(half, c.grip), r * 0.9, r * 0.9, sides, wood.rgb, wood.code, true)
}
