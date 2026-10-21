import { describe, expect, test } from 'vitest'
import { cadence, divisor, due, FixedStep, FrameClock, Profiler, RefreshMeter, Store } from '../src/runtime'

describe('FixedStep', () => {
  test('runs whole ticks and carries the remainder as alpha', () => {
    const steps = new FixedStep({ step: 1 / 10 })
    expect(steps.advance(250)).toEqual({ ticks: 2, alpha: expect.closeTo(0.5) })
    expect(steps.advance(50).ticks).toBe(1)
  })

  test('snaps intervals within a hair of whole ticks, so 60 Hz never stutters 0-2-0-2', () => {
    const steps = new FixedStep()
    const ticks = [16.5, 16.9, 16.4, 16.9].map((ms) => steps.advance(ms).ticks)
    expect(ticks).toEqual([1, 1, 1, 1])
  })

  test('caps catch-up after a stall', () => {
    const steps = new FixedStep({ step: 1 / 60, maxCatchUp: 5 })
    expect(steps.advance(10_000).ticks).toBe(5)
  })
})

describe('FrameClock', () => {
  test('reads its source until frozen, then holds', () => {
    let t = 1
    const clock = new FrameClock(() => t)
    expect(clock.now()).toBe(1)
    clock.freeze(0.5)
    t = 9
    expect(clock.now()).toBe(0.5)
    expect(clock.isFrozen).toBe(true)
    clock.freeze(null)
    expect(clock.now()).toBe(9)
  })
})

describe('FrameClock hold', () => {
  test('reads a held frame time until released, and never runs backwards past a time already read', () => {
    let t = 10
    const clock = new FrameClock(() => t)
    expect(clock.now()).toBe(10)
    // A frame whose timestamp is a hair earlier than an event already handled keeps the event's time.
    clock.hold(9.999)
    t = 10.5
    expect(clock.now()).toBe(10)
    clock.hold(10.007)
    expect(clock.now()).toBe(10.007)
    // Held times only move forward.
    clock.hold(10.001)
    expect(clock.now()).toBe(10.007)
    clock.hold(null)
    expect(clock.now()).toBe(10.5)
  })

  test('a freeze wins over a held frame', () => {
    const clock = new FrameClock(() => 1)
    clock.hold(2)
    clock.freeze(0.25)
    expect(clock.now()).toBe(0.25)
  })
})

describe('pacing', () => {
  test('rates are whole divisors of the refresh: the 28.8 fps that "30" was on 144 Hz, and what replaces it', () => {
    expect(cadence(30, 144)).toBeCloseTo(28.8)
    expect(cadence(60, 144)).toBe(72)
    expect(cadence(36, 144)).toBe(36)
    expect(cadence(30, 60)).toBe(30)
    expect(cadence(30, 120)).toBe(30)
    expect(cadence(0, 144)).toBe(144)
    expect(divisor(144, 0)).toBe(1)
    // A rate above the refresh still draws every refresh, never none.
    expect(divisor(60, 240)).toBe(1)
  })

  test('every refresh is always due; slower rates wait their turn, with half a refresh of slack', () => {
    const period = 1 / 144
    // A callback that comes early after a late one still renders when the target is every refresh.
    expect(due(10 + period * 0.3, 10, 1, period)).toBe(true)
    // Every fifth refresh (28.8 on 144 Hz): not on the fourth, yes on the fifth, even a little early.
    expect(due(10 + period * 4, 10, 5, period)).toBe(false)
    expect(due(10 + period * 4.6, 10, 5, period)).toBe(true)
  })

  test('the refresh meter finds the period through stalls and wobble, and starts over after a pause', () => {
    const meter = new RefreshMeter()
    expect(meter.hz).toBe(60)
    let t = 0
    for (let i = 0; i < 40; i++) {
      // 144 Hz with a little timestamp jitter, and a long task every tenth frame.
      t += 1 / 144 + (i % 2 ? 0.0002 : -0.0002) + (i % 10 === 9 ? 0.03 : 0)
      meter.sample(t)
    }
    expect(meter.hz).toBeCloseTo(144, -1)
    // A pause (the loop stopped, a hidden tab) is not a gap between refreshes.
    meter.pause()
    meter.sample(t + 5)
    expect(meter.hz).toBeCloseTo(144, -1)
  })
})

describe('Store', () => {
  test('patches state and notifies until unsubscribed', () => {
    const store = new Store({ a: 1, b: 'x' })
    const seen: number[] = []
    const off = store.subscribe((s) => seen.push(s.a))
    store.set({ a: 2 })
    off()
    store.set({ a: 3 })
    expect(seen).toEqual([2])
    expect(store.state).toEqual({ a: 3, b: 'x' })
  })
})

describe('Profiler', () => {
  test('costs nothing while off, and reports scopes over budget while on', () => {
    const p = new Profiler()
    p.begin('update')
    p.end('update')
    expect(p.snapshot().frames).toBe(0)

    p.setEnabled(true)
    p.setBudgets({ update: -1 })
    for (let i = 0; i < 3; i++) {
      p.begin('update')
      p.end('update')
      p.count('draws', 2)
      p.frame()
    }
    const snap = p.snapshot()
    expect(snap.counters['draws']?.p50).toBe(2)
    expect(snap.over).toEqual(['update'])
  })

  test('marks read as events a second, counters per frame, and the report fits in a line', () => {
    const p = new Profiler()
    p.mark('park.throw')
    p.setEnabled(true)
    for (let i = 0; i < 4; i++) {
      if (i % 2) p.mark('park.throw')
      p.count('why:ambient')
      p.begin('park.walkers')
      p.end('park.walkers')
      p.frame()
    }
    const r = p.report()
    // One throw every other frame: half the frame rate, whatever that was in this test's run.
    expect(r.marks['park.throw']).toBeCloseTo(r.fps / 2, 0)
    expect(r.counters['why:ambient']).toBe(1)
    expect(r.top.map(([scope]) => scope)).toContain('park.walkers')
    expect(JSON.stringify(r).length).toBeLessThan(600)
  })
})
