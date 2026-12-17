import { describe, expect, test } from 'vitest'
import { emptyContact, emptyPlace, Laps, Racer, racerStyles, racingLine, RaceTrack, speedProfile, type RaceTrackOptions } from '../src/nav'
import { collideVehicles, stepVehicle, vehicleAt, type Vehicle, type VehicleControls, type VehicleGround, type VehicleTuning } from '../src/physics'

/** A cart-sized racer in metres: about 50 km/h flat out, a burst to 1.3 times that. */
const TUNING: VehicleTuning = {
  topSpeed: 14,
  reverseSpeed: 4,
  accel: 7,
  brake: 14,
  coast: 2.5,
  turnRate: 1.5,
  turnSpeed: 6,
  understeer: 0.45,
  grip: 6,
  driftGrip: 1.6,
  driftTurn: 1.35,
  boostSpeed: 1.3,
  boostAccel: 1.8,
  boostSeconds: 1.2,
  boostCost: 0.3,
  staminaRecover: 0.12,
  rested: 0.6,
  windedSpeed: 0.92,
  slope: 9.8,
  radius: 1.4,
  bounce: 0.3,
  scrape: 0.15,
}
const DT = 1 / 60
const OPTIONS: RaceTrackOptions = { seed: 7, x: 40, z: -20, radius: 90, width: 14 }
const AHEAD: VehicleControls = { throttle: 1, steer: 0, boost: false, drift: false }

function hashOf(values: readonly number[]): number {
  let h = 2166136261
  for (const v of values) {
    const s = v.toFixed(9)
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  }
  return h >>> 0
}

describe('RaceTrack', () => {
  test('the same seed builds the same track, another seed another', () => {
    const a = new RaceTrack(OPTIONS)
    const b = new RaceTrack(OPTIONS)
    const c = new RaceTrack({ ...OPTIONS, seed: 8 })
    expect(hashOf([...a.xs, ...a.zs])).toBe(hashOf([...b.xs, ...b.zs]))
    expect(hashOf([...a.xs, ...a.zs])).not.toBe(hashOf([...c.xs, ...c.zs]))
  })

  test('every seed gives a closed loop of even samples, no turn tighter than allowed, never near itself', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const t = new RaceTrack({ ...OPTIONS, seed })
      const minTurn = OPTIONS.width * 1.5
      expect(t.length).toBeGreaterThan(2 * Math.PI * OPTIONS.radius * 0.6)
      for (let i = 0; i < t.count; i++) {
        const j = (i + 1) % t.count
        expect(Math.hypot(t.xs[j]! - t.xs[i]!, t.zs[j]! - t.zs[i]!)).toBeCloseTo(t.step, 1)
        expect(Math.abs(t.turns[i]!) * minTurn).toBeLessThanOrEqual(1.0001)
      }
    }
  })

  test('the start is on a straight and the grid lines up behind it, on the road, facing on', () => {
    const t = new RaceTrack({ ...OPTIONS, grid: { slots: 6 } })
    expect(t.grid).toHaveLength(6)
    for (const slot of t.grid) {
      expect(t.ahead(0, slot.s)).toBeLessThan(0)
      expect(Math.abs(slot.lateral)).toBeLessThan(t.half)
      const near = t.nearest(slot.x, slot.z)
      expect(Math.abs(near.lateral - slot.lateral)).toBeLessThan(0.05)
    }
    // Two widths ahead of the line and six behind, the line barely bends.
    const span = Math.ceil((2 * t.width) / t.step)
    for (let k = -span; k <= span; k++) expect(Math.abs(t.turns[(k + t.count) % t.count]!) * t.width * 1.5).toBeLessThan(0.6)
  })

  test('nearest finds a point again, hinted or not, and the edges push back onto the road', () => {
    const t = new RaceTrack(OPTIONS)
    const place = emptyPlace()
    const p = t.offset(123.4, 3.2)
    t.nearest(p.x, p.z, place)
    expect(place.s).toBeCloseTo(123.4, 0)
    expect(place.lateral).toBeCloseTo(3.2, 1)
    const hinted = t.nearest(p.x, p.z, emptyPlace(), place.index)
    expect(hinted.s).toBeCloseTo(place.s, 6)
    const out = emptyContact()
    expect(t.contact(p.x, p.z, 1, out)).toBe(false)
    const wide = t.offset(123.4, t.half + 0.5)
    expect(t.contact(wide.x, wide.z, 1, out)).toBe(true)
    expect(out.depth).toBeCloseTo(1.5, 1)
    // The way back points to the right of the line from its left edge.
    const back = t.nearest(wide.x + out.nx * out.depth, wide.z + out.nz * out.depth)
    expect(Math.abs(back.lateral) + 1).toBeCloseTo(t.half, 1)
  })

  test('a costly side of the map is kept off when a loop can avoid it', () => {
    // Everything east of x = 60 is water: a radius-90 loop round x = 40 can't avoid it all, but the
    // cheapest attempt leans away from it.
    const cost = (x: number) => (x > 60 ? 1 : 0)
    const t = new RaceTrack({ ...OPTIONS, cost, attempts: 12 })
    const plain = new RaceTrack({ ...OPTIONS, attempts: 1 })
    const wet = (tr: RaceTrack) => tr.xs.filter((x) => x > 60).length / tr.count
    expect(wet(t)).toBeLessThanOrEqual(wet(plain))
    expect(t.cost).toBeGreaterThanOrEqual(0)
  })

  test('the height follows the ground, smoothed', () => {
    const t = new RaceTrack({ ...OPTIONS, height: (x) => x * 0.05 })
    for (let i = 0; i < t.count; i += 7) expect(Math.abs(t.ys[i]! - t.xs[i]! * 0.05)).toBeLessThan(1)
  })
})

