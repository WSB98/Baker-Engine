import { describe, expect, test } from 'vitest'
import { CLOTH, Lattice, LATTICE_ACROSS, LATTICE_DOWN, LATTICE_POINTS, type ClothBody, type ClothForces } from '../src/physics/cloth'
import { CAPE_MOTION, capeLattice, capeLatticeAt, capeMotion, capeSeeds, pushCape, type CapeWind } from '../src/art/cape'
import { actor } from '../src/art/cast'
import { BUILD, capeFrameOf, type Ring } from '../src/art/figure'
import { frameOf, limbsOf, type Vec3 } from '../src/art/limbs'
import { CAPE_AIR, Capes } from '../src/world/capes'

const RINGS: readonly Ring[] = [
  { y: 0.42, rx: 0.29, rz: 0.2, z: -0.04 },
  { y: 1.15, rx: 0.265, rz: 0.165, z: -0.012 },
  { y: 1.39, rx: 0.25, rz: 0.135 },
  { y: 1.455, rx: 0.12, rz: 0.085 },
]
const SPEC = { rings: RINGS, arc: [0.27, 0.73] as const }
const REST = capeLattice(SPEC, BUILD)
const DT = 1 / 30
const BODY: ClothBody = { backX: 0.178, backZ: 0.126, backBottom: 0.86, backTop: 1.4, capsules: new Float32Array(0), count: 0 }
const calm = (over: Partial<ClothForces> = {}): ClothForces => ({ ax: 0, az: 0, spin: 0, airX: 0, airZ: 0, ...over })
const point = (l: Lattice, slot: number, k: number): Vec3 => {
  const o = (slot * LATTICE_POINTS + k) * 3
  return [l.pos[o]!, l.pos[o + 1]!, l.pos[o + 2]!]
}
const restPoint = (k: number): Vec3 => [REST[k * 3]!, REST[k * 3 + 1]!, REST[k * 3 + 2]!]
const hemMiddle = (j = LATTICE_DOWN - 1) => [j * LATTICE_ACROSS + 1, j * LATTICE_ACROSS + 2]
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Runs a cape walking 2 s, stopping hard, then still for `still` seconds: the hardest ordinary throw. */
function walkAndStop(l: Lattice, slot: number, still: number, each?: (t: number) => void): void {
  const walk = 1.44
  for (let t = 0; t < 2; t += DT) {
    l.step(slot, DT, calm({ az: t < 0.2 ? walk / 0.2 : 0, airZ: -walk * Math.min(1, t / 0.2) }), BODY)
    each?.(t)
  }
  for (let t = 0; t < still; t += DT) {
    l.step(slot, DT, calm({ az: t < 0.1 ? -walk / 0.1 : 0 }), BODY)
    each?.(2 + t)
  }
}

