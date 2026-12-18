import { describe, expect, test } from 'vitest'
import { stream } from '../src/math'
import {
  band,
  Beats,
  Carry,
  chanceOf,
  chanceOfContest,
  check,
  contest,
  crossing,
  decide,
  Economy,
  Field,
  ramp,
  rollD20,
  rollDie,
  rollInitiative,
  Rounds,
  utilityOf,
  type Consideration,
} from '../src/play'

describe('dice', () => {
  test('a die covers its faces evenly, and the same seed rolls the same', () => {
    const rand = stream(11)
    const counts = new Array<number>(7).fill(0)
    for (let i = 0; i < 60000; i++) counts[rollDie(rand, 6)]!++
    expect(counts[0]).toBe(0)
    for (let f = 1; f <= 6; f++) expect(counts[f]! / 60000).toBeCloseTo(1 / 6, 2)
    const a = stream(5)
    const b = stream(5)
    for (let i = 0; i < 50; i++) expect(rollD20(a, { advantage: true })).toEqual(rollD20(b, { advantage: true }))
  })

  test('advantage keeps the higher of two, disadvantage the lower, and both cancel to one die', () => {
    const rand = stream(3)
    for (let i = 0; i < 200; i++) {
      const adv = rollD20(rand, { advantage: true })
      expect(adv.dice).toHaveLength(2)
      expect(adv.kept).toBe(Math.max(...adv.dice))
      const dis = rollD20(rand, { disadvantage: true })
      expect(dis.kept).toBe(Math.min(...dis.dice))
      expect(rollD20(rand, { advantage: true, disadvantage: true }).dice).toHaveLength(1)
    }
  })

  test('a check meets its target; its odds are exact and match the rolls', () => {
    expect(chanceOf(5, 16)).toBeCloseTo(0.5)
    expect(chanceOf(0, 1)).toBe(1)
    expect(chanceOf(0, 21)).toBe(0)
    expect(chanceOf(5, 16, { advantage: true })).toBeCloseTo(0.75)
    expect(chanceOf(5, 16, { disadvantage: true })).toBeCloseTo(0.25)
    const rand = stream(9)
    let hits = 0
    for (let i = 0; i < 40000; i++) {
      const c = check(rand, 3, 14, { advantage: true })
      expect(c.success).toBe(c.total >= 14)
      if (c.success) hits++
    }
    expect(hits / 40000).toBeCloseTo(chanceOf(3, 14, { advantage: true }), 2)
  })

  test('a contest is won by the higher total; its odds add to one and match the rolls', () => {
    const odds = chanceOfContest(4, 2)
    expect(odds.a + odds.b + odds.tie).toBeCloseTo(1)
    expect(odds.a).toBeGreaterThan(odds.b)
    // Equal bonuses: as likely either way, a tie one in twenty.
    const even = chanceOfContest(3, 3)
    expect(even.a).toBeCloseTo(even.b)
    expect(even.tie).toBeCloseTo(0.05)
    const rand = stream(21)
    const n = { a: 0, b: 0, tie: 0 }
    for (let i = 0; i < 40000; i++) {
      const c = contest(rand, 4, 2)
      expect(c.winner).toBe(c.a.total > c.b.total ? 'a' : c.b.total > c.a.total ? 'b' : 'tie')
      n[c.winner]++
    }
    expect(n.a / 40000).toBeCloseTo(odds.a, 2)
    expect(n.tie / 40000).toBeCloseTo(odds.tie, 2)
  })

  test('an outcome table gives the row a total falls in, the last open above', () => {
    const rows = [
      { upTo: 10, value: 10 },
      { upTo: 15, value: 15 },
      { upTo: 20, value: 20 },
      { upTo: 25, value: 25 },
      { upTo: Infinity, value: 30 },
    ]
    expect([-3, 10, 11, 15, 16, 20, 25, 26, 40].map((t) => band(rows, t))).toEqual([10, 10, 15, 15, 20, 20, 25, 30, 30])
  })
})