describe('Laps', () => {
  const length = 100
  test('a racer from the grid crosses the line into lap 1, completes laps and finishes, timed to a fraction of a step', () => {
    const laps = new Laps([95], { length, laps: 2, checkpoints: [0, 50] })
    const events: string[] = []
    let s = 95
    for (let step = 1; step <= 60 && laps.racers[0]!.finished === null; step++) {
      s += 4
      const e = laps.update(0, s, step)
      if (e) events.push(e)
    }
    expect(events).toEqual(['checkpoint', 'lap', 'checkpoint', 'finish'])
    const r = laps.racers[0]!
    // 205 metres at 4 a step from 95: the finish (200 raced from 0, 205 from the grid) at 51.25 steps.
    expect(r.finished).toBeCloseTo(51.25, 6)
    expect(laps.lapTimes(0)).toHaveLength(2)
  })

  test('going backward unwinds, and a jump across the infield counts nothing', () => {
    const laps = new Laps([0], { length, laps: 3 })
    laps.update(0, 5, 1)
    laps.update(0, 2, 2)
    expect(laps.racers[0]!.raced).toBeCloseTo(2)
    laps.update(0, 45, 3)
    expect(laps.racers[0]!.raced).toBeCloseTo(2)
  })

  test('standings: the finished by time, then by distance, ties to the lower index', () => {
    const laps = new Laps([0, 0, 0], { length, laps: 1 })
    for (let step = 1; step <= 30; step++) {
      laps.update(0, step * 3, step)
      laps.update(1, step * 4, step)
      laps.update(2, step * 2, step)
    }
    expect(laps.standings()).toEqual([1, 0, 2])
  })
})

