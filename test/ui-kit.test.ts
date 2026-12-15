import { describe, expect, test } from 'vitest'
import { Painter, type Paintable } from '../src/render/painter'
import { IdleClips, panelHeight, panelLimits, type Timers } from '../src/runtime'

describe('panelLimits and panelHeight', () => {
  const docked = { above: 64, below: 124, gap: 12 }
  const sizes = { peek: 132, card: 480 }

  test('tall is the window less what is docked around it; card is capped by tall', () => {
    expect(panelLimits(900, docked, sizes)).toEqual({ peek: 132, card: 480, tall: 700 })
    expect(panelLimits(720, docked, sizes)).toEqual({ peek: 132, card: 480, tall: 520 })
    expect(panelLimits(600, docked, sizes)).toEqual({ peek: 132, card: 400, tall: 400 })
  })

  test('a window too short for more still gets the peek', () => {
    expect(panelLimits(200, docked, sizes)).toEqual({ peek: 132, card: 132, tall: 132 })
  })

  test('the drawn height is the content, between the peek and the size asked for', () => {
    const limits = panelLimits(768, docked, sizes)
    expect(panelHeight('card', 619, limits)).toBe(480)
    expect(panelHeight('tall', 619, limits)).toBe(568)
    expect(panelHeight('tall', 300.2, limits)).toBe(301)
    expect(panelHeight('card', 40, limits)).toBe(132)
    expect(panelHeight('peek', 619, limits)).toBe(132)
  })
})

/** Timers on a hand-wound clock. */
function fakeTime() {
  let now = 0
  let next = 1
  const pending = new Map<number, { at: number; fn: () => void }>()
  const timers: Timers = {
    set(fn, ms) {
      pending.set(next, { at: now + ms, fn })
      return next++
    },
    clear(id) {
      pending.delete(id)
    },
  }
  /** Runs every timer due up to `to`, in order. */
  const run = (to: number) => {
    for (;;) {
      const due = [...pending.entries()].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      pending.delete(due[0])
      now = due[1].at
      due[1].fn()
    }
    now = to
  }
  return { timers, run, now: () => now, pending }
}

describe('IdleClips', () => {
  // The sneeze at 61 s, clear of the blink at 60 s.
  const clips = { blink: { ms: 140, every: [4, 4] as const }, sneeze: { ms: 1600, every: [61, 61] as const } }

  test('plays each clip at its own rate, one at a time', () => {
    const t = fakeTime()
    const played: string[] = []
    const idle = new IdleClips({ clips, play: (c) => played.push(`${c}@${t.now()}`), may: () => true, random: () => 0, now: t.now, timers: t.timers })
    idle.start()
    t.run(12_100)
    expect(played).toEqual(['blink@4000', 'blink@8000', 'blink@12000'])
    t.run(61_500)
    expect(played.filter((p) => p.startsWith('sneeze'))).toEqual(['sneeze@61000'])
    expect(idle.played).toBe(16)
  })

  test('a clip due while another plays waits for its next turn instead of queueing', () => {
    const t = fakeTime()
    const played: string[] = []
    const idle = new IdleClips({ clips: { long: { ms: 5000, every: [1, 1] as const } }, play: (c) => played.push(c), may: () => true, random: () => 0, now: t.now, timers: t.timers })
    idle.start()
    t.run(4500)
    // Due at 1 s (plays to 6 s); due again at 2, 3 and 4 s while it plays: skipped.
    expect(played).toEqual(['long'])
    expect(idle.playing).toBe('long')
    t.run(7100)
    expect(played).toEqual(['long', 'long'])
  })

  test('nothing plays while it may not, and nothing is owed after', () => {
    const t = fakeTime()
    let allowed = false
    const played: string[] = []
    const idle = new IdleClips({ clips, play: (c) => played.push(c), may: () => allowed, random: () => 0, now: t.now, timers: t.timers })
    idle.start()
    t.run(30_000)
    expect(played).toEqual([])
    allowed = true
    t.run(32_100)
    expect(played).toEqual(['blink'])
  })

  test('holds one timer between clips, and none once stopped', () => {
    const t = fakeTime()
    const idle = new IdleClips({ clips, play: () => {}, may: () => true, random: () => 0.5, now: t.now, timers: t.timers })
    idle.start()
    expect(t.pending.size).toBe(1)
    idle.dispose()
    expect(t.pending.size).toBe(0)
  })

  test('a clip played by hand counts, and is refused while one plays', () => {
    const t = fakeTime()
    const idle = new IdleClips({ clips, play: () => {}, may: () => true, now: t.now, timers: t.timers })
    expect(idle.play('sneeze')).toBe(true)
    expect(idle.play('blink')).toBe(false)
    t.run(1600)
    expect(idle.playing).toBe(null)
    expect(idle.playedMs).toBe(1600)
  })

  test('a clip the picture lacks is refused, not thrown', () => {
    const t = fakeTime()
    const idle = new IdleClips<'blink' | 'sneeze' | 'yawn'>({ clips, play: () => {}, may: () => true, now: t.now, timers: t.timers })
    expect(idle.play('yawn')).toBe(false)
    expect(idle.played).toBe(0)
  })
})

describe('Painter', () => {
  const stand = () => {
    const sizes: (readonly [number, number])[] = []
    let made = 0
    let disposed = 0
    const make = (): Paintable => {
      made++
      return { setSize: (w, h) => void sizes.push([w, h]), dispose: () => void disposed++ }
    }
    return { make, sizes, made: () => made, disposed: () => disposed }
  }

  test('makes one renderer, runs jobs one at a time in order, and shrinks it after each', async () => {
    const s = stand()
    const painter = new Painter(s.make)
    const order: string[] = []
    const slow = painter.paint(async (r) => {
      r.setSize(400, 300)
      await new Promise((done) => setTimeout(done, 10))
      order.push('slow')
      return 1
    })
    const quick = painter.paint(() => {
      order.push('quick')
      return 2
    })
    expect(await Promise.all([slow, quick])).toEqual([1, 2])
    expect(order).toEqual(['slow', 'quick'])
    expect(s.made()).toBe(1)
    expect(s.sizes).toEqual([[400, 300], [1, 1], [1, 1]])
  })

  test('a job that throws rejects alone; the queue goes on', async () => {
    const painter = new Painter(stand().make)
    const bad = painter.paint(() => {
      throw new Error('no')
    })
    const good = painter.paint(() => 'yes')
    await expect(bad).rejects.toThrow('no')
    expect(await good).toBe('yes')
  })

  test('dispose lets queued jobs finish, frees the renderer, then refuses', async () => {
    const s = stand()
    const painter = new Painter(s.make)
    const queued = painter.paint(() => 'done')
    const gone = painter.dispose()
    expect(await queued).toBe('done')
    await gone
    expect(s.disposed()).toBe(1)
    await expect(painter.paint(() => 1)).rejects.toThrow('disposed')
  })
})
