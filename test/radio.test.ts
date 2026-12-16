import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Radio, type Deck, type RadioMode, type Track } from '../src/audio'

/** A deck that only keeps score: what was asked of it, and a position the test moves. */
class FakeDeck implements Deck {
  playing = false
  closed = false
  level = 1
  volume = 1
  position = 0
  plays = 0
  constructor(
    readonly key: string,
    readonly loop: boolean,
    public duration: number,
    private readonly refuse: () => boolean,
  ) {}
  play(): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.refuse()) return Promise.reject(new Error('no gesture yet'))
    this.playing = true
    this.plays++
    return Promise.resolve()
  }
  pause(): void {
    this.playing = false
  }
  fade(to: number): void {
    this.level = to
  }
  setVolume(volume: number): void {
    this.volume = volume
  }
  seek(seconds: number): void {
    this.position = seconds
  }
  close(): void {
    this.closed = true
    this.playing = false
  }
}

/** A radio over fake decks, with every deck it opened in order. */
function radioOf(keys: readonly string[], options: { reserved?: readonly string[]; shuffle?: boolean; mode?: RadioMode; random?: () => number } = {}) {
  const decks: FakeDeck[] = []
  const gate = { refuse: false }
  const tracks: Track[] = keys.map((key) => ({
    key,
    title: key,
    artist: 'test',
    genre: null,
    credit: null,
    open: (loop) => {
      const deck = new FakeDeck(key, loop, 100, () => gate.refuse)
      decks.push(deck)
      return deck
    },
  }))
  const radio = new Radio({ tracks, storageKey: 'test-radio', ...options })
  const live = () => decks.filter((d) => d.playing && !d.closed)
  return { radio, decks, gate, live }
}