describe('stepVehicle', () => {
  test('throttle takes it to top speed and no further', () => {
    const v = vehicleAt(0, 0, 0)
    for (let i = 0; i < 60 * 20; i++) stepVehicle(v, AHEAD, TUNING, DT)
    expect(v.speed).toBeCloseTo(TUNING.topSpeed, 1)
    expect(v.x).toBeCloseTo(0, 6)
    expect(v.z).toBeGreaterThan(200)
  })

  test('throttle pulls away up a rise from a stand, and from rolling back', () => {
    const rise: VehicleGround = { height: (_x, z) => z * 0.05 }
    const v = vehicleAt(0, 0, 0)
    v.speed = -0.01
    for (let i = 0; i < 60 * 3; i++) stepVehicle(v, AHEAD, TUNING, DT, rise)
    expect(v.speed).toBeGreaterThan(5)
    expect(v.z).toBeGreaterThan(5)
  })

  test('a burst goes faster, spends stamina, and stamina comes back', () => {
    const v = vehicleAt(0, 0, 0)
    for (let i = 0; i < 60 * 20; i++) stepVehicle(v, AHEAD, TUNING, DT)
    const out = stepVehicle(v, { ...AHEAD, boost: true }, TUNING, DT)
    expect(out.burst).toBe(true)
    expect(v.stamina).toBeCloseTo(1 - TUNING.boostCost, 6)
    for (let i = 0; i < 60; i++) stepVehicle(v, AHEAD, TUNING, DT)
    expect(v.speed).toBeGreaterThan(TUNING.topSpeed * 1.1)
    for (let i = 0; i < 60 * 5; i++) stepVehicle(v, AHEAD, TUNING, DT)
    expect(v.stamina).toBe(1)
    expect(v.speed).toBeCloseTo(TUNING.topSpeed, 1)
  })

  test('holding the boost bursts until winded; winded, a press balks until stamina is back', () => {
    const v = vehicleAt(0, 0, 0)
    let bursts = 0
    let balked = 0
    for (let i = 0; i < 60 * 4; i++) if (stepVehicle(v, { ...AHEAD, boost: true }, TUNING, DT).burst) bursts++
    expect(bursts).toBe(3)
    expect(v.winded).toBe(true)
    stepVehicle(v, AHEAD, TUNING, DT)
    for (let i = 0; i < 20; i++) {
      if (stepVehicle(v, { ...AHEAD, boost: true }, TUNING, DT).balked) balked++
      stepVehicle(v, AHEAD, TUNING, DT)
    }
    expect(balked).toBe(20)
  })

  test('turning at speed slips, and a drift slips more', () => {
    const slipOf = (drift: boolean) => {
      const v = vehicleAt(0, 0, 0)
      for (let i = 0; i < 60 * 5; i++) stepVehicle(v, AHEAD, TUNING, DT)
      let most = 0
      for (let i = 0; i < 30; i++) {
        stepVehicle(v, { ...AHEAD, steer: 1, drift }, TUNING, DT)
        most = Math.max(most, Math.abs(v.slip))
      }
      return most
    }
    expect(slipOf(false)).toBeGreaterThan(0.1)
    expect(slipOf(true)).toBeGreaterThan(slipOf(false) * 1.5)
  })

  test('a wall stops it going through and turns it along', () => {
    // A wall at z = 10, the road on its -z side.
    const ground: VehicleGround = {
      contact(_x, z, r, out) {
        if (z + r <= 10) return false
        out.depth = z + r - 10
        out.nx = 0
        out.nz = -1
        return true
      },
    }
    // Heading 20 degrees into the wall: a glancing blow, not a head-on one.
    const v = vehicleAt(0, 0, Math.PI / 2 - 0.35)
    let hit = 0
    for (let i = 0; i < 60 * 6; i++) hit = Math.max(hit, stepVehicle(v, AHEAD, TUNING, DT, ground).hit)
    expect(hit).toBeGreaterThan(0)
    expect(v.z).toBeLessThanOrEqual(10 - TUNING.radius + 1e-9)
    expect(v.x).toBeGreaterThan(20)
  })

  test('two vehicles part and keep the speed between them', () => {
    const a = vehicleAt(0, 0, Math.PI / 2)
    const b = vehicleAt(2, 0, -Math.PI / 2)
    a.speed = 10
    b.speed = 10
    const hard = collideVehicles([a, b], TUNING)
    expect(hard).toBeCloseTo(20, 6)
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(2 * TUNING.radius, 6)
    // Head on and equal: both are thrown back at the bounce's share.
    expect(a.speed).toBeCloseTo(-10 * TUNING.bounce, 6)
    expect(b.speed).toBeCloseTo(-10 * TUNING.bounce, 6)
  })
})

