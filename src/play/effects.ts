/**
 * Timed status effects as modifiers on an actor's named stats: a cabbage in the face blurs the view
 * and makes a horse shy; a unit is slowed or emboldened; a villager is soaked. Each kind of effect is
 * a row (`EffectRow`): how long it lasts, how a second dose stacks, and what it does to which stats
 * (`times` multiplies, `plus` adds, each once a stack). An `Effects` per actor holds what is on it,
 * steps them down, and folds them over a base value: `value('topSpeed', 10)`.
 *
 * Short and capped by design: a row's `seconds` and `most` bound every effect, so nothing takes an
 * actor out of play for good. Pure and deterministic: no clock of its own, stepped by the game.
 */

export type Stacking = 'refresh' | 'extend' | 'stack'

export interface Modifier<Stat extends string> {
  readonly stat: Stat
  /** Multiplies the stat, once a stack. Default 1. */
  readonly times?: number
  /** Adds to the stat after the multiplying, once a stack. Default 0. */
  readonly plus?: number
}

export interface EffectRow<Stat extends string> {
  readonly seconds: number
  /**
   * A second dose: `refresh` starts the time again, `extend` adds the time (to `most` doses' worth),
   * `stack` adds a stack (to `most`) and starts the time again.
   */
  readonly stacking: Stacking
  readonly most?: number
  readonly modifiers: readonly Modifier<Stat>[]
}

export interface EffectOn<Id extends string> {
  readonly id: Id
  /** Seconds left, and the whole it had when last dosed. */
  left: number
  full: number
  stacks: number
  /** Who gave it, the game's own index; -1 none. */
  source: number
}

export class Effects<Id extends string, Stat extends string> {
  readonly on: EffectOn<Id>[] = []

  constructor(readonly rows: Readonly<Record<Id, EffectRow<Stat>>>) {}

  /** Doses the actor with `id`. Returns whether it is new (rather than a second dose). */
  apply(id: Id, source = -1): boolean {
    const row = this.rows[id]
    const most = Math.max(1, row.most ?? 1)
    const had = this.on.find((e) => e.id === id)
    if (!had) {
      this.on.push({ id, left: row.seconds, full: row.seconds, stacks: 1, source })
      return true
    }
    had.source = source
    switch (row.stacking) {
      case 'refresh':
        had.left = row.seconds
        had.full = row.seconds
        break
      case 'extend':
        had.left = Math.min(row.seconds * most, had.left + row.seconds)
        had.full = had.left
        break
      case 'stack':
        had.stacks = Math.min(most, had.stacks + 1)
        had.left = row.seconds
        had.full = row.seconds
        break
      default: {
        const never: never = row.stacking
        throw new Error(`Unknown stacking ${String(never)}`)
      }
    }
    return false
  }

  /** Steps every effect down by `dt`; the ones that run out are removed and written to `ended`. */
  step(dt: number, ended: Id[] = []): Id[] {
    ended.length = 0
    for (let i = this.on.length - 1; i >= 0; i--) {
      const e = this.on[i]!
      e.left -= dt
      if (e.left <= 0) {
        ended.push(e.id)
        this.on.splice(i, 1)
      }
    }
    return ended
  }

  has(id: Id): boolean {
    return this.on.some((e) => e.id === id)
  }

  /** How much of `id` is left, 1 just dosed to 0 gone: for a fading look. */
  share(id: Id): number {
    const e = this.on.find((x) => x.id === id)
    return e && e.full > 0 ? Math.max(0, e.left / e.full) : 0
  }

  /** `base` with every effect on the actor applied: each multiplier, then each addition, once a stack. */
  value(stat: Stat, base: number): number {
    let times = 1
    let plus = 0
    for (const e of this.on) {
      for (const m of this.rows[e.id].modifiers) {
        if (m.stat !== stat) continue
        times *= (m.times ?? 1) ** e.stacks
        plus += (m.plus ?? 0) * e.stacks
      }
    }
    return base * times + plus
  }

  clear(): void {
    this.on.length = 0
  }
}