/** Let the decks' `play()` promises settle. */
const settled = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('Radio', () => {
  test('plays the first track in rotation, and pause and play carry on in the same deck', async () => {
    const { radio, decks } = radioOf(['a', 'b', 'c'])
    expect(radio.current?.key).toBe('a')
    expect(radio.playing).toBe(false)
    radio.play()
    await settled()
    expect(radio.playing).toBe(true)
    expect(decks.map((d) => d.key)).toEqual(['a'])
    radio.pause()
    expect(radio.playing).toBe(false)
    expect(decks[0]!.playing).toBe(false)
    radio.play()
    await settled()
    expect(decks).toHaveLength(1)
    expect(decks[0]!.plays).toBe(2)
  })

  test('a skip crossfades: the new deck fades in, the old one is closed when the fade is over', async () => {
    const { radio, decks } = radioOf(['a', 'b', 'c'])
    radio.play()
    await settled()
    radio.skip()
    await settled()
    expect(radio.current?.key).toBe('b')
    expect(decks[0]!.level).toBe(0)
    expect(decks[0]!.closed).toBe(false)
    expect(decks[1]!.playing).toBe(true)
    expect(decks[1]!.level).toBe(1)
    await vi.advanceTimersByTimeAsync(700)
    expect(decks[0]!.closed).toBe(true)
  })

  test('a track near its end crossfades into the next, and the last into the first', async () => {
    const { radio, decks } = radioOf(['a', 'b'])
    radio.play()
    await settled()
    decks[0]!.position = 97
    await vi.advanceTimersByTimeAsync(300)
    expect(radio.current?.key).toBe('a')
    decks[0]!.position = 98.5
    await vi.advanceTimersByTimeAsync(300)
    expect(radio.current?.key).toBe('b')
    decks[1]!.position = 99
    await vi.advanceTimersByTimeAsync(300)
    expect(radio.current?.key).toBe('a')
  })

  test('a lone track crossfades into itself', async () => {
    const { radio, decks } = radioOf(['a'])
    radio.play()
    await settled()
    decks[0]!.position = 99
    await vi.advanceTimersByTimeAsync(300)
    expect(decks.map((d) => d.key)).toEqual(['a', 'a'])
    expect(decks[1]!.playing).toBe(true)
  })

  test('back restarts a track more than 3 s in, and goes to the one before nearer its start', async () => {
    const { radio, decks } = radioOf(['a', 'b', 'c'])
    radio.play()
    await settled()
    decks[0]!.position = 10
    radio.skip(-1)
    expect(decks).toHaveLength(1)
    expect(decks[0]!.position).toBe(0)
    radio.skip(-1)
    expect(radio.current?.key).toBe('c')
  })

  test('reserved tracks start out of rotation, one track always stays in, and unknown keys are ignored', async () => {
    const { radio } = radioOf(['a', 'b', 'battle'], { reserved: ['battle', 'gone'] })
    expect(radio.inRotation('battle')).toBe(false)
    expect(radio.state.off).toEqual(['battle'])
    radio.setInRotation('a', false)
    expect(radio.inRotation('a')).toBe(false)
    radio.setInRotation('b', false)
    expect(radio.inRotation('b')).toBe(true)
    radio.setInRotation('nothing', false)
    expect(radio.state.off).toEqual(['a', 'battle'])
    radio.play()
    await settled()
    expect(radio.current?.key).toBe('b')
  })

  test('from a picked track that is out of rotation, forward is the first in rotation and back the last', async () => {
    const { radio } = radioOf(['a', 'b', 'c', 'battle'], { reserved: ['battle'] })
    radio.select('battle')
    await settled()
    radio.skip(-1)
    expect(radio.current?.key).toBe('c')
    radio.select('battle')
    radio.skip()
    expect(radio.current?.key).toBe('a')
  })

  test('shuffle never repeats the track that is playing', async () => {
    let n = 0
    const { radio } = radioOf(['a', 'b', 'c', 'd'], { shuffle: true, random: () => (n++ % 10) / 10 })
    radio.play()
    await settled()
    let last = radio.current!.key
    for (let i = 0; i < 20; i++) {
      radio.skip()
      expect(radio.current!.key).not.toBe(last)
      last = radio.current!.key
    }
  })

  test('a refused start is tried again, and the track is announced once it is heard', async () => {
    const { radio, gate, decks } = radioOf(['a', 'b'])
    const heard: string[] = []
    radio.onTrack((t) => heard.push(t.key))
    gate.refuse = true
    radio.play()
    await settled()
    expect(radio.playing).toBe(false)
    expect(heard).toEqual([])
    gate.refuse = false
    radio.play()
    await settled()
    expect(radio.playing).toBe(true)
    expect(decks).toHaveLength(1)
    expect(heard).toEqual(['a'])
  })

  test('two quick picks announce only the track that is heard', async () => {
    const { radio } = radioOf(['a', 'b', 'c'])
    const heard: string[] = []
    radio.onTrack((t) => heard.push(t.key))
    radio.select('b')
    radio.select('c')
    await settled()
    expect(heard).toEqual(['c'])
  })

  test('the level and the master multiply into every deck', async () => {
    const { radio, decks } = radioOf(['a', 'b'])
    radio.play()
    await settled()
    radio.setLevel(0.4)
    radio.setMaster(0.5)
    expect(decks[0]!.volume).toBeCloseTo(0.2)
    radio.skip()
    expect(decks[1]!.volume).toBeCloseTo(0.2)
  })
})

