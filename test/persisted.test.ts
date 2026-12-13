import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { defined, Persisted, pick } from '../src/runtime'

interface Prefs {
  volume: number
  muted: boolean
}

const read = (s: Partial<Record<keyof Prefs, unknown>>) => defined<Prefs>({ volume: pick.level(s.volume), muted: pick.boolean(s.muted) })

// Node has neither localStorage nor window events: a shared store and one event target stand in
// for the browser, the way two tabs of one origin share both.
const store = new Map<string, string>()
const events = new EventTarget()
/** Another tab saved `key`: the browser fires `storage` in every tab but the one that wrote. */
const otherTabWrote = (key: string, value: object) => {
  store.set(key, JSON.stringify(value))
  events.dispatchEvent(Object.assign(new Event('storage'), { key }))
}

beforeEach(() => {
  store.clear()
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events))
  vi.stubGlobal('removeEventListener', events.removeEventListener.bind(events))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Persisted', () => {
  test('a change saves once it settles, and a bad saved field falls back to its default', () => {
    store.set('k', JSON.stringify({ volume: 7, muted: true }))
    const p = new Persisted<Prefs>('k', { volume: 0.5, muted: false }, read)
    expect(p.get()).toEqual({ volume: 0.5, muted: true })
    p.set({ volume: 0.2 })
    expect(JSON.parse(store.get('k')!).volume).toBe(7)
    vi.runAllTimers()
    expect(JSON.parse(store.get('k')!)).toEqual({ volume: 0.2, muted: true })
    p.dispose()
  })

  // Found 2026-11-18: with two tabs open, the one closed last wrote its stale copy back over the other's change.
  test('another tab\'s save is followed, and leaving writes only what changed here', () => {
    const p = new Persisted<Prefs>('k', { volume: 0.5, muted: false }, read)
    const heard: Prefs[] = []
    p.subscribe((v) => heard.push(v))
    otherTabWrote('k', { volume: 0.9, muted: false })
    expect(p.get().volume).toBe(0.9)
    expect(heard.at(-1)?.volume).toBe(0.9)
    // Leaving with nothing changed here writes nothing.
    otherTabWrote('k', { volume: 0.1, muted: false })
    store.set('k', JSON.stringify({ volume: 0.3, muted: false })) // the other tab again, with no event yet
    p.save()
    expect(JSON.parse(store.get('k')!).volume).toBe(0.3)
    p.dispose()
  })

  test('a change here not yet saved survives another tab\'s save, and lands on top of it', () => {
    const p = new Persisted<Prefs>('k', { volume: 0.5, muted: false }, read)
    p.set({ muted: true })
    otherTabWrote('k', { volume: 0.9, muted: false })
    expect(p.get()).toEqual({ volume: 0.9, muted: true })
    p.save()
    expect(JSON.parse(store.get('k')!)).toEqual({ volume: 0.9, muted: true })
    p.dispose()
  })

  test('another key\'s save is not this one\'s business', () => {
    const p = new Persisted<Prefs>('k', { volume: 0.5, muted: false }, read)
    otherTabWrote('other', { volume: 0.9 })
    expect(p.get().volume).toBe(0.5)
    p.dispose()
    // Disposed: no longer following.
    otherTabWrote('k', { volume: 0.9, muted: false })
    expect(p.get().volume).toBe(0.5)
  })
})
