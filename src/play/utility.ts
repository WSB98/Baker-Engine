/**
 * How an NPC chooses: every option it has is scored by a few considerations, each 0 (out of the
 * question) to 1 (just right), weighted by what the NPC cares about, and the best is taken. A role (a
 * goalie, a hawker, a guard on a round) is a set of weights, a data row of the game's. The score is a
 * weighted geometric mean, so any consideration at 0 rules an option out whatever the rest say, and
 * a little seeded noise (`temper`) keeps two bots of one role from playing alike. Utility scoring as
 * game AI has used it for years (Dill and Mark, GDC 2010). Pure.
 */

export interface Consideration<O> {
  /** What it is, for a readout. */
  readonly name: string
  /** How much it counts beside the others; 0 leaves it out. */
  readonly weight: number
  /** 0 to 1 for an option; clamped. */
  readonly score: (option: O) => number
}

/** 0 at `from`, 1 at `to`, straight between and held beyond; `from` above `to` runs the other way. */
export function ramp(x: number, from: number, to: number): number {
  if (from === to) return x >= to ? 1 : 0
  return Math.min(1, Math.max(0, (x - from) / (to - from)))
}

/** An option's utility: the weighted geometric mean of its considerations' scores, 0 to 1. */
export function utilityOf<O>(option: O, considerations: readonly Consideration<O>[]): number {
  let sum = 0
  let log = 0
  for (const c of considerations) {
    if (c.weight <= 0) continue
    const s = Math.min(1, Math.max(0, c.score(option)))
    if (s === 0) return 0
    sum += c.weight
    log += c.weight * Math.log(s)
  }
  return sum > 0 ? Math.exp(log / sum) : 0
}

export interface Decision<O> {
  readonly option: O
  readonly index: number
  /** Its utility before the noise. */
  readonly utility: number
}

/**
 * The best option, or null if every one scores 0. `temper` from 0 (always the best) up: each utility
 * is cut by up to that share at random before they are compared, so a near second is sometimes taken.
 * Ties go to the earlier option.
 */
export function decide<O>(options: readonly O[], considerations: readonly Consideration<O>[], rand: () => number, temper = 0): Decision<O> | null {
  let best: Decision<O> | null = null
  let bestNoisy = -1
  options.forEach((option, index) => {
    const utility = utilityOf(option, considerations)
    // A draw per option whatever it scores, so the stream advances alike however the scores fall.
    const noisy = utility * (1 - temper * rand())
    if (utility > 0 && noisy > bestNoisy) {
      best = { option, index, utility }
      bestNoisy = noisy
    }
  })
  return best
}