describe('Radio saves', () => {
  // A shared store and one event target stand in for two tabs of one origin, as in `persisted.test.ts`.
  const store = new Map<string, string>()
  const events = new EventTarget()
  const otherTabWrote = (value: object) => {
    store.set('test-radio', JSON.stringify(value))
    events.dispatchEvent(Object.assign(new Event('storage'), { key: 'test-radio' }))
  }
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
    vi.stubGlobal('addEventListener', events.addEventListener.bind(events))
    vi.stubGlobal('removeEventListener', events.removeEventListener.bind(events))
  })
  afterEach(() => vi.unstubAllGlobals())

  test("another tab's pause, pick and place are its own; its level and rotation are shared", async () => {
    const { radio, decks, live } = radioOf(['a', 'b', 'c'])
    let drawn = 0
    radio.subscribe(() => drawn++)
    radio.play()
    await settled()
    const before = drawn
    // The other tab paused on track b, 30 s in, turned the music down and took c out.
    otherTabWrote({ on: false, track: 'b', at: 30, level: 0.2, off: ['c'], seen: ['a', 'b', 'c'] })
    expect(radio.state).toMatchObject({ on: true, track: null, at: 0, level: 0.2, off: ['c'] })
    expect(radio.playing).toBe(true)
    expect(radio.current?.key).toBe('a')
    expect(live().map((d) => d.key)).toEqual(['a'])
    expect(decks[0]!.volume).toBeCloseTo(0.2)
    expect(drawn).toBeGreaterThan(before)
    // This tab's next change is still its own.
    radio.skip()
    await settled()
    expect(radio.current?.key).toBe('b')
    expect(radio.state.on).toBe(true)
    radio.dispose()
  })

  test('a reserved track the game adds later starts out of a saved rotation, and one the player ticked in stays in', () => {
    store.set('test-radio', JSON.stringify({ off: [], seen: ['a', 'battle'] }))
    const { radio } = radioOf(['a', 'battle', 'siege', 'tune'], { reserved: ['battle', 'siege'] })
    expect(['a', 'battle', 'siege', 'tune'].map((k) => radio.inRotation(k))).toEqual([true, true, false, true])
    expect(radio.state.seen).toEqual(['a', 'battle', 'siege', 'tune'])
  })

  test('a save from before tracks were remembered knows its reserved tracks by what it has out', () => {
    store.set('test-radio', JSON.stringify({ off: ['battle'] }))
    const { radio } = radioOf(['a', 'battle', 'siege'], { reserved: ['battle', 'siege'] })
    expect(radio.state.off).toEqual(['battle', 'siege'])
  })

  test('a new player starts with every reserved track out, and nothing written until they change something', () => {
    const { radio } = radioOf(['a', 'battle'], { reserved: ['battle'] })
    expect(radio.state.off).toEqual(['battle'])
    vi.advanceTimersByTime(5000)
    expect(store.size).toBe(0)
  })
})

