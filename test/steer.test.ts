import { describe, expect, test } from 'vitest'
import { Crowd, Steerer, type Give, type Room, type SteerScale } from '../src/nav'

/** A park's numbers, in metres and seconds. */
const SCALE: SteerScale = {
  step: 1 / 30,
  body: 0.5,
  space: 0.25,
  reach: 5,
  look: 2.5,
  side: 1.2,
  slide: 0.6,
  swerve: 1.5,
  settle: 0.5,
  hold: 0.6,
  yieldWithin: 1,
  delay: 2.5,
  catchUp: 0.15,
  standCatchUp: 0.5,
  brake: 2,
  turn: 0.6,
}

/** A walker's closed form: from a point, along a heading at a pace (0 stands), from time 0. */
interface Line {
  readonly x: number
  readonly z: number
  readonly heading: number
  readonly pace: number
  readonly steered?: boolean
}

class Walker extends Steerer {
  constructor(
    rank: number,
    readonly line: Line,
  ) {
    super(rank)
  }
}

const sample = (w: Steerer, t: number) => {
  const { line } = w as Walker
  w.x = line.x + Math.sin(line.heading) * line.pace * t
  w.z = line.z + Math.cos(line.heading) * line.pace * t
  w.heading = line.heading
  w.pace = line.pace
  w.steered = line.steered ?? line.pace > 0
}
const OPEN: Room = (_, want) => want
const SHUT: Room = () => 0

/** Where a walker is drawn at `now`: its closed form at `now - delay`, moved `side` to its right. */
function drawn(crowd: Crowd, w: Walker, now: number, give: Give = { side: 0, turn: 0, delay: 0, pace: 1 }): { x: number; z: number; give: Give } {
  crowd.giveAt(w, now, give)
  const probe = new Steerer(0)
  ;(probe as unknown as { line: Line }).line = w.line
  sample(probe, now - give.delay)
  return { x: probe.x + Math.cos(w.line.heading) * give.side, z: probe.z - Math.sin(w.line.heading) * give.side, give }
}

/** Runs walkers for `seconds` at `fps`, the crowd advanced every frame, and gives the closest any two came. */
function run(lines: readonly Line[], seconds: number, room: Room = OPEN, fps = 60) {
  const crowd = new Crowd(SCALE)
  const walkers = lines.map((l, i) => new Walker(i + 1, l))
  let closest = Infinity
  const gives: Give[][] = walkers.map(() => [])
  for (let f = 0; f <= seconds * fps; f++) {
    const now = f / fps
    crowd.advance(now, walkers, sample, room)
    const at = walkers.map((w) => drawn(crowd, w, now))
    at.forEach((a, i) => gives[i]!.push({ ...a.give }))
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) closest = Math.min(closest, Math.hypot(at[i]!.x - at[j]!.x, at[i]!.z - at[j]!.z))
  }
  return { crowd, walkers, closest, gives }
}

