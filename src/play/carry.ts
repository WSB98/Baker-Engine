/**
 * One thing that belongs to one actor at a time, or to no one: a ball, a stolen purse, a torch passed
 * down a line, a key thrown to a prisoner. It is `held` by an actor, `loose` at a spot, or `flying`
 * from a spot to a spot. And `crossing`: who stands near enough a flight's line to reach for it, in
 * order along the line, which is the window a rule opens for a catch or an interception. Planar (x
 * and z); the arc a flight draws is the view's (`Throws`, `aimThrow`). Pure.
 */

export interface Spot {
  readonly x: number
  readonly z: number
}

export type CarryState =
  | { readonly is: 'held'; readonly by: number }
  | { readonly is: 'loose'; readonly x: number; readonly z: number }
  | {
      readonly is: 'flying'
      /** Who sent it, the game's own index (-1 the world). */
      readonly by: number
      readonly from: Spot
      readonly to: Spot
      /** Seconds in the air, for the view. */
      readonly seconds: number
    }

export class Carry {
  state: CarryState

  constructor(state: CarryState = { is: 'loose', x: 0, z: 0 }) {
    this.state = state
  }

  /** Who holds it, or -1. */
  get holder(): number {
    return this.state.is === 'held' ? this.state.by : -1
  }

  give(by: number): void {
    this.state = { is: 'held', by }
  }

  drop(at: Spot): void {
    this.state = { is: 'loose', x: at.x, z: at.z }
  }

  launch(by: number, from: Spot, to: Spot, seconds: number): void {
    this.state = { is: 'flying', by, from: { x: from.x, z: from.z }, to: { x: to.x, z: to.z }, seconds }
  }

  /** A flight comes down loose where it was going. */
  land(): void {
    if (this.state.is === 'flying') this.state = { is: 'loose', x: this.state.to.x, z: this.state.to.z }
  }

  /** Where it is on the ground: its holder's spot (from `where`), where it lies, or where a flight is going. */
  spot(where: (actor: number) => Spot): Spot {
    const s = this.state
    switch (s.is) {
      case 'held':
        return where(s.by)
      case 'loose':
        return s
      case 'flying':
        return s.to
      default: {
        const never: never = s
        return never
      }
    }
  }
}

/** A body that might reach for a thing going by: its spot and how far it reaches. */
export interface Reacher extends Spot {
  readonly reach: number
}

export interface Crossing {
  /** The body's index in the list given. */
  readonly index: number
  /** How far along the line it meets it, 0 at the start to 1 at the end. */
  readonly along: number
  /** How far the body stands from the line, units. */
  readonly off: number
}

/**
 * Every body within its reach of the segment `from` to `to`, nearest the start first: the order in
 * which a rule offers each a chance at it. `skip` leaves some out (the thrower, the one it is meant
 * for).
 */
export function crossing(from: Spot, to: Spot, bodies: readonly Reacher[], skip: (index: number) => boolean = () => false): Crossing[] {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const length2 = dx * dx + dz * dz
  const found: Crossing[] = []
  bodies.forEach((b, index) => {
    if (skip(index)) return
    const along = length2 > 0 ? Math.min(1, Math.max(0, ((b.x - from.x) * dx + (b.z - from.z) * dz) / length2)) : 0
    const off = Math.hypot(from.x + dx * along - b.x, from.z + dz * along - b.z)
    if (off <= b.reach) found.push({ index, along, off })
  })
  return found.sort((p, q) => p.along - q.along || p.off - q.off || p.index - q.index)
}