describe('turns', () => {
  test('initiative is highest first, ties to the higher bonus, and the same seed orders the same', () => {
    const entrants = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, bonus: i % 4 }))
    const order = rollInitiative(stream(4), entrants)
    expect(order).toHaveLength(10)
    for (let i = 1; i < order.length; i++) {
      const [p, q] = [order[i - 1]!, order[i]!]
      expect(p.total > q.total || (p.total === q.total && p.bonus >= q.bonus)).toBe(true)
    }
    expect(rollInitiative(stream(4), entrants)).toEqual(order)
  })

  test('a turn has one action, one bonus action and its speed; a reaction comes back only on one\'s own turn', () => {
    const e = new Economy(30)
    expect(e.spend('action')).toBe(true)
    expect(e.spend('action')).toBe(false)
    expect(e.dash()).toBe(false)
    expect(e.move(20)).toBe(20)
    expect(e.move(20)).toBe(10)
    expect(e.spend('reaction')).toBe(true)
    e.begin()
    expect(e.can('reaction')).toBe(true)
    expect(e.dash()).toBe(true)
    expect(e.movement).toBe(60)
    e.end()
    expect(e.can('bonus')).toBe(false)
    expect(e.movement).toBe(0)
  })

  test('rounds go round the order and end past the limit', () => {
    const r = new Rounds(3, 2)
    const seen = [r.at]
    while (!r.over) seen.push(r.next())
    expect(seen.map((t) => [t.round, t.turn, t.fresh])).toEqual([
      [1, 0, true],
      [1, 1, false],
      [1, 2, false],
      [2, 0, true],
      [2, 1, false],
      [2, 2, false],
      [3, 0, true],
    ])
    expect(seen.at(-1)!.over).toBe(true)
  })
})

describe('carry', () => {
  test('a thing is held, dropped, sent flying and lands where it was going', () => {
    const c = new Carry()
    const spots = [{ x: 1, z: 2 }, { x: 5, z: 5 }]
    c.give(1)
    expect(c.holder).toBe(1)
    expect(c.spot((i) => spots[i]!)).toEqual({ x: 5, z: 5 })
    c.launch(1, spots[1]!, { x: 20, z: 5 }, 0.8)
    expect(c.holder).toBe(-1)
    expect(c.spot((i) => spots[i]!)).toEqual({ x: 20, z: 5 })
    c.land()
    expect(c.state).toEqual({ is: 'loose', x: 20, z: 5 })
    c.land()
    expect(c.state.is).toBe('loose')
  })

  test('crossing finds who can reach a flight, nearest the start first, and skips whom it is told', () => {
    const bodies = [
      { x: 25, z: 1, reach: 5 }, // near the end
      { x: 10, z: -4, reach: 5 }, // early, in reach
      { x: 15, z: 8, reach: 5 }, // too far off the line
      { x: 0, z: 0, reach: 5 }, // the thrower
      { x: 10, z: 3, reach: 5 }, // as early as 1, nearer the line
    ]
    const found = crossing({ x: 0, z: 0 }, { x: 30, z: 0 }, bodies, (i) => i === 3)
    expect(found.map((f) => f.index)).toEqual([4, 1, 0])
    expect(found[0]!.along).toBeCloseTo(1 / 3)
    expect(found[0]!.off).toBeCloseTo(3)
  })
})

describe('field', () => {
  type Who = { readonly role: 'goalie' | 'player'; readonly side: 0 | 1 }
  const goal = (side: 0 | 1, x: number) => ({
    id: `goal${side}`,
    shape: { kind: 'circle' as const, x, z: 0, r: 15 },
    may: (w: Who) => w.role === 'goalie' && w.side === side,
    keeps: (w: Who) => w.role === 'goalie' && w.side === side,
  })
  const field = new Field<Who>({ x0: -50, z0: -30, x1: 50, z1: 30 }, [goal(0, -50), goal(1, 50)])
  const player: Who = { role: 'player', side: 0 }
  const keeper: Who = { role: 'goalie', side: 1 }

  test('only a side\'s goalie stands in its zone, and never leaves it', () => {
    expect(field.allowed({ x: 0, z: 0 }, player)).toBe(true)
    expect(field.allowed({ x: 40, z: 0 }, player)).toBe(false)
    expect(field.allowed({ x: 40, z: 0 }, keeper)).toBe(true)
    expect(field.allowed({ x: 0, z: 0 }, keeper)).toBe(false)
    expect(field.allowed({ x: -40, z: 0 }, keeper)).toBe(false)
    expect(field.allowed({ x: 0, z: 31 }, player)).toBe(false)
  })

  test('a move stops at the zone\'s edge, within a hundredth of a step', () => {
    const to = field.clampMove({ x: 0, z: 0 }, { x: 50, z: 0 }, player)
    expect(to.x).toBeGreaterThan(35 - 0.006)
    expect(to.x).toBeLessThanOrEqual(35)
    expect(field.clampMove({ x: 45, z: 0 }, { x: 0, z: 0 }, keeper).x).toBeGreaterThanOrEqual(35)
    expect(field.clampMove({ x: 0, z: 0 }, { x: 10, z: 10 }, player)).toEqual({ x: 10, z: 10 })
  })

  test('a spot is settled out of a barred zone, into one that keeps, and onto the ground', () => {
    const out = field.settle({ x: 45, z: 2 }, player)
    expect(field.allowed(out, player)).toBe(true)
    expect(Math.hypot(out.x - 50, out.z)).toBeCloseTo(15, 1)
    const back = field.settle({ x: 0, z: 0 }, keeper)
    expect(field.allowed(back, keeper)).toBe(true)
    expect(field.allowed(field.settle({ x: 0, z: 40 }, player), player)).toBe(true)
  })
})

