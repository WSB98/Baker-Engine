import { describe, expect, test } from 'vitest'
import { stream } from '../src/math'
import { aimThrow, dealItem, Effects, Held, Pickups, Spawners, strikeTargets, Throws, type EffectRow, type ItemRow, type ItemUse, type StrikeRow, type ThrowEnd } from '../src/play'

const DT = 1 / 60

describe('Effects', () => {
  type Id = 'muck' | 'spur' | 'shy'
  type Stat = 'speed' | 'steer' | 'view'
  const ROWS: Record<Id, EffectRow<Stat>> = {
    muck: { seconds: 2, stacking: 'refresh', modifiers: [{ stat: 'view', times: 0.4 }] },
    spur: { seconds: 1, stacking: 'extend', most: 3, modifiers: [{ stat: 'speed', plus: 2 }] },
    shy: { seconds: 1.5, stacking: 'stack', most: 2, modifiers: [{ stat: 'speed', times: 0.8 }, { stat: 'steer', plus: 0.1 }] },
  }

  test('modifiers fold over a base, multiply then add, once a stack; they run out and are said to', () => {
    const e = new Effects(ROWS)
    expect(e.apply('shy', 3)).toBe(true)
    expect(e.apply('spur')).toBe(true)
    expect(e.value('speed', 10)).toBeCloseTo(10 * 0.8 + 2)
    expect(e.apply('shy')).toBe(false)
    expect(e.apply('shy')).toBe(false)
    // Capped at two stacks.
    expect(e.value('speed', 10)).toBeCloseTo(10 * 0.64 + 2)
    expect(e.value('steer', 0)).toBeCloseTo(0.2)
    expect(e.value('view', 1)).toBe(1)
    const ended: Id[] = []
    for (let k = 0; k < 61; k++) e.step(DT, ended)
    // The spur ran out at 1 s; the shy is still on, half left.
    expect(e.has('spur')).toBe(false)
    expect(e.share('shy')).toBeCloseTo(0.5 / 1.5, 1)
    for (let k = 0; k < 40 && !ended.includes('shy'); k++) e.step(DT, ended)
    expect(ended).toEqual(['shy'])
    expect(e.value('speed', 10)).toBe(10)
  })

  test('refresh starts again, extend adds up to its cap', () => {
    const e = new Effects(ROWS)
    e.apply('muck')
    e.step(1.5)
    e.apply('muck')
    expect(e.on[0]!.left).toBe(2)
    e.apply('spur')
    for (let k = 0; k < 5; k++) e.apply('spur')
    expect(e.on.find((x) => x.id === 'spur')!.left).toBe(3)
  })
})

describe('items', () => {
  type Id = 'cabbage' | 'lance' | 'oats'
  const ROWS: Record<Id, ItemRow<Id>> = {
    cabbage: { id: 'cabbage', uses: 3, cooldown: 0.5, weight: 2 },
    lance: { id: 'lance', uses: 1, cooldown: 0, weight: 1, lean: -0.5 },
    oats: { id: 'oats', uses: 1, cooldown: 0, weight: 1, lean: 1 },
  }
  const LIST = Object.values(ROWS)

  test('a held item is used through its own kind, spends its uses, waits its cooldown, and is gone', () => {
    let thrown = 0
    let haveTarget = false
    const kinds: Record<Id, ItemUse<null>> = {
      cabbage: () => {
        if (!haveTarget) return false
        thrown++
        return true
      },
      lance: () => true,
      oats: () => true,
    }
    const h = new Held<Id>()
    expect(h.use(ROWS, kinds, null)).toBe(false)
    h.give(ROWS.cabbage)
    // Nothing to throw at: held off, nothing spent.
    expect(h.use(ROWS, kinds, null)).toBe(false)
    expect(h.uses).toBe(3)
    haveTarget = true
    expect(h.use(ROWS, kinds, null)).toBe(true)
    expect(h.use(ROWS, kinds, null)).toBe(false)
    for (let k = 0; k < 31; k++) h.step(DT)
    expect(h.use(ROWS, kinds, null)).toBe(true)
    h.step(1)
    expect(h.use(ROWS, kinds, null)).toBe(true)
    expect(thrown).toBe(3)
    expect(h.item).toBeNull()
  })

  test('the deal follows the weights and leans by place', () => {
    const rand = stream(5)
    const count = (place: number) => {
      const n: Record<Id, number> = { cabbage: 0, lance: 0, oats: 0 }
      for (let k = 0; k < 4000; k++) n[dealItem(LIST, rand(), place).id]++
      return n
    }
    const mid = count(0.5)
    expect(mid.cabbage / 4000).toBeCloseTo(0.5, 1)
    const first = count(0)
    const last = count(1)
    expect(first.oats).toBe(0)
    expect(last.oats).toBeGreaterThan(mid.oats * 1.5)
    expect(first.lance).toBeGreaterThan(last.lance * 2)
  })

  test('a pickup goes to the first over it and comes back', () => {
    const p = new Pickups([{ x: 0, z: 0 }, { x: 10, z: 0 }], 4, 0.5)
    expect(p.take(0.9, 0, 0.5)).toBe(0)
    expect(p.take(0.9, 0, 0.5)).toBe(-1)
    expect(p.take(3, 0, 0.5)).toBe(-1)
    for (let k = 0; k < 4 * 60 + 1; k++) p.step(DT)
    expect(p.take(0, 0, 0.5)).toBe(0)
  })
})