describe('Radio modes', () => {
  test("auto plays the game's playlist, whatever the player ticked, and does not cut a track short when it changes", async () => {
    const { radio, decks } = radioOf(['day', 'night', 'battle'], { reserved: ['battle'], mode: 'auto' })
    radio.setPlaylist(['day'])
    expect(['day', 'night', 'battle'].map((k) => radio.inRotation(k))).toEqual([true, false, false])
    radio.play()
    await settled()
    expect(radio.current?.key).toBe('day')
    // Night falls: the day's track plays on to its end, and the next comes from the new list.
    radio.setPlaylist(['night', 'gone'])
    expect(radio.current?.key).toBe('day')
    expect(decks).toHaveLength(1)
    decks[0]!.position = 99
    await vi.advanceTimersByTimeAsync(300)
    expect(radio.current?.key).toBe('night')
  })

  test('auto begins on its own list, not on a pick left from outside it', async () => {
    const { radio, decks } = radioOf(['day', 'night', 'battle'], { reserved: ['battle'] })
    radio.select('battle')
    await settled()
    decks[0]!.position = 30
    radio.pause()
    radio.setMode('scenes')
    radio.setPlaylist(['night'])
    radio.setMode('auto')
    radio.play()
    await settled()
    expect(radio.current?.key).toBe('night')
    // The place saved was the battle track's, not this one's.
    expect(decks.at(-1)!.position).toBe(0)
  })

  test('auto with no playlist, or one that fits nothing, is the player ticks', () => {
    const { radio } = radioOf(['a', 'b', 'battle'], { reserved: ['battle'], mode: 'auto' })
    expect(['a', 'b', 'battle'].map((k) => radio.inRotation(k))).toEqual([true, true, false])
    radio.setPlaylist(['nothing we have'])
    expect(['a', 'b', 'battle'].map((k) => radio.inRotation(k))).toEqual([true, true, false])
  })

  test("a tick in auto makes the game's list the player's own", () => {
    const { radio } = radioOf(['day', 'night', 'battle'], { reserved: ['battle'], mode: 'auto' })
    radio.setPlaylist(['day'])
    radio.setInRotation('battle', true)
    expect(radio.state.mode).toBe('own')
    expect(radio.state.off).toEqual(['night'])
    // The game's list no longer decides.
    radio.setPlaylist(['night'])
    expect(['day', 'night', 'battle'].map((k) => radio.inRotation(k))).toEqual([true, false, true])
    radio.setMode('auto')
    expect(['day', 'night', 'battle'].map((k) => radio.inRotation(k))).toEqual([false, true, false])
  })

  test('scenes mode is silent but for a scene, which fades in and leaves silence behind', async () => {
    const { radio, decks, live } = radioOf(['a', 'battle'], { reserved: ['battle'], mode: 'scenes' })
    radio.play()
    await settled()
    expect(radio.current).toBeNull()
    expect(decks).toEqual([])
    radio.skip()
    expect(decks).toEqual([])

    const release = radio.hold(['battle'], 1)
    await settled()
    expect(live().map((d) => d.key)).toEqual(['battle'])
    expect(decks[0]!.level).toBe(1)
    release()
    await settled()
    expect(radio.current).toBeNull()
    await vi.advanceTimersByTimeAsync(1100)
    expect(decks[0]!.closed).toBe(true)
    expect(decks).toHaveLength(1)
  })

  test('scenes mode still obeys pause, and its switch turns back on', async () => {
    const { radio, live } = radioOf(['a', 'battle'], { mode: 'scenes' })
    radio.play()
    radio.toggle()
    expect(radio.state.on).toBe(false)
    radio.hold(['battle'])
    await settled()
    expect(live()).toEqual([])
    radio.toggle()
    await settled()
    expect(live().map((d) => d.key)).toEqual(['battle'])
  })

  test('going into scenes mode fades the player track out, and leaving it brings one back', async () => {
    const { radio, decks, live } = radioOf(['a', 'b'])
    radio.play()
    await settled()
    radio.setMode('scenes')
    expect(decks[0]!.level).toBe(0)
    await vi.advanceTimersByTimeAsync(700)
    expect(decks[0]!.closed).toBe(true)
    expect(live()).toEqual([])
    radio.setMode('own')
    await settled()
    expect(live().map((d) => d.key)).toEqual(['a'])
  })

  test('scenes mode chosen during a scene leaves nothing to come back to', async () => {
    const { radio, decks, live } = radioOf(['a', 'battle'])
    radio.play()
    await settled()
    const release = radio.hold(['battle'], 1)
    await settled()
    radio.setMode('scenes')
    expect(decks[0]!.closed).toBe(true)
    release()
    await vi.advanceTimersByTimeAsync(1100)
    expect(live()).toEqual([])
    expect(radio.current).toBeNull()
  })

  test('picking a track in scenes mode is asking for music again', async () => {
    const { radio, live } = radioOf(['a', 'b'], { mode: 'scenes' })
    radio.select('b')
    await settled()
    expect(radio.state.mode).toBe('own')
    expect(live().map((d) => d.key)).toEqual(['b'])
  })
})

