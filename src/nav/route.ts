import { nearestAngle, smoothstep } from '../math'
import { distance, type Point2 } from './graph'

/** Where a walker is along a route: position and heading (radians, 0 faces +z, turning toward +x). */
export interface RoutePoint {
  readonly x: number
  readonly z: number
  readonly heading: number
}

/**
 * A polyline sampled by distance travelled: the locomotion primitive. Ambient movers are closed-form
 * (`at(speed * t + offset)`), so any moment can be drawn without having simulated the ones before it,
 * which is what keeps a frozen or scrubbed clock and a skipped frame exact.
 *
 * The path itself has corners, but the heading doesn't snap at them: it turns across `corner` units
 * either side of each one (less where a leg is short), so a walker, a duck or a towed banner swings
 * round instead of jumping to the next leg's direction.
 *
 * With `round`, the position rounds the corner too, over the same span: a curve from `corner` before
 * the point to `corner` after it, cutting inside the point by up to 0.35 `corner` (at a right angle),
 * and the heading is the curve's own direction, so a body faces the way it moves all round. Without
 * it the position keeps to the sharp polyline while the heading swings early, and a body slides
 * sideways across the span. The distance `at` takes still counts along the legs, so a mover at a
 * steady pace goes round a little slower than it walks (0.71 of it at a right angle's middle), and
 * the corner is the same for any frame.
 */
export class Route {
  readonly length: number
  private readonly marks: Float64Array
  private readonly ring: readonly Point2[]
  /** Each leg's heading, and how far either side of each point its turn spreads. */
  private readonly headings: Float64Array
  private readonly turns: Float64Array
  /** Whether the corner at the start of each leg is rounded (`round`). */
  private readonly rounds: Uint8Array

  constructor(
    readonly points: readonly Point2[],
    /** A loop joins its last point back to its first, and `at` wraps; an open route clamps at its ends. */
    readonly closed = false,
    /** How far either side of a corner its turn spreads, in the route's units. Default 1 (a metre, in a park). */
    corner = 1,
    /**
     * Round the position over each corner's span as well as the heading: every corner, or those a
     * check allows, given the curve's start, the corner's point (the curve's control) and its end (a
     * game keeps a curve off its walls). Default off: the sharp polyline.
     */
    round: boolean | ((from: Point2, at: Point2, to: Point2) => boolean) = false,
  ) {
    if (points.length < 2) throw new Error('A route needs at least two points')
    const ring = closed ? [...points, points[0]!] : points
    this.ring = ring
    const legs = ring.length - 1
    this.marks = new Float64Array(ring.length)
    this.headings = new Float64Array(legs)
    for (let i = 1; i < ring.length; i++) {
      this.marks[i] = this.marks[i - 1]! + distance(ring[i - 1]!, ring[i]!)
      this.headings[i - 1] = Math.atan2(ring[i]!.x - ring[i - 1]!.x, ring[i]!.z - ring[i - 1]!.z)
    }
    this.length = this.marks[ring.length - 1]!
    // turns[i] is the corner at the start of leg i. An open route's ends have none; a loop's first point does.
    const leg = (i: number) => this.marks[i + 1]! - this.marks[i]!
    this.turns = new Float64Array(legs)
    for (let i = 0; i < legs; i++) {
      const prev = i > 0 ? i - 1 : closed ? legs - 1 : -1
      this.turns[i] = prev < 0 ? 0 : Math.min(corner, leg(prev) / 2, leg(i) / 2)
    }
    this.rounds = new Uint8Array(legs)
    if (round === false) return
    for (let i = 0; i < legs; i++) {
      const r = this.turns[i]!
      if (r <= 0) continue
      const at = ring[i]!
      const from = this.headings[(i - 1 + legs) % legs]!
      const to = this.headings[i]!
      const start = { x: at.x - r * Math.sin(from), z: at.z - r * Math.cos(from) }
      const end = { x: at.x + r * Math.sin(to), z: at.z + r * Math.cos(to) }
      this.rounds[i] = round === true || round(start, at, end) ? 1 : 0
    }
  }

