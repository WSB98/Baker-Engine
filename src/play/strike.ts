/**
 * A reach strike: a lance couched at a cart alongside, a pole swung at a rider, a whip cracked at a
 * horse, a soldier's spear thrust, a villager's broom. The strike is a data row (`StrikeRow`: how far
 * it reaches, the arc it sweeps, which side of the striker, its wind-up and the shove it gives); the
 * game asks `strikeTargets` who stands in that arc at the moment it lands, nearest first, and gets
 * back each one's push direction in the world, for `physics` `resolve` or an impulse and `react`'s
 * `hitWorld`. Wind-up and recovery belong to the actor (an animation, a `Held` cooldown).
 *
 * Bodies are circles on the ground plane; headings as `nav` has them (0 faces +z, turning toward
 * +x; the left is (cos h, -sin h)). Pure and deterministic.
 */

/** Which way the strike goes from the striker: ahead, or out to one side. */
export type StrikeSide = 'ahead' | 'left' | 'right'

export interface StrikeRow {
  /** From the striker's middle to the tip, the game's units. */
  readonly reach: number
  /** Half the arc swept either side of the strike's line, radians. */
  readonly arc: number
  readonly side: StrikeSide
  /** Seconds from the press to the blow landing, for the actor to wind up. */
  readonly windup: number
  /** How hard it shoves, the game's own measure (an impulse, a reaction strength). */
  readonly force: number
  /** How many it can hit at once (a whip one, a swung pole two). Default 1. */
  readonly most?: number
}

export interface StrikeBody {
  readonly x: number
  readonly z: number
  readonly radius: number
}

export interface StrikeHit {
  /** The target's index in the list asked. */
  readonly target: number
  readonly distance: number
  /** The world direction the blow pushes, unit. */
  readonly dx: number
  readonly dz: number
}

/** The heading a strike's line points along, for a striker facing `heading`. */
export function strikeHeading(heading: number, side: StrikeSide): number {
  switch (side) {
    case 'ahead':
      return heading
    // A heading's left is (cos h, -sin h): a quarter turn more.
    case 'left':
      return heading + Math.PI / 2
    case 'right':
      return heading - Math.PI / 2
    default: {
      const never: never = side
      throw new Error(`Unknown side ${String(never)}`)
    }
  }
}

/**
 * Who a strike from `striker` (index `self`, skipped) facing `heading` lands on: bodies whose nearest
 * edge is within `reach` and whose middle is within the arc (widened by their own radius), nearest
 * first, at most `most`. Written into `out`.
 */
export function strikeTargets(
  row: StrikeRow,
  striker: StrikeBody,
  heading: number,
  bodies: readonly StrikeBody[],
  self = -1,
  out: StrikeHit[] = [],
): StrikeHit[] {
  out.length = 0
  const line = strikeHeading(heading, row.side)
  const lx = Math.sin(line)
  const lz = Math.cos(line)
  for (let i = 0; i < bodies.length; i++) {
    if (i === self) continue
    const b = bodies[i]!
    const dx = b.x - striker.x
    const dz = b.z - striker.z
    const d = Math.hypot(dx, dz)
    if (d - b.radius > row.reach || d < 1e-9) continue
    const cos = (dx * lx + dz * lz) / d
    const widen = Math.asin(Math.min(1, b.radius / d))
    if (Math.acos(Math.max(-1, Math.min(1, cos))) > row.arc + widen) continue
    out.push({ target: i, distance: d, dx: dx / d, dz: dz / d })
  }
  out.sort((a, b) => a.distance - b.distance)
  if (out.length > (row.most ?? 1)) out.length = row.most ?? 1
  return out
}