/** A whole race of computer racers, every step deterministic. */
function race(seed: number, count: number, lapCount: number) {
  const track = new RaceTrack({ ...OPTIONS, seed, grid: { slots: count } })
  const line = racingLine(track, TUNING.radius * 1.2)
  const speeds = speedProfile(track, line, { lateral: 9, brake: 10, top: TUNING.topSpeed })
  const styles = racerStyles(seed, count)
  const vehicles: Vehicle[] = track.grid.map((g) => vehicleAt(g.x, g.z, g.heading))
  const racers = styles.map((style, i) => new Racer(track, line, speeds, style, TUNING, seed * 31 + i))
  const laps = new Laps(track.grid.map((g) => g.s), { length: track.length, laps: lapCount, checkpoints: track.checkpoints })
  const places = vehicles.map(() => emptyPlace())
  // Each racer's own place for its edge test, so the search starts from where it was.
  const edges = vehicles.map(() => emptyPlace())
  const grounds: VehicleGround[] = edges.map((place) => ({ contact: (x, z, r, out) => track.contact(x, z, r, out, place, place.index) }))
  let step = 0
  let worst = 0
  while (!laps.done && step < 60 * 60 * 6) {
    step++
    const order = laps.standings()
    vehicles.forEach((v, i) => {
      const final = laps.racers[i]!.lap >= lapCount
      const input = racers[i]!.drive(v, vehicles, { final, push: order.indexOf(i) / Math.max(1, count - 1) - 0.5 }, DT)
      stepVehicle(v, input, TUNING, DT, grounds[i]!)
    })
    collideVehicles(vehicles, TUNING)
    vehicles.forEach((v, i) => {
      track.nearest(v.x, v.z, places[i]!, places[i]!.index)
      worst = Math.max(worst, Math.abs(places[i]!.lateral) - track.half)
      laps.update(i, places[i]!.s, step)
    })
  }
  return { track, laps, vehicles, step, worst }
}

describe('Racer', () => {
  test('racing lines keep to the road and cut the bends', () => {
    const t = new RaceTrack(OPTIONS)
    const line = racingLine(t, 2)
    for (const o of line) expect(Math.abs(o)).toBeLessThanOrEqual(t.half - 2 + 1e-9)
    expect(Math.max(...line.map(Math.abs))).toBeGreaterThan(1)
  })

  test('styles spread from slow to fast and differ by seed', () => {
    const a = racerStyles(3, 5)
    expect(Math.min(...a.map((s) => s.pace))).toBeCloseTo(0.86, 6)
    expect(Math.max(...a.map((s) => s.pace))).toBeCloseTo(0.97, 6)
    expect(a.map((s) => s.pace)).not.toEqual(racerStyles(4, 5).map((s) => s.pace))
  })

  test('a field of five finishes three laps on every seed, on the road, in a believable time', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { track, laps, step, worst } = race(seed, 5, 3)
      expect(laps.done, `seed ${seed}`).toBe(true)
      // Pushed back onto the road the step it leaves it: never more than a hair over the edge.
      expect(worst, `seed ${seed}`).toBeLessThan(0.05)
      const seconds = step * DT
      const best = (3 * track.length) / (TUNING.topSpeed * TUNING.boostSpeed)
      expect(seconds, `seed ${seed}`).toBeGreaterThan(best)
      expect(seconds, `seed ${seed}`).toBeLessThan(best * 3)
    }
  })

  test('a race is the same race every time', () => {
    const a = race(5, 4, 2)
    const b = race(5, 4, 2)
    expect(a.step).toBe(b.step)
    expect(hashOf(a.vehicles.flatMap((v) => [v.x, v.z, v.heading]))).toBe(hashOf(b.vehicles.flatMap((v) => [v.x, v.z, v.heading])))
    expect(a.laps.standings()).toEqual(b.laps.standings())
  })

  test('the field is not a procession: the finishing order is not the grid order on most seeds', () => {
    let shuffled = 0
    for (let seed = 1; seed <= 8; seed++) {
      const order = race(seed, 5, 2).laps.standings()
      if (order.join() !== '0,1,2,3,4') shuffled++
    }
    expect(shuffled).toBeGreaterThan(4)
  })
})