describe('cloth', () => {
  test('the rest lattice hangs from the cape\'s top ring to its hem, across its arc, behind the body', () => {
    for (let i = 0; i < LATTICE_ACROSS; i++) {
      expect(REST[i * 3 + 1]).toBeCloseTo(1.455 * BUILD.legs, 1)
      expect(REST[((LATTICE_DOWN - 1) * LATTICE_ACROSS + i) * 3 + 1]).toBeCloseTo(0.42 * BUILD.legs, 1)
    }
    for (let k = 0; k < LATTICE_POINTS; k++) expect(REST[k * 3 + 2]).toBeLessThan(0)
    // Left to right across the back, as the cape's u runs.
    expect(REST[0]).toBeGreaterThan(REST[(LATTICE_ACROSS - 1) * 3]!)
  })

  test('the same inputs make the same cape, to the bit', () => {
    const run = () => {
      const l = new Lattice(2)
      const slot = l.add(REST)!
      walkAndStop(l, slot, 1)
      return Array.from(l.pos)
    }
    expect(run()).toEqual(run())
  })

  test('the strands hold their length within 2%, in a run and stop and in a full gale', () => {
    const l = new Lattice(1)
    const slot = l.add(REST)!
    let most = 0
    let link = 0
    const check = () => {
      for (let i = 0; i < LATTICE_ACROSS; i++) {
        let now = 0
        let rest = 0
        for (let j = 0; j + 1 < LATTICE_DOWN; j++) {
          const k = j * LATTICE_ACROSS + i
          const a = distance(point(l, slot, k), point(l, slot, k + LATTICE_ACROSS))
          const b = distance(restPoint(k), restPoint(k + LATTICE_ACROSS))
          link = Math.max(link, Math.abs(a / b - 1))
          now += a
          rest += b
        }
        most = Math.max(most, Math.abs(now / rest - 1))
      }
    }
    walkAndStop(l, slot, 2, check)
    // A storm's peak push on the stiffest cape.
    const gale = CAPE_AIR * (1 + CAPE_MOTION.gust) * CAPE_MOTION.stiff[1]
    for (let t = 0; t < 3; t += DT) {
      l.step(slot, DT, calm({ airX: gale * Math.sin(t * 3), airZ: -gale }), BODY)
      check()
    }
    expect(most).toBeLessThan(0.02)
    // One link may give a little more as its strand evens out.
    expect(link).toBeLessThan(0.04)
  })

  test('a walker\'s cape trails it; stopped, it swings forward and is asleep within 3 s', () => {
    const l = new Lattice(1)
    const slot = l.add(REST)!
    let trailed = 0
    let thrown = 0
    let asleepAt = Infinity
    walkAndStop(l, slot, 4, (t) => {
      const [a, b] = hemMiddle()
      const z = (point(l, slot, a!)[2] + point(l, slot, b!)[2] - restPoint(a!)[2] - restPoint(b!)[2]) / 2
      if (t < 2) trailed = Math.min(trailed, z)
      else thrown = Math.max(thrown, z)
      if (t >= 2 && l.asleep(slot)) asleepAt = Math.min(asleepAt, t - 2)
    })
    // Behind by about the closed form's trail at this speed (0.27 rad on a 0.85 m cape: 0.23 m).
    expect(trailed).toBeLessThan(-0.15)
    expect(trailed).toBeGreaterThan(-0.35)
    expect(thrown).toBeGreaterThan(0.02)
    expect(asleepAt).toBeLessThan(3)
    // Asleep, it is back where it hangs.
    for (let k = 0; k < LATTICE_POINTS; k++) expect(distance(point(l, slot, k), restPoint(k))).toBeLessThan(0.01)
  })

  test('a sleeping cape stays put through steps that bring nothing new, and wakes to a gust', () => {
    const l = new Lattice(1)
    const slot = l.add(REST)!
    for (let t = 0; t < 2; t += DT) l.step(slot, DT, calm(), BODY)
    expect(l.asleep(slot)).toBe(true)
    const before = Array.from(l.pos)
    l.step(slot, DT, calm(), BODY)
    expect(Array.from(l.pos)).toEqual(before)
    l.step(slot, DT, calm({ airX: 2 }), BODY)
    expect(l.asleep(slot)).toBe(false)
  })

  test('it keeps off the back and a leg in its way', () => {
    const l = new Lattice(1)
    const slot = l.add(REST)!
    // A leg kicked back through where the hem hangs.
    const [a] = hemMiddle(LATTICE_DOWN - 2)
    const at = restPoint(a!)
    const leg: ClothBody = { ...BODY, capsules: new Float32Array([at[0], 0.9, at[2] + 0.1, at[0], 0.3, at[2] - 0.15, 0.06]), count: 1 }
    for (let t = 0; t < 1; t += DT) l.step(slot, DT, calm({ airZ: 1 }), leg)
    for (let k = LATTICE_ACROSS; k < LATTICE_POINTS; k++) {
      const p = point(l, slot, k)
      const inBack = p[1] > BODY.backBottom && p[1] < BODY.backTop && (p[0] / BODY.backX) ** 2 + (p[2] / BODY.backZ) ** 2 < 1
      expect(inBack).toBe(false)
    }
  })

  test('slots are reused, and a full lattice says so', () => {
    const l = new Lattice(2)
    const a = l.add(REST)
    const b = l.add(REST)
    expect(l.add(REST)).toBeNull()
    l.remove(a!)
    expect(l.add(REST)).toBe(a)
    expect(b).not.toBe(a)
  })
})