describe('utility', () => {
  type O = { readonly name: string; readonly odds: number; readonly gain: number }
  const considerations: Consideration<O>[] = [
    { name: 'odds', weight: 2, score: (o) => o.odds },
    { name: 'gain', weight: 1, score: (o) => o.gain },
  ]
  const options: O[] = [
    { name: 'safe', odds: 0.9, gain: 0.3 },
    { name: 'bold', odds: 0.4, gain: 1 },
    { name: 'never', odds: 0, gain: 1 },
  ]

  test('a weighted geometric mean, any zero ruling the option out', () => {
    expect(utilityOf(options[0]!, considerations)).toBeCloseTo((0.9 ** 2 * 0.3) ** (1 / 3))
    expect(utilityOf(options[2]!, considerations)).toBe(0)
    expect(ramp(15, 10, 20)).toBeCloseTo(0.5)
    expect(ramp(5, 20, 10)).toBe(1)
  })

  test('the best is taken; temper sometimes takes a near second, and never what scores 0', () => {
    expect(decide(options, considerations, stream(1))!.option.name).toBe('safe')
    expect(decide([options[2]!], considerations, stream(1))).toBeNull()
    const rand = stream(2)
    const taken = new Set<string>()
    for (let i = 0; i < 400; i++) taken.add(decide(options, considerations, rand, 0.5)!.option.name)
    expect(taken).toEqual(new Set(['safe', 'bold']))
  })
})

describe('beats', () => {
  test('beats play one after another, a lead overlapping the last, and say when each starts and ends', () => {
    const b = new Beats<{ readonly seconds: number; readonly name: string }>()
    b.push(0, { seconds: 1, name: 'run' })
    b.push(0, { seconds: 0.5, name: 'windup' })
    const flight = b.push(0, { seconds: 1, name: 'flight' })
    const catchIt = b.push(0, { seconds: 0.4, name: 'catch' }, 0.2)
    expect(flight.start).toBe(1.5)
    expect(catchIt.start).toBeCloseTo(2.3)
    expect(b.end).toBeCloseTo(2.7)
    expect(b.step(0).started.map((s) => s.beat.name)).toEqual(['run'])
    expect(b.playing(0.5)).toEqual([{ beat: { seconds: 1, name: 'run' }, k: 0.5, start: 0 }])
    const at = b.step(1.2)
    expect(at.ended.map((s) => s.beat.name)).toEqual(['run'])
    expect(at.started.map((s) => s.beat.name)).toEqual(['windup'])
    expect(b.playing(2.4).map((p) => p.beat.name)).toEqual(['flight', 'catch'])
    expect(b.busy(2.6)).toBe(true)
    const last = b.step(3)
    expect(last.started.map((s) => s.beat.name)).toEqual(['flight', 'catch'])
    expect(last.ended.map((s) => s.beat.name)).toEqual(['windup', 'flight', 'catch'])
    expect(b.busy(3)).toBe(false)
  })

  test('a rest holds the next beat back; a beat laid when idle starts now', () => {
    const b = new Beats<{ readonly seconds: number }>()
    b.push(0, { seconds: 1 })
    b.rest(0, 2)
    expect(b.push(0, { seconds: 1 }).start).toBe(3)
    expect(b.push(10, { seconds: 1 }).start).toBe(10)
  })
})
