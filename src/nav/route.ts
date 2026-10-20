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
 */
export class Route {
  readonly length: number
  private readonly marks: Float64Array
  private readonly ring: readonly Point2[]

  constructor(
    readonly points: readonly Point2[],
    /** A loop joins its last point back to its first, and `at` wraps; an open route clamps at its ends. */
    readonly closed = false,
  ) {
    if (points.length < 2) throw new Error('A route needs at least two points')
    const ring = closed ? [...points, points[0]!] : points
    this.ring = ring
    this.marks = new Float64Array(ring.length)
    for (let i = 1; i < ring.length; i++) this.marks[i] = this.marks[i - 1]! + distance(ring[i - 1]!, ring[i]!)
    this.length = this.marks[ring.length - 1]!
  }

  at(d: number): RoutePoint {
    const { ring } = this
    const s = this.closed ? ((d % this.length) + this.length) % this.length : Math.min(this.length, Math.max(0, d))
    let i = 1
    while (i < this.marks.length - 1 && this.marks[i]! < s) i++
    const a = ring[i - 1]!
    const b = ring[i]!
    const span = this.marks[i]! - this.marks[i - 1]!
    const k = span > 0 ? (s - this.marks[i - 1]!) / span : 0
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, heading: Math.atan2(b.x - a.x, b.z - a.z) }
  }
}

/** A closed loop through `n` points on an ellipse: ponds, roundabouts, a plane's circuit. */
export function ellipseLoop(cx: number, cz: number, rx: number, rz: number, n = 32): Route {
  return new Route(
    Array.from({ length: n }, (_, i) => ({ x: cx + Math.cos((i / n) * Math.PI * 2) * rx, z: cz + Math.sin((i / n) * Math.PI * 2) * rz })),
    true,
  )
}