describe('Throws', () => {
  const G = 9.8
  const flat = () => 0

  test('aimed at a moving target, a throw meets it', () => {
    const from = { x: 0, y: 2, z: 0 }
    const target = { x: 8, y: 0, z: -6, vx: 0, vz: 6, radius: 0.8, height: 1.6 }
    const v = aimThrow(from, { x: target.x, y: 1, z: target.z, vx: target.vx, vz: target.vz }, 1, G)
    const throws = new Throws<'cabbage'>({ gravity: G })
    throws.launch('cabbage', -1, from, v, 0.15)
    let hit: ThrowEnd<'cabbage'> | null = null
    const at = { ...target }
    for (let k = 0; k < 120 && !hit; k++) {
      at.z += at.vz * DT
      hit = throws.step(DT, [at], flat)[0] ?? null
    }
    expect(hit?.how).toBe('hit')
    expect(throws.flying).toHaveLength(0)
  })

  test('a fast throw is swept: it can\'t pass through a thin target between steps', () => {
    const throws = new Throws<'bolt'>({ gravity: 0 })
    throws.launch('bolt', -1, { x: 0, y: 1, z: 0 }, { vx: 0, vy: 0, vz: 120 }, 0.05)
    const ends = throws.step(DT, [{ x: 0, y: 0, z: 1, radius: 0.2, height: 2 }], flat)
    expect(ends[0]).toMatchObject({ how: 'hit', target: 0 })
    expect((ends[0] as { z: number }).z).toBeCloseTo(0.75, 5)
  })

  test('a throw misses over a target\'s head, lands, and never hits its thrower early', () => {
    const throws = new Throws<'cabbage'>({ gravity: G })
    const me = { x: 0, y: 0, z: 0, radius: 1, height: 2 }
    const short = { x: 0, y: 0, z: 3, radius: 0.5, height: 1 }
    throws.launch('cabbage', 0, { x: 0, y: 1, z: 0 }, { vx: 0, vy: 6, vz: 5 }, 0.1)
    const all: ThrowEnd<'cabbage'>[] = []
    for (let k = 0; k < 300 && throws.flying.length; k++) all.push(...throws.step(DT, [me, short], flat))
    expect(all).toHaveLength(1)
    expect(all[0]!.how).toBe('land')
  })
})

describe('strikeTargets', () => {
  const LANCE: StrikeRow = { reach: 4, arc: 0.5, side: 'left', windup: 0.3, force: 3 }
  const POLE: StrikeRow = { reach: 3, arc: 1.2, side: 'right', windup: 0.2, force: 2, most: 2 }

  test('a strike out to the left lands on what is to the left in reach, nearest first', () => {
    // Facing +z, turning toward +x as nav has it: the left is +x.
    const me = { x: 0, z: 0, radius: 1 }
    const bodies = [me, { x: 3, z: 0.4, radius: 1 }, { x: 6, z: 0, radius: 1 }, { x: -3, z: 0, radius: 1 }, { x: 0, z: 3, radius: 1 }]
    const hits = strikeTargets(LANCE, me, 0, bodies, 0)
    expect(hits.map((h) => h.target)).toEqual([1])
    expect(hits[0]!.dx).toBeGreaterThan(0.9)
    // The pole swings out to the right (-x); the body straight ahead is just outside its arc.
    expect(strikeTargets(POLE, me, 0, bodies, 0).map((h) => h.target)).toEqual([3])
    // Turned round, facing -z: its left is -x.
    expect(strikeTargets(LANCE, me, Math.PI, bodies, 0).map((h) => h.target)).toEqual([3])
  })

  test('the arc widens by the target\'s size, and `most` caps the hits', () => {
    const me = { x: 0, z: 0, radius: 1 }
    const wide = [me, { x: -2, z: 1.4, radius: 0.9 }, { x: -2.5, z: -1.2, radius: 0.9 }]
    expect(strikeTargets(POLE, me, 0, wide, 0)).toHaveLength(2)
    expect(strikeTargets({ ...POLE, most: 1 }, me, 0, wide, 0)).toHaveLength(1)
    expect(strikeTargets({ ...POLE, arc: 0.1 }, me, 0, [me, { x: -2, z: 1.4, radius: 0.1 }], 0)).toHaveLength(0)
  })
})

describe('Spawners', () => {
  test('a spawner acts on the nearest target in reach, coming toward it, then waits a seeded while', () => {
    const s = new Spawners([{ x: 0, y: 1, z: 0 }], { reach: 10, wait: [2, 4], ahead: true }, stream(3))
    s.spots[0]!.wait = 0
    // Going away: nothing.
    expect(s.step(DT, [{ x: 0, z: 5, vx: 0, vz: 5 }])).toHaveLength(0)
    const fires = s.step(DT, [{ x: 0, z: 12, vz: -5 }, { x: 0, z: 6, vz: -5 }, { x: 0, z: 4, vz: -5 }], (k) => k !== 2)
    expect(fires).toEqual([{ spawner: 0, target: 1 }])
    expect(s.spots[0]!.wait).toBeGreaterThanOrEqual(2)
    expect(s.spots[0]!.wait).toBeLessThanOrEqual(4)
  })

  test('a crowd never volleys, and the same seed throws the same', () => {
    const run = () => {
      const spots = Array.from({ length: 12 }, (_, i) => ({ x: i * 2, y: 1, z: 0 }))
      const s = new Spawners(spots, { reach: 30, wait: [1, 3], chance: 2, most: 1 }, stream(9))
      const log: string[] = []
      for (let k = 0; k < 600; k++) {
        const f = s.step(DT, [{ x: 10, z: 5 }])
        expect(f.length).toBeLessThanOrEqual(1)
        for (const x of f) log.push(`${k}:${x.spawner}`)
      }
      return log
    }
    const a = run()
    expect(a.length).toBeGreaterThan(10)
    expect(run()).toEqual(a)
  })
})
