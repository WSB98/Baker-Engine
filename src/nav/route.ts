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
 */
export class Route {
  readonly length: number
  private readonly marks: Float64Array
  private readonly ring: readonly Point2[]
  /** Each leg's heading, and how far either side of each point its turn spreads. */
  private readonly headings: Float64Array
  private readonly turns: Float64Array

  constructor(
    readonly points: readonly Point2[],
    /** A loop joins its last point back to its first, and `at` wraps; an open route clamps at its ends. */
    readonly closed = false,
    /** How far either side of a corner its turn spreads, in the route's units. Default 1 (a metre, in a park). */
    corner = 1,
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
    out.x = a.x + (b.x - a.x) * k
    out.z = a.z + (b.z - a.z) * k
    out.heading = this.heading(i - 1, s - this.marks[i - 1]!, this.marks[i]! - s)
    return out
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
