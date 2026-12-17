/**
 * Items: things an actor picks up, holds and uses. An item is a data row (`ItemRow`: how many uses,
 * the cooldown between them, how often it is dealt) and a small implementation behind one interface
 * (`ItemUse`: `use(context)` does it and says whether it was used), the context the game's own. So a
 * new item is a row and a function, not a new system.
 *
 * - `Held`: the one item an actor carries, its uses left and its cooldown.
 * - `Pickups`: spots on the ground that give an item to whoever passes over them, then come back
 *   after `respawn` seconds.
 * - `dealItem`: which item a pickup gives, from the rows' weights by a seeded draw, leaning toward
 *   some items for those behind (`lean`) when the game passes the taker's place: catch-up, gently.
 *
 * Pure and deterministic: draws come from the game's seeded stream.
 */

export interface ItemRow<Id extends string> {
  readonly id: Id
  readonly uses: number
  /** Seconds after a use before the next. */
  readonly cooldown: number
  /** How often it is dealt, against the other rows. */
  readonly weight: number
  /**
   * How it leans with the taker's place, -1 to 1: + is dealt more to those behind (up to 1 + lean
   * times its weight to the last, 1 - lean to the first), - more to those ahead. Default 0.
   */
  readonly lean?: number
}

/** An item's doing: true if it was used (a throw with nothing to throw at may hold off). */
export type ItemUse<Context> = (context: Context) => boolean

export class Held<Id extends string> {
  item: Id | null = null
  uses = 0
  cooldown = 0

  /** Takes `row` in place of whatever was held. */
  give(row: ItemRow<Id>): void {
    this.item = row.id
    this.uses = row.uses
    this.cooldown = 0
  }

  step(dt: number): void {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt)
  }

  get ready(): boolean {
    return this.item !== null && this.uses > 0 && this.cooldown === 0
  }

  /** Uses the held item through `kinds` if it is ready; spends a use and starts the cooldown when it was used. */
  use<Context>(rows: Readonly<Record<Id, ItemRow<Id>>>, kinds: Readonly<Record<Id, ItemUse<Context>>>, context: Context): boolean {
    if (!this.ready) return false
    const id = this.item!
    if (!kinds[id](context)) return false
    this.uses--
    this.cooldown = rows[id].cooldown
    if (this.uses <= 0) this.item = null
    return true
  }

  clear(): void {
    this.item = null
    this.uses = 0
    this.cooldown = 0
  }
}

/** Which item a pickup gives: a weighted draw (`rand`, 0 to 1), leaning by `place` (0 the leader to 1 the last). */
export function dealItem<Id extends string>(rows: readonly ItemRow<Id>[], rand: number, place = 0.5): ItemRow<Id> {
  const weights = rows.map((r) => Math.max(0, r.weight * (1 + (r.lean ?? 0) * (2 * place - 1))))
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return rows[0]!
  let pick = rand * total
  for (let i = 0; i < rows.length; i++) {
    pick -= weights[i]!
    if (pick < 0) return rows[i]!
  }
  return rows[rows.length - 1]!
}

export interface PickupSpot {
  readonly x: number
  readonly z: number
  /** Seconds until it is back; 0 while it is there to take. */
  wait: number
}

export class Pickups {
  readonly spots: PickupSpot[]

  constructor(
    spots: readonly { readonly x: number; readonly z: number }[],
    /** Seconds a taken spot is gone; and how near its middle a taker's own radius must come. */
    readonly respawn: number,
    readonly radius: number,
  ) {
    this.spots = spots.map((s) => ({ x: s.x, z: s.z, wait: 0 }))
  }

  step(dt: number): void {
    for (const s of this.spots) if (s.wait > 0) s.wait = Math.max(0, s.wait - dt)
  }

  /** The spot a body at (x, z) of `reach` passes over, taken now; or -1. */
  take(x: number, z: number, reach: number): number {
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i]!
      if (s.wait > 0) continue
      if ((s.x - x) ** 2 + (s.z - z) ** 2 > (this.radius + reach) ** 2) continue
      s.wait = this.respawn
      return i
    }
    return -1
  }
}
