/**
 * Dice and checks, as tabletop rules have them: a die, a d20 with advantage or disadvantage, a check
 * against a number, a contest of two checks, exact odds for a bot, and an outcome table. Every roll
 * draws from a `rand` the game hands in (`() => number` from 0 to 1: a `math` `stream` for a mini
 * game, or a function over `kernel`'s RNG held in a game's state, which `play` may not import), so
 * the same seed rolls the same dice. Pure.
 *
 * Which rule asks for "at least" and which for "higher than" is the game's: `check` succeeds on
 * meeting the target (an attack against Armour Class), and a rule that wants a total above 10 asks
 * for 11.
 */

/** Advantage rolls two d20s and keeps the higher, disadvantage the lower; both at once cancel. */
export interface RollOptions {
  readonly advantage?: boolean
  readonly disadvantage?: boolean
}

export interface D20 {
  /** The dice rolled: one, or two with advantage or disadvantage. */
  readonly dice: readonly number[]
  /** The die kept. */
  readonly kept: number
}

export interface Check extends D20 {
  readonly bonus: number
  readonly total: number
  readonly target: number
  readonly success: boolean
}

export interface Contest {
  readonly a: D20 & { readonly bonus: number; readonly total: number }
  readonly b: D20 & { readonly bonus: number; readonly total: number }
  /** The higher total; a tie is the game's to rule (the usual reading: things stay as they were). */
  readonly winner: 'a' | 'b' | 'tie'
}

/** One die of `sides`, 1 to `sides`. */
export const rollDie = (rand: () => number, sides: number): number => 1 + Math.min(sides - 1, Math.floor(rand() * sides))

/** `count` dice of `sides`, summed. */
export function rollDice(rand: () => number, count: number, sides: number): number {
  let sum = 0
  for (let i = 0; i < count; i++) sum += rollDie(rand, sides)
  return sum
}

/** Advantage and disadvantage after they cancel: 1 advantage, -1 disadvantage, 0 neither. */
const edgeOf = (o: RollOptions): -1 | 0 | 1 => (o.advantage && !o.disadvantage ? 1 : o.disadvantage && !o.advantage ? -1 : 0)

export function rollD20(rand: () => number, options: RollOptions = {}): D20 {
  const edge = edgeOf(options)
  const first = rollDie(rand, 20)
  if (edge === 0) return { dice: [first], kept: first }
  const second = rollDie(rand, 20)
  return { dice: [first, second], kept: edge > 0 ? Math.max(first, second) : Math.min(first, second) }
}

/** A d20 plus `bonus` against `target`: success on meeting it. */
export function check(rand: () => number, bonus: number, target: number, options: RollOptions = {}): Check {
  const d = rollD20(rand, options)
  const total = d.kept + bonus
  return { ...d, bonus, total, target, success: total >= target }
}

/** Two checks against each other: each a d20 plus its bonus, `a` rolled first. */
export function contest(rand: () => number, a: number, b: number, options: { readonly a?: RollOptions; readonly b?: RollOptions } = {}): Contest {
  const ra = rollD20(rand, options.a)
  const rb = rollD20(rand, options.b)
  const ta = ra.kept + a
  const tb = rb.kept + b
  return { a: { ...ra, bonus: a, total: ta }, b: { ...rb, bonus: b, total: tb }, winner: ta > tb ? 'a' : tb > ta ? 'b' : 'tie' }
}

/** The chance a d20 (with its edge) shows `face` or more, exact. */
function atLeast(face: number, edge: -1 | 0 | 1): number {
  const p = Math.min(1, Math.max(0, (21 - face) / 20))
  return edge > 0 ? 1 - (1 - p) ** 2 : edge < 0 ? p * p : p
}

/** The chance a d20 (with its edge) shows exactly `face`. */
const exactly = (face: number, edge: -1 | 0 | 1): number => atLeast(face, edge) - atLeast(face + 1, edge)

/** The chance `check(rand, bonus, target, options)` succeeds, exact. */
export const chanceOf = (bonus: number, target: number, options: RollOptions = {}): number => atLeast(target - bonus, edgeOf(options))

/**
 * The chances of a contest, exact over the four hundred pairs of faces: `a` higher, `b` higher, a tie.
 * A bot weighs a tackle against a steal by these, with no sampling.
 */
export function chanceOfContest(a: number, b: number, options: { readonly a?: RollOptions; readonly b?: RollOptions } = {}): { readonly a: number; readonly b: number; readonly tie: number } {
  const ea = edgeOf(options.a ?? {})
  const eb = edgeOf(options.b ?? {})
  let win = 0
  let tie = 0
  for (let fa = 1; fa <= 20; fa++) {
    const pa = exactly(fa, ea)
    for (let fb = 1; fb <= 20; fb++) {
      const p = pa * exactly(fb, eb)
      const d = fa + a - (fb + b)
      if (d > 0) win += p
      else if (d === 0) tie += p
    }
  }
  return { a: win, b: 1 - win - tie, tie }
}

/** A row of an outcome table: totals up to `upTo` (inclusive) give `value`; the last row's `upTo` is ignored (open above). */
export interface Band<T> {
  readonly upTo: number
  readonly value: T
}

/** The row a total falls in: the first whose `upTo` it does not pass, else the last. */
export function band<T>(rows: readonly Band<T>[], total: number): T {
  for (let i = 0; i < rows.length - 1; i++) if (total <= rows[i]!.upTo) return rows[i]!.value
  return rows[rows.length - 1]!.value
}
