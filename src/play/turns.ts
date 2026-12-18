/**
 * Time in turns, as tabletop combat keeps it: an order rolled once (`rollInitiative`), each actor's
 * budget for a turn (`Economy`: an action, a bonus action, a reaction between turns, and feet of
 * movement), and the round and whose turn it is (`Rounds`, with a limit for a game that ends on the
 * clock). The order and the round are kept apart from where anyone stands, so an interruption (a goal
 * and a reset, a parley) moves everyone without touching whose turn is next. Pure.
 */

import { rollD20 } from './dice'

export interface InitiativeRoll<Id> {
  readonly id: Id
  readonly bonus: number
  readonly roll: number
  readonly total: number
}

/**
 * Everyone's initiative, highest first. Ties go to the higher bonus, then to a seeded draw (the SRD
 * leaves a tie to the table), so the same seed gives the same order.
 */
export function rollInitiative<Id>(rand: () => number, entrants: readonly { readonly id: Id; readonly bonus: number }[]): InitiativeRoll<Id>[] {
  const rolled = entrants.map((e) => {
    const roll = rollD20(rand).kept
    return { id: e.id, bonus: e.bonus, roll, total: roll + e.bonus, draw: rand() }
  })
  rolled.sort((p, q) => q.total - p.total || q.bonus - p.bonus || q.draw - p.draw)
  return rolled.map(({ id, bonus, roll, total }) => ({ id, bonus, roll, total }))
}

export type Spend = 'action' | 'bonus' | 'reaction'

/**
 * One actor's budget. `begin()` at the start of their turn gives back the action, the bonus action,
 * the movement and the reaction; a reaction spent between turns stays spent until then.
 */
export class Economy {
  action = true
  bonus = true
  reaction = true
  /** Feet of movement left this turn. */
  movement: number

  constructor(public speed: number) {
    this.movement = speed
  }

  begin(): void {
    this.action = true
    this.bonus = true
    this.reaction = true
    this.movement = this.speed
  }

  can(what: Spend): boolean {
    return this[what]
  }

  /** Spends one; false (and nothing spent) if it was gone. */
  spend(what: Spend): boolean {
    if (!this[what]) return false
    this[what] = false
    return true
  }

  /** Moves up to `feet`; returns how far it may go. */
  move(feet: number): number {
    const went = Math.max(0, Math.min(this.movement, feet))
    this.movement -= went
    return went
  }

  /** The Dash action: as much movement again as the speed. Spends the action; false if it was gone. */
  dash(): boolean {
    if (!this.spend('action')) return false
    this.movement += this.speed
    return true
  }

  /** Ends the turn early: nothing left to spend on it but the reaction. */
  end(): void {
    this.action = false
    this.bonus = false
    this.movement = 0
  }
}

/** Where the clock stands after a turn ends. */
export interface TurnAt {
  readonly round: number
  /** The index into the order whose turn it is. */
  readonly turn: number
  /** This turn opens a round. */
  readonly fresh: boolean
  /** The rounds are run: `round` is past the limit. */
  readonly over: boolean
}

/** The round and whose turn it is, over an order of `count` actors and `limit` rounds (Infinity for none). */
export class Rounds {
  round = 1
  turn = 0

  constructor(
    readonly count: number,
    readonly limit = Infinity,
  ) {}

  get over(): boolean {
    return this.round > this.limit
  }

  get at(): TurnAt {
    return { round: this.round, turn: this.turn, fresh: this.turn === 0, over: this.over }
  }

  /** The next turn; a whole round done moves the round on. */
  next(): TurnAt {
    this.turn++
    if (this.turn >= this.count) {
      this.turn = 0
      this.round++
    }
    return this.at
  }
}