describe('simulated capes', () => {
  const wind: CapeWind = [1, 0, 1, 0]

  // The gait's sway is added after the lattice's move, the closed form's all at once, and a lattice
  // column turns the shortest way about where it hung, where the closed form's side wind turns the
  // cape round the body, hang line and all: 1.6 cm apart at the hem's corner walking, 7.3 in a gale
  // across a run.
  test.each([
    ['walking in still air', 0.3, [0, 0, 0, 0] as CapeWind, 0.02],
    ['running across a full wind', 0.6, wind, 0.08],
  ])('a cape taken on %s starts where the closed form has it: no jump', (_, stride, wind, most) => {
    const a = actor({ x: 3, z: 1, heading: 0.7, stride, phase: 1.1, cloth: [-1, 0, stride * 2.4, 0] })
    const time = 0.4
    const capes = new Capes(4)
    expect(capes.add(a, BUILD, SPEC, time, wind)).toBe(true)
    expect(a.cloth[0]).toBe(0)
    const moved = capes.texture.image.data as Float32Array
    const limbs = limbsOf(a, frameOf(BUILD), time)
    const frame = capeFrameOf(BUILD)
    const motion = capeMotion(a, time, wind)
    const gait = capeMotion(a, time, wind, 1, true)
    const shifts = new Float32Array(LATTICE_POINTS * 3)
    for (let k = 0; k < LATTICE_POINTS; k++) for (let c = 0; c < 3; c++) shifts[k * 3 + c] = moved[k * 4 + c]!
    for (let k = 0; k < LATTICE_POINTS; k++) {
      const q = restPoint(k)
      const out = Math.hypot(q[0], q[2])
      const n: Vec3 = [q[0] / out, 0, q[2] / out]
      const v = Math.floor(k / LATTICE_ACROSS) / (LATTICE_DOWN - 1)
      const u = (k % LATTICE_ACROSS) / (LATTICE_ACROSS - 1)
      const closed = pushCape(q, n, [u, v], limbs, frame, a.hip, motion)
      const simulated = pushCape(q, n, [u, v], limbs, frame, a.hip, gait, capeLatticeAt(shifts, u, v))
      expect(distance(closed, simulated), `point ${k}`).toBeLessThan(most)
    }
  })

  test('in a full steady wind its hem hangs about as far downwind as the closed form\'s', () => {
    const a = actor({ heading: 0 })
    const capes = new Capes(1)
    capes.add(a, BUILD, SPEC, 0, [0, 0, 0, 0])
    for (let k = 0; k <= 120; k++) capes.advance(k * DT, wind)
    const moved = capes.texture.image.data as Float32Array
    const [m] = hemMiddle()
    const top = restPoint(m! - (LATTICE_DOWN - 1) * LATTICE_ACROSS)
    const hem = restPoint(m!)
    const now: Vec3 = [hem[0] + moved[m! * 4]!, hem[1] + moved[m! * 4 + 1]!, hem[2] + moved[m! * 4 + 2]!]
    // Downwind is the figure's +x at heading 0: the angle its hem has swung that way about its top.
    const angle = Math.atan2(now[0] - top[0], top[1] - now[1]) - Math.atan2(hem[0] - top[0], top[1] - hem[1])
    // Both as stiff as the wearer's own cape (`capeSeeds`).
    const closed = CAPE_MOTION.wind * capeSeeds(a.beat).stiff
    expect(angle).toBeGreaterThan(closed - 0.15)
    expect(angle).toBeLessThan(closed + 0.15)
  })

  test('let go, it goes back to the closed form; and it is restless only while moving', () => {
    const a = actor()
    const capes = new Capes(1)
    capes.add(a, BUILD, SPEC, 0, [0, 0, 0, 0])
    expect(capes.restless).toBe(true)
    for (let k = 0; k <= 60; k++) capes.advance(k * DT, [0, 0, 0, 0])
    expect(capes.restless).toBe(false)
    a.x += 0.05
    capes.advance(61 * DT, [0, 0, 0, 0])
    expect(capes.restless).toBe(true)
    capes.remove(a)
    expect(a.cloth[0]).toBe(-1)
    expect(capes.count).toBe(0)
  })

  test('a cape let go keeps its row still for a figure fading out; no other cape takes it until then', () => {
    const a = actor({ stride: 0.6 })
    const b = actor({ x: 3 })
    const capes = new Capes(2)
    capes.add(a, BUILD, SPEC, 0, [1, 0, 1, 1])
    for (let k = 0; k <= 30; k++) capes.advance(k * DT, [1, 0, 1, 1])
    const slot = a.cloth[0]
    const row = () => Array.from((capes.texture.image.data as Float32Array).subarray(slot * LATTICE_POINTS * 4, (slot + 1) * LATTICE_POINTS * 4))
    const frozen = row()
    capes.remove(a, 0.4)
    expect(a.cloth[0]).toBe(-1)
    capes.add(b, BUILD, SPEC, 30 * DT, [1, 0, 1, 1])
    expect(b.cloth[0]).not.toBe(slot)
    for (let k = 31; k <= 40; k++) capes.advance(k * DT, [1, 0, 1, 1])
    expect(row()).toEqual(frozen)
    capes.remove(b, 0)
    for (let k = 41; k <= 45; k++) capes.advance(k * DT, [1, 0, 1, 1])
    // Both rows free again.
    const c = actor()
    const d = actor()
    expect(capes.add(c, BUILD, SPEC, 45 * DT, [0, 0, 0, 0]) && capes.add(d, BUILD, SPEC, 45 * DT, [0, 0, 0, 0])).toBe(true)
  })

  test('a figure placed across the map does not throw its cape', () => {
    const run = (x: number) => {
      const a = actor()
      const capes = new Capes(1)
      capes.add(a, BUILD, SPEC, 0, [0, 0, 0, 0])
      capes.advance(0, [0, 0, 0, 0])
      a.x = x
      for (let k = 1; k <= 3; k++) capes.advance(k * DT, [0, 0, 0, 0])
      return Array.from(capes.texture.image.data as Float32Array)
    }
    expect(run(400)).toEqual(run(0))
  })

  test('a figure drawn at any scale has the same cape: its walk is read in its own metres, the wind is metres already', () => {
    const run = (scale: number) => {
      const a = actor({ scale, heading: 0.6 })
      const capes = new Capes(1)
      capes.add(a, BUILD, SPEC, 0, [0, 0, 0, 0])
      for (let k = 0; k <= 60; k++) {
        a.z = 1.2 * scale * Math.min(k / 30, 1)
        // No gusts: they are the grass's, at the figure's place, which the scale moves.
        capes.advance(k / 30, [0.8, 0.6, 0.5, 0])
      }
      return Array.from(capes.texture.image.data as Float32Array)
    }
    const map = run(0.055)
    const reference = run(1)
    for (let k = 0; k < map.length; k++) expect(Math.abs(map[k]! - reference[k]!), `${k}`).toBeLessThan(1e-4)
  })

  test('at 7 frames a second, every frame a long gap, it still steps: it trails, settles and sleeps', () => {
    const a = actor({ stride: 0.6 })
    const capes = new Capes(1)
    capes.add(a, BUILD, SPEC, 0, [0, 0, 0, 0])
    const moved = () => {
      const d = capes.texture.image.data as Float32Array
      let most = 0
      for (let k = 0; k < LATTICE_POINTS * 4; k++) most = Math.max(most, Math.abs(d[k]!))
      return most
    }
    // Walking 1.44 m/s for 2 s, then stopped for 6.
    let trailed = 0
    for (let k = 0; k <= 8 * 7; k++) {
      const t = k / 7
      a.z = 1.44 * Math.min(t, 2)
      capes.advance(t, [0, 0, 0, 0])
      if (t <= 2) trailed = Math.max(trailed, moved())
    }
    expect(trailed).toBeGreaterThan(0.1)
    expect(capes.restless).toBe(false)
    expect(moved()).toBeLessThan(0.01)
  })

  test('a faster screen steps it no faster: frames at 144 a second and at 30 make the same cape', () => {
    // Walking ahead at 1.44 m/s for a second, then stopped, sampled at the frame rate. Compared through
    // the swing after the stop, at the instants both rates draw a frame (every sixth of a second):
    // between them a 144 Hz frame may come a step before a 30 Hz one, a phase, not a difference.
    const run = (rate: number, until: number) => {
      const a = actor({ stride: 0.6 })
      const capes = new Capes(1)
      capes.add(a, BUILD, SPEC, 0, [0, 0, 0, 0])
      for (let k = 0; k <= Math.round(until * rate); k++) {
        const t = k / rate
        a.z = 1.44 * Math.min(t, 1)
        capes.advance(t, [0, 0, 0, 0])
      }
      return Array.from(capes.texture.image.data as Float32Array)
    }
    let swung = 0
    for (let sixth = 6; sixth <= 12; sixth++) {
      const fast = run(144, sixth / 6)
      const slow = run(30, sixth / 6)
      for (let k = 0; k < fast.length; k++) {
        swung = Math.max(swung, Math.abs(slow[k]!))
        expect(Math.abs(fast[k]! - slow[k]!), `${sixth}/6 s, ${k}`).toBeLessThan(0.001)
      }
    }
    // Mid-swing, so the match is not two settled capes.
    expect(swung).toBeGreaterThan(0.1)
  })

  test('the numbers: a stop rings at about the closed form\'s rate', () => {
    expect(Math.sqrt(CLOTH.pull)).toBeCloseTo(CAPE_MOTION.rate, 0)
  })
})
