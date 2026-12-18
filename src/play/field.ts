/**
 * A ground with places some may not stand: a pitch's goal zones (only a side's goalie inside, and the
 * goalie never out), a shrine only priests enter, a duelling ring the duellists keep to. A `Field` is
 * its bounds and its zones, each a circle or a box with two rules about who: `may` enter it, and whom
 * it `keeps` inside. Moves are stopped at a zone's edge (`clampMove`) and a spot pushed out (or in) to
 * the nearest place allowed (`settle`). Who is the game's own type (a role and a side, a rank). Planar;
 * pure.
 */

import type { Spot } from './carry'

export type Shape =
  | { readonly kind: 'circle'; readonly x: number; readonly z: number; readonly r: number }
  | { readonly kind: 'box'; readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number }

export interface Zone<Who> {
  readonly id: string
  readonly shape: Shape
  /** Who may stand in it; everyone if left out. */
  readonly may?: (who: Who) => boolean
  /** Whom it holds: they may not leave it. */
  readonly keeps?: (who: Who) => boolean
}

export function inside(shape: Shape, p: Spot): boolean {
  switch (shape.kind) {
    case 'circle':
      return (p.x - shape.x) ** 2 + (p.z - shape.z) ** 2 <= shape.r * shape.r
    case 'box':
      return p.x >= shape.x0 && p.x <= shape.x1 && p.z >= shape.z0 && p.z <= shape.z1
    default: {
      const never: never = shape
      return never
    }
  }
}

/** The nearest point on a shape's edge to `p`, and the shape's middle. */
function edge(shape: Shape, p: Spot): Spot {
  switch (shape.kind) {
    case 'circle': {
      const d = Math.hypot(p.x - shape.x, p.z - shape.z)
      if (d < 1e-9) return { x: shape.x + shape.r, z: shape.z }
      return { x: shape.x + ((p.x - shape.x) / d) * shape.r, z: shape.z + ((p.z - shape.z) / d) * shape.r }
    }
    case 'box': {
      const x = Math.min(shape.x1, Math.max(shape.x0, p.x))
      const z = Math.min(shape.z1, Math.max(shape.z0, p.z))
      if (x !== p.x || z !== p.z) return { x, z }
      // Inside: out through the nearest side.
      const sides = [p.x - shape.x0, shape.x1 - p.x, p.z - shape.z0, shape.z1 - p.z]
      const k = sides.indexOf(Math.min(...sides))
      return k === 0 ? { x: shape.x0, z: p.z } : k === 1 ? { x: shape.x1, z: p.z } : k === 2 ? { x: p.x, z: shape.z0 } : { x: p.x, z: shape.z1 }
    }
    default: {
      const never: never = shape
      return never
    }
  }
}

export class Field<Who> {
  constructor(
    /** The ground's bounds: no one stands outside them. */
    readonly bounds: { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number },
    readonly zones: readonly Zone<Who>[],
  ) {}

  zone(id: string): Zone<Who> | undefined {
    return this.zones.find((z) => z.id === id)
  }

  /** Whether `who` may stand at `p`: on the ground, in no zone barred to them, and inside every zone that keeps them. */
  allowed(p: Spot, who: Who): boolean {
    const b = this.bounds
    if (p.x < b.x0 || p.x > b.x1 || p.z < b.z0 || p.z > b.z1) return false
    for (const z of this.zones) {
      const there = inside(z.shape, p)
      if (there && z.may && !z.may(who)) return false
      if (!there && z.keeps?.(who)) return false
    }
    return true
  }

  /**
   * The furthest point from `from` toward `to` that `who` reaches without standing anywhere barred,
   * found by steps of `step` and then halved to within a hundredth of it. A start that is itself
   * barred moves nowhere.
   */
  clampMove(from: Spot, to: Spot, who: Who, step = 0.5): Spot {
    const length = Math.hypot(to.x - from.x, to.z - from.z)
    if (length < 1e-9 || !this.allowed(from, who)) return { x: from.x, z: from.z }
    const at = (k: number): Spot => ({ x: from.x + (to.x - from.x) * k, z: from.z + (to.z - from.z) * k })
    const n = Math.ceil(length / step)
    let good = 0
    for (let i = 1; i <= n; i++) {
      const k = i / n
      if (!this.allowed(at(k), who)) {
        let bad = k
        while ((bad - good) * length > step / 100) {
          const mid = (good + bad) / 2
          if (this.allowed(at(mid), who)) good = mid
          else bad = mid
        }
        return at(good)
      }
      good = k
    }
    return at(1)
  }

  /**
   * `p` moved to the nearest place `who` may stand, by `margin` clear of any edge: pushed out of a
   * zone barred to them, into one that keeps them, back onto the ground. For a body shoved, or a spot
   * a rule picks.
   */
  settle(p: Spot, who: Who, margin = 0.01): Spot {
    let q: Spot = { x: p.x, z: p.z }
    for (let pass = 0; pass < 4 && !this.allowed(q, who); pass++) {
      for (const z of this.zones) {
        const there = inside(z.shape, q)
        const out = there && z.may && !z.may(who)
        const back = !there && z.keeps?.(who)
        if (!out && !back) continue
        const e = edge(z.shape, q)
        const c = z.shape.kind === 'circle' ? { x: z.shape.x, z: z.shape.z } : { x: (z.shape.x0 + z.shape.x1) / 2, z: (z.shape.z0 + z.shape.z1) / 2 }
        const d = Math.hypot(e.x - c.x, e.z - c.z) || 1
        // Out of a barred zone is away from its middle; back into one that keeps is toward it.
        const s = out ? margin : -margin
        q = { x: e.x + ((e.x - c.x) / d) * s, z: e.z + ((e.z - c.z) / d) * s }
      }
      const b = this.bounds
      q = { x: Math.min(b.x1 - margin, Math.max(b.x0 + margin, q.x)), z: Math.min(b.z1 - margin, Math.max(b.z0 + margin, q.z)) }
    }
    return q
  }
}
