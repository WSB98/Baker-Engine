import { describe, expect, test } from 'vitest'
import { FixedStep, FrameClock, Profiler, Store } from '../src/runtime'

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
})