  /** Where the route is `d` along it. Written into `out` when given, so a mover sampled every frame allocates nothing. */
  at(d: number, out: { x: number; z: number; heading: number } = { x: 0, z: 0, heading: 0 }): RoutePoint {
    const { ring } = this
    const s = this.closed ? ((d % this.length) + this.length) % this.length : Math.min(this.length, Math.max(0, d))
    let i = 1
    while (i < this.marks.length - 1 && this.marks[i]! < s) i++
    const a = ring[i - 1]!
    const b = ring[i]!
    const span = this.marks[i]! - this.marks[i - 1]!
    const k = span > 0 ? (s - this.marks[i - 1]!) / span : 0
    const into = s - this.marks[i - 1]!
    const left = this.marks[i]! - s
    if (this.rounded(i - 1, into, left, out)) return out
    out.x = a.x + (b.x - a.x) * k
    out.z = a.z + (b.z - a.z) * k
    out.heading = this.heading(i - 1, into, left)
    return out
  }

  /**
   * Within a corner's span of leg `leg`, writes the rounded place and heading and says so. The curve
   * is a quadratic one with the corner's point as its control: it leaves the leg before along its line
   * and joins the next along its line, so place and heading run on into the straight unbroken.
   */
  private rounded(leg: number, into: number, left: number, out: { x: number; z: number; heading: number }): boolean {
    const legs = this.headings.length
    const start = this.turns[leg]!
    const next = (leg + 1) % legs
    const end = leg + 1 < legs || this.closed ? this.turns[next]! : 0
    let at: Point2
    let from: number
    let to: number
    let r: number
    let u: number
    if (into < start) {
      if (!this.rounds[leg]) return false
      at = this.ring[leg]!
      from = this.headings[(leg - 1 + legs) % legs]!
      to = this.headings[leg]!
      r = start
      u = (into + start) / (2 * start)
    } else if (left < end) {
      if (!this.rounds[next]) return false
      at = this.ring[leg + 1]!
      from = this.headings[leg]!
      to = this.headings[next]!
      r = end
      u = (end - left) / (2 * end)
    } else return false
    const ix = Math.sin(from)
    const iz = Math.cos(from)
    const ox = Math.sin(to)
    const oz = Math.cos(to)
    // From `at - r·in` through control `at` to `at + r·out`, written about `at`.
    const v = 1 - u
    out.x = at.x + r * (u * u * ox - v * v * ix)
    out.z = at.z + r * (u * u * oz - v * v * iz)
    // The curve's direction. Past a turn of 120 degrees it swings faster than a body can at the curve's
    // middle (all at once, turning right back), where the mover is nearly still (half its pace or less):
    // there it turns on the spot, as without `round`.
    const tx = v * ix + u * ox
    const tz = v * iz + u * oz
    const sharp = Math.abs(nearestAngle(from, to) - from) > SHARP
    out.heading = sharp ? turn(from, to, u) : nearestAngle(from, Math.atan2(tx, tz))
    return true
  }

  /** Leg `leg`'s heading `into` units along it (`left` before its end), turned toward its neighbours near a corner. */
  private heading(leg: number, into: number, left: number): number {
    const legs = this.headings.length
    const own = this.headings[leg]!
    // Near the corner at this leg's start: turning out of the previous leg.
    const start = this.turns[leg]!
    if (into < start) {
      const prev = this.headings[(leg - 1 + legs) % legs]!
      return turn(prev, own, (into + start) / (2 * start))
    }
    // Near the corner at its end: turning into the next leg.
    const next = (leg + 1) % legs
    const end = leg + 1 < legs || this.closed ? this.turns[next]! : 0
    if (left < end) return turn(own, this.headings[next]!, (end - left) / (2 * end))
    return own
  }
}

/** A rounded corner's turn past which its heading eases instead of following the curve (radians). */
const SHARP = (2 * Math.PI) / 3

/** Partway (0 to 1, eased) round the short way from one heading to another. */
const turn = (from: number, to: number, k: number): number => from + (nearestAngle(from, to) - from) * smoothstep(k)

/** A closed loop through `n` points on an ellipse: ponds, roundabouts, a plane's circuit. Its heading turns all the way round, like the curve it stands for. */
export function ellipseLoop(cx: number, cz: number, rx: number, rz: number, n = 32): Route {
  return new Route(
    Array.from({ length: n }, (_, i) => ({ x: cx + Math.cos((i / n) * Math.PI * 2) * rx, z: cz + Math.sin((i / n) * Math.PI * 2) * rz })),
    true,
    Infinity,
  )
}