describe('Crowd', () => {
  test('a walker alone is drawn exactly where its closed form puts it', () => {
    const { gives } = run([{ x: 0, z: 0, heading: 0.3, pace: 1.6 }], 5)
    for (const g of gives[0]!) expect(g).toEqual({ side: 0, turn: 0, delay: 0, pace: 1 })
  })

  test('two meeting head on pass each other, both to their right', () => {
    const before = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0, z: 12, heading: Math.PI, pace: 1.5 }], 8, () => 0)
    expect(before.closest).toBeLessThan(0.05)
    const { closest, gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0, z: 12, heading: Math.PI, pace: 1.5 }], 8)
    expect(closest).toBeGreaterThanOrEqual(SCALE.body)
    expect(Math.max(...gives[0]!.map((g) => g.side))).toBeGreaterThan(0.2)
    expect(Math.max(...gives[1]!.map((g) => g.side))).toBeGreaterThan(0.2)
    // Back on their lines after the pass.
    expect(gives[0]!.at(-1)!.side).toBe(0)
    expect(gives[1]!.at(-1)!.side).toBe(0)
  })

  test('two crossing at right angles keep apart', () => {
    const { closest, gives } = run([{ x: 0, z: -6, heading: 0, pace: 1.5 }, { x: -6, z: 0, heading: Math.PI / 2, pace: 1.5 }], 8)
    console.log(closest, gives.map((g) => g.filter((_, i) => i % 15 === 0).map((v) => `${v.side.toFixed(2)}/${v.delay.toFixed(2)}`).join(' ')).join('\n'))
    expect(closest).toBeGreaterThanOrEqual(SCALE.body)
  })

  test('a faster walker overtakes a slower one on its line', () => {
    const { closest } = run([{ x: 0, z: 0, heading: 0, pace: 2.1 }, { x: 0.05, z: 3, heading: 0, pace: 1.45 }], 10)
    expect(closest).toBeGreaterThanOrEqual(SCALE.body)
  })

  test('two ways meeting at a slant: one gives way', () => {
    const a = 0.3
    const { closest } = run([{ x: -Math.sin(a) * 9, z: -Math.cos(a) * 9, heading: a, pace: 1.6 }, { x: Math.sin(a) * 9, z: -Math.cos(a) * 9, heading: -a, pace: 1.7 }], 10)
    expect(closest).toBeGreaterThanOrEqual(SCALE.body)
  })

  test('a walker goes round someone standing in the way, who does not move', () => {
    const { closest, gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0.1, z: 6, heading: 0, pace: 0 }], 8)
    expect(closest).toBeGreaterThanOrEqual(SCALE.body)
    for (const g of gives[1]!) expect(g.side).toBe(0)
  })

  test('with no room aside, a faster walker follows a slower one, for as long as its delay allows', () => {
    // 1.8 m/s behind 1.0 falls behind 0.44 s a second: 4 s is within the 2.5 s it will wait.
    const { closest, gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.8 }, { x: 0, z: 2, heading: 0, pace: 1.0 }], 4, SHUT)
    expect(closest).toBeGreaterThanOrEqual(SCALE.body)
    const delays = gives[0]!.map((g) => g.delay)
    expect(Math.max(...delays)).toBeGreaterThan(0.3)
    expect(Math.max(...delays)).toBeLessThanOrEqual(SCALE.delay)
  })

  test('with no room and someone standing in the way, a walker waits at most its longest delay, then goes on', () => {
    const { gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0, z: 4, heading: 0, pace: 0 }], 12, SHUT)
    const delays = gives[0]!.map((g) => g.delay)
    expect(Math.max(...delays)).toBeCloseTo(SCALE.delay, 6)
    expect(delays.at(-1)!).toBeLessThan(SCALE.delay)
  })

  test('two who would wait for each other: the lower rank waits, the higher goes on', () => {
    const { gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0, z: 10, heading: Math.PI, pace: 1.5 }], 4, SHUT)
    expect(Math.max(...gives[0]!.map((g) => g.delay))).toBeGreaterThan(0.3)
    expect(Math.max(...gives[1]!.map((g) => g.delay))).toBe(0)
  })

  test('the same clock times give the same crowd at any frame rate', () => {
    const lines: Line[] = [
      { x: 0, z: 0, heading: 0, pace: 1.5 },
      { x: 0.2, z: 12, heading: Math.PI, pace: 1.7 },
      { x: -5, z: 5, heading: Math.PI / 2, pace: 1.3 },
      { x: 1, z: 6, heading: 0, pace: 0 },
    ]
    const at = (fps: number) => {
      const crowd = new Crowd(SCALE)
      const walkers = lines.map((l, i) => new Walker(i + 1, l))
      const seen: string[] = []
      for (let f = 0; f <= 8 * fps; f++) {
        const now = f / fps
        crowd.advance(now, walkers, sample, OPEN)
        // Compared at whole tenths of a second, which both rates draw.
        if ((f * 10) % fps === 0) for (const w of walkers) seen.push(JSON.stringify(crowd.giveAt(w, now, { side: 0, turn: 0, delay: 0, pace: 1 })))
      }
      return seen
    }
    expect(at(60)).toEqual(at(150))
  })

  test('the give moves smoothly frame to frame: no jump past its sideways speed', () => {
    const { gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0.05, z: 12, heading: Math.PI, pace: 1.5 }, { x: -6, z: 6, heading: Math.PI / 2, pace: 1.5 }], 8, OPEN, 144)
    for (const g of gives) for (let k = 1; k < g.length; k++) expect(Math.abs(g[k]!.side - g[k - 1]!.side)).toBeLessThanOrEqual(SCALE.slide / 144 + 1e-9)
  })

  test('the walls hold: never further aside than the room allows', () => {
    const half: Room = (_, want) => Math.max(-0.2, Math.min(0.2, want))
    const { gives } = run([{ x: 0, z: 0, heading: 0, pace: 1.5 }, { x: 0, z: 12, heading: Math.PI, pace: 1.5 }], 8, half)
    for (const g of gives) for (const v of g) expect(Math.abs(v.side)).toBeLessThanOrEqual(0.2 + 1e-12)
  })

  test('a stall skips the steps missed, and each walker carries its give over it: nobody jumps', () => {
    const crowd = new Crowd(SCALE)
    const walkers = [new Walker(1, { x: 0, z: 0, heading: 0, pace: 1.5 }), new Walker(2, { x: 0, z: 12, heading: Math.PI, pace: 1.5 })]
    for (let f = 0; f <= 180; f++) crowd.advance(f / 60, walkers, sample, OPEN)
    const before = { ...crowd.giveAt(walkers[0]!, 3, { side: 0, turn: 0, delay: 0, pace: 1 }) }
    expect(Math.abs(before.side)).toBeGreaterThan(0.05)
    const tests = crowd.tests
    crowd.advance(100, walkers, sample, OPEN)
    // Only the steps due at 100 s run (`AHEAD` and the one before), not the 97 s missed.
    expect(crowd.tests).toBeLessThanOrEqual(4 * Math.max(1, tests))
    const after = crowd.giveAt(walkers[0]!, 100, { side: 0, turn: 0, delay: 0, pace: 1 })
    expect(Math.abs(after.side - before.side)).toBeLessThan(SCALE.slide * (4 / 30))
    expect(Math.abs(after.delay - before.delay)).toBeLessThan(4 / 30)
  })

  test('a walker away from the list for a while comes back with the give it had', () => {
    const crowd = new Crowd(SCALE)
    const a = new Walker(1, { x: 0, z: 0, heading: 0, pace: 1.5 })
    const b = new Walker(2, { x: 0, z: 12, heading: Math.PI, pace: 1.5 })
    for (let f = 0; f <= 180; f++) crowd.advance(f / 60, [a, b], sample, OPEN)
    const side = crowd.giveAt(a, 3, { side: 0, turn: 0, delay: 0, pace: 1 }).side
    for (let f = 181; f <= 300; f++) crowd.advance(f / 60, [b], sample, OPEN)
    crowd.advance(301 / 60, [a, b], sample, OPEN)
    expect(crowd.giveAt(a, 301 / 60, { side: 0, turn: 0, delay: 0, pace: 1 }).side).toBeCloseTo(side, 1)
  })
})