describe('Radio.hold', () => {
  test('one track loops over the paused player track, and the release brings that back where it was', async () => {
    const { radio, decks, live } = radioOf(['a', 'b', 'battle'], { reserved: ['battle'] })
    radio.play()
    await settled()
    decks[0]!.position = 42
    const release = radio.hold(['battle'], 1)
    await settled()
    expect(radio.holding).toBe(true)
    expect(radio.current?.key).toBe('battle')
    expect(decks[1]!.loop).toBe(true)
    // The player's deck fades out, then is paused and kept, not closed.
    expect(decks[0]!.level).toBe(0)
    await vi.advanceTimersByTimeAsync(1100)
    expect(decks[0]!.playing).toBe(false)
    expect(decks[0]!.closed).toBe(false)
    expect(live().map((d) => d.key)).toEqual(['battle'])
    // A looping deck is never advanced from, however near its end it says it is.
    decks[1]!.position = 99.9
    await vi.advanceTimersByTimeAsync(600)
    expect(radio.current?.key).toBe('battle')

    release()
    await settled()
    expect(radio.holding).toBe(false)
    expect(radio.current?.key).toBe('a')
    expect(decks[0]!.playing).toBe(true)
    expect(decks[0]!.level).toBe(1)
    expect(decks[0]!.position).toBe(42)
    await vi.advanceTimersByTimeAsync(1100)
    expect(decks[1]!.closed).toBe(true)
    expect(decks).toHaveLength(2)
    expect(radio.state.track).toBeNull()
  })

  test('several tracks play in order and go round, outside the rotation', async () => {
    const { radio, decks } = radioOf(['a', 'x', 'y'], { reserved: ['x', 'y'] })
    radio.play()
    await settled()
    radio.hold(['x', 'y'], 1)
    await settled()
    expect(decks[1]!.loop).toBe(false)
    decks[1]!.position = 99
    await vi.advanceTimersByTimeAsync(300)
    expect(radio.current?.key).toBe('y')
    decks[2]!.position = 99
    await vi.advanceTimersByTimeAsync(300)
    expect(radio.current?.key).toBe('x')
    radio.skip()
    expect(radio.current?.key).toBe('y')
  })

  test('a hold changes what plays, never whether: paused music stays silent through it', async () => {
    const { radio, live } = radioOf(['a', 'battle'])
    radio.play()
    await settled()
    radio.pause()
    const release = radio.hold(['battle'])
    await settled()
    expect(radio.current?.key).toBe('battle')
    expect(live()).toEqual([])
    release()
    await settled()
    expect(live()).toEqual([])
    expect(radio.current?.key).toBe('a')
    radio.play()
    await settled()
    expect(live().map((d) => d.key)).toEqual(['a'])
  })

  test('a hold before anything has played starts with the first gesture, and its release goes to the player track', async () => {
    const { radio, gate, live } = radioOf(['a', 'title'], { reserved: ['title'] })
    gate.refuse = true
    const release = radio.hold(['title'], 1)
    await settled()
    expect(live()).toEqual([])
    gate.refuse = false
    radio.play()
    await settled()
    expect(live().map((d) => d.key)).toEqual(['title'])
    release()
    await settled()
    expect(radio.current?.key).toBe('a')
    await vi.advanceTimersByTimeAsync(1100)
    expect(live().map((d) => d.key)).toEqual(['a'])
  })

  test('a second hold replaces the first, whose release then does nothing', async () => {
    const { radio, decks, live } = radioOf(['a', 'title', 'battle'])
    radio.play()
    await settled()
    const first = radio.hold(['title'], 1)
    const second = radio.hold(['battle'], 1)
    await settled()
    first()
    expect(radio.current?.key).toBe('battle')
    second()
    await settled()
    await vi.advanceTimersByTimeAsync(1100)
    expect(live().map((d) => d.key)).toEqual(['a'])
    expect(decks.filter((d) => !d.closed).map((d) => d.key)).toEqual(['a'])
  })

  test("the player's pick ends a hold", async () => {
    const { radio, decks } = radioOf(['a', 'b', 'battle'])
    radio.play()
    await settled()
    const release = radio.hold(['battle'], 1)
    radio.select('b')
    await settled()
    expect(radio.holding).toBe(false)
    expect(radio.current?.key).toBe('b')
    expect(decks[0]!.closed).toBe(true)
    release()
    expect(radio.current?.key).toBe('b')
  })

  test('an unknown key holds nothing', () => {
    const { radio } = radioOf(['a'])
    radio.hold(['nothing'])()
    expect(radio.holding).toBe(false)
  })
})
