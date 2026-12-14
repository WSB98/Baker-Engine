import { describe, expect, test } from 'vitest'
import { Assets, browserStore, memoryStore, requester, respond, type MessageEnd } from '../src/runtime'
import { walkGridData, walkGridFrom, walkGridOf, type WalkGround } from '../src/nav'

// The desktop seam (ARCHITECTURE.md, decisions log, 2026-12-14): storage, assets, workers, grids in plain arrays.

describe('storage', () => {
  test('a memory store keeps text by key, and forgets on removal', () => {
    const s = memoryStore()
    expect(s.getItem('save')).toBeNull()
    s.setItem('save', '{"turn":3}')
    expect(s.getItem('save')).toBe('{"turn":3}')
    s.removeItem('save')
    expect(s.getItem('save')).toBeNull()
  })

  test('asking for the browser store never throws, even with none', () => {
    expect(() => browserStore()).not.toThrow()
  })
})

describe('assets', () => {
  test('ids resolve to their URLs, by prefix in the order registered, and the latest registration wins', () => {
    const a = new Assets([
      ['flag:torrek', '/f/torrek.png'],
      ['flag:mire', '/f/mire.png'],
      ['sound:bell', '/s/bell.ogg'],
    ])
    expect(a.ids('flag:')).toEqual(['flag:torrek', 'flag:mire'])
    expect(a.url('flag:mire')).toBe('/f/mire.png')
    a.register('flag:mire', 'app://flags/mire.png')
    expect(a.url('flag:mire')).toBe('app://flags/mire.png')
    expect(a.url('flag:none')).toBeNull()
  })

  test('bytes are read once and kept; an id never registered is refused', async () => {
    const a = new Assets([['note', 'data:text/plain,hello']])
    const first = a.bytes('note')
    expect(a.bytes('note')).toBe(first)
    expect(new TextDecoder().decode(await first)).toBe('hello')
    await expect(a.bytes('nothing')).rejects.toThrow('no asset nothing')
    await expect(a.image('nothing')).rejects.toThrow('no asset nothing')
  })
})

describe('workers', () => {
  const pair = (): [MessageEnd, MessageEnd] => {
    const { port1, port2 } = new MessageChannel()
    return [port1 as unknown as MessageEnd, port2 as unknown as MessageEnd]
  }

  test('each request gets its own reply, out of order or not, and errors come back as rejections', async () => {
    const [page, worker] = pair()
    respond<number, number>(worker, async (n) => {
      if (n < 0) throw new Error(`no square root of ${n}`)
      // The larger the number, the sooner the answer: replies cross.
      await new Promise((r) => setTimeout(r, 30 - n))
      return { reply: Math.sqrt(n) }
    })
    const ask = requester<number, number>(page)
    const replies = await Promise.all([ask(4), ask(9), ask(25)])
    expect(replies).toEqual([2, 3, 5])
    await expect(ask(-1)).rejects.toThrow('no square root of -1')
    ;(page as unknown as MessagePort).close()
  })

  test('transferred arrays move rather than copy', async () => {
    const [page, worker] = pair()
    respond<Float32Array, number>(worker, (a) => ({ reply: a.reduce((s, v) => s + v, 0) }))
    const ask = requester<Float32Array, number>(page)
    const sent = Float32Array.of(1, 2, 3)
    expect(await ask(sent, [sent.buffer])).toBe(6)
    expect(sent.byteLength).toBe(0)
    ;(page as unknown as MessagePort).close()
  })
})

describe('a walking grid in plain arrays', () => {
  const FLAT: WalkGround = { heightAt: () => 0, dry: () => true }
  const scale = { cell: 0.25, stands: 0.35, overhead: 1.2, steep: 0.9, greed: 1.6, budget: 20_000 }

  test('rebuilt from its arrays, a grid walks the same, walkways and all', () => {
    // A wall across the middle with a deck over it.
    const wall = [-2, 0, -0.1, 2, 0, -0.1, 2, 1, -0.1, -2, 0, -0.1, 2, 1, -0.1, -2, 1, -0.1]
    const deck = { from: [0, 0, -0.6], to: [0, 0, 0.6], sag: 0 } as const
    const built = walkGridOf({ position: Float32Array.from(wall) }, FLAT, { reach: 3, floating: false, scale, walkways: [deck] })
    const data = walkGridData(built)
    const again = walkGridFrom(structuredClone(data), FLAT, [deck])
    expect(again.open).toEqual(built.open)
    expect([...again.laid.keys()]).toEqual([...built.laid.keys()])
    expect(again.path({ x: 0.5, z: -2 }, { x: 0.5, z: 2 })).toEqual(built.path({ x: 0.5, z: -2 }, { x: 0.5, z: 2 }))
    expect(() => walkGridFrom(data, FLAT, [])).toThrow('walkway 0, of 0')
  })
})
