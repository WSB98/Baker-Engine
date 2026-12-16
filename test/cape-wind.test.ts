import { describe, expect, test } from 'vitest'
import { CAPE_MOTION, CAPE_STILL, capeMotion, capePieces, capeSeeds, pushCape, type CapeSwing, type CapeWind } from '../src/art/cape'
import { actor, type Actor } from '../src/art/cast'
import { BUILD, capeFrameOf, type Ring } from '../src/art/figure'
import { frameOf, limbsOf, type Vec3 } from '../src/art/limbs'
import { gustOf } from '../src/art/gust'
import { GUST } from '../src/art/wind'
import { Capes } from '../src/world/capes'

/**
 * Capes in strong wind (Ensonya's cloth phase 2, section 0): no frame-to-frame jump at any wind, no
 * balloon, capes not in unison, the lattice drawn between its steps. The owner saw phase 1's capes
 * "glitching out" in gusts: 34.5 cm jumps in a frame standing side-on, a cape fanned to twice its width.
 */

const RINGS: readonly Ring[] = [
  { y: 0.42, rx: 0.29, rz: 0.2, z: -0.04 },
  { y: 1.15, rx: 0.265, rz: 0.165, z: -0.012 },
  { y: 1.39, rx: 0.25, rz: 0.135 },
  { y: 1.455, rx: 0.12, rz: 0.085 },
]
const SPEC = { rings: RINGS, arc: [0.27, 0.73] as const }
const [outside] = capePieces({ ...SPEC, sides: 10, bands: 6, colour: [0.4, 0.2, 0.1] as const })
const pos = outside!.geometry.attributes.position!
const nor = outside!.geometry.attributes.normal!
const uv = outside!.geometry.attributes.uv!
const COUNT = pos.count
const REST = Array.from({ length: COUNT }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)] as Vec3)
const NORMALS = Array.from({ length: COUNT }, (_, i) => [nor.getX(i), nor.getY(i), nor.getZ(i)] as Vec3)
const AT = Array.from({ length: COUNT }, (_, i) => [uv.getX(i), uv.getY(i)] as const)
const FRAME = frameOf(BUILD)
const CAPE = capeFrameOf(BUILD)

/** The lab's presets (`dev/capes.html` `?wind=`): strength and gustiness. A storm's peak push is 1.8. */
const PRESETS = { breeze: [0.3, 0.2], strong: [0.7, 0.5], storm: [1, 1] } as const
/** Toward the figure's back (blowing from its front), its side, and between. */
const FROM = { front: [0, -1], side: [1, 0], quarter: [Math.SQRT1_2, -Math.SQRT1_2] } as const

const shapeOf = (a: Actor, time: number, motion: CapeSwing): Vec3[] => {
  const limbs = limbsOf(a, FRAME, time)
  return REST.map((q, i) => pushCape(q, NORMALS[i]!, AT[i]!, limbs, CAPE, a.hip, motion))
}

/** The most any vertex's movement changes from one frame to the next, metres: what reads as a jump. */
function mostJump(wind: CapeWind, stride: number, fps: number, seconds = 2): number {
  const a = actor({ beat: 1.37, stride })
  let before: Vec3[] | null = null
  let last: Vec3[] | null = null
  let most = 0
  for (let k = 0; k < seconds * fps; k++) {
    const t = 3 + k / fps
    a.phase = stride ? t * 6 : 0
    const now = shapeOf(a, t, capeMotion(a, t, wind))
    if (before && last)
      for (let i = 0; i < COUNT; i++) {
        most = Math.max(most, Math.hypot(now[i]![0] - 2 * last[i]![0] + before[i]![0], now[i]![1] - 2 * last[i]![1] + before[i]![1], now[i]![2] - 2 * last[i]![2] + before[i]![2]))
      }
    before = last
    last = now
  }
  return most
}

/** The widest the hem stands, metres, across the ground. */
function hemWidth(shape: readonly Vec3[]): number {
  const hem = shape.filter((_, i) => AT[i]![1] > 0.999)
  let most = 0
  for (const p of hem) for (const q of hem) most = Math.max(most, Math.hypot(p[0] - q[0], p[2] - q[2]))
  return most
}

const correlation = (a: readonly number[], b: readonly number[]) => {
  const ma = a.reduce((s, v) => s + v, 0) / a.length
  const mb = b.reduce((s, v) => s + v, 0) / b.length
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i++) (ab += (a[i]! - ma) * (b[i]! - mb)), (aa += (a[i]! - ma) ** 2), (bb += (b[i]! - mb) ** 2)
  return ab / Math.sqrt(aa * bb)
}

describe('capes in wind', () => {
  test.each(Object.entries(PRESETS).flatMap(([name, w]) => Object.entries(FROM).map(([from, d]) => [name, from, [d[0], d[1], w[0], w[1]] as CapeWind] as const)))(
    'standing in a %s from the %s, no vertex jumps over 1 cm a frame at 60 fps',
    (_, __, wind) => {
      expect(mostJump(wind, 0, 60)).toBeLessThan(0.01)
    },
  )

  test('walking, the wind adds no jump of its own: within 4 cm a frame, the calm walk\'s own kicks 3.2', () => {
    const calm = mostJump([1, 0, 0, 0], 0.6, 60)
    expect(calm).toBeLessThan(0.035)
    for (const from of Object.values(FROM)) {
      for (const [strength, gusts] of Object.values(PRESETS)) expect(mostJump([from[0], from[1], strength, gusts], 0.6, 60)).toBeLessThan(0.04)
    }
  })

  // Phase 1's fanned to 2.37 times its width side-on; turned round the body, its leeward edge meets
  // the arm and stands a little out, 8 to 23% from the side.
  test('it keeps its width as one sheet from any side, up to a storm\'s peak (within 25%)', () => {
    const a = actor({ beat: 1.37 })
    const rest = hemWidth(shapeOf(a, 0, CAPE_STILL))
    const own = capeSeeds(a.beat)
    for (const from of Object.values(FROM)) {
      for (const push of [0.3, 1, 1.8]) {
        // The swing `capeMotion` gives at that push on the stiffest cape, eased and turned as it does.
        const wx = CAPE_MOTION.wind * CAPE_MOTION.stiff[1] * push * from[0]
        const wz = CAPE_MOTION.wind * CAPE_MOTION.stiff[1] * push * from[1]
        const whole = Math.hypot(wx, wz)
        const k = (CAPE_MOTION.most * Math.tanh(whole / CAPE_MOTION.most)) / whole
        const yaw = CAPE_MOTION.yaw * Math.tanh((wx * k) / CAPE_MOTION.yaw)
        const width = hemWidth(shapeOf(a, 0, { ...CAPE_STILL, wind: [wx * k - yaw, wz * k], yaw, weight: own.weight }))
        expect(Math.abs(width / rest - 1), `${from} at ${push}`).toBeLessThan(0.25)
      }
    }
  })

  test('the gusts travel downwind, smooth, and sweep a crowd from the windward side', () => {
    // Followed downwind at the broad wave's speed for half a second, a gust is near what it was;
    // watched from one spot, it has moved on: it is carried, not redrawn in place.
    let carried = 0
    let stayed = 0
    for (let k = 0; k < 400; k++) {
      const x = (k * 7.3) % 60
      const z = (k * 3.1) % 40
      const t = 3 + k * 0.37
      const now = gustOf(x, z, t, 1, 0)
      carried += Math.abs(gustOf(x + GUST.broadSpeed * 0.5, z, t + 0.5, 1, 0) - now)
      stayed += Math.abs(gustOf(x, z, t + 0.5, 1, 0) - now)
    }
    expect(carried).toBeLessThan(stayed * 0.5)
    // 0 to 1, and never more than 0.1 a frame at 60 fps.
    let most = 0
    let low = 1
    let high = 0
    for (let k = 0; k < 6000; k++) {
      const g = gustOf(3, 2, k / 60, 1, 0)
      low = Math.min(low, g)
      high = Math.max(high, g)
      most = Math.max(most, Math.abs(g - gustOf(3, 2, (k - 1) / 60, 1, 0)))
    }
    expect(low).toBeGreaterThanOrEqual(0)
    expect(high).toBeLessThanOrEqual(1)
    expect(high - low).toBeGreaterThan(0.8)
    expect(most).toBeLessThan(0.1)
  })

  test('a crowd in a storm shares its gusts but not its moves: spread at every moment, later downwind', () => {
    // Six across the wind's line, four along it, 1.5 m apart; beats as a game's are, all different.
    const crowd = Array.from({ length: 24 }, (_, i) => actor({ x: (i % 6) * 1.5, z: Math.floor(i / 6) * 1.5, beat: (i * 2.39996) % (Math.PI * 2) }))
    const wind: CapeWind = [1, 0, 1, 1]
    const swing = crowd.map(() => [] as number[])
    const hem = crowd.map(() => [] as number[])
    const middle = AT.findIndex((at) => at[1] > 0.999 && Math.abs(at[0] - 0.5) < 0.06)
    for (let k = 0; k < 600; k++) {
      const t = 5 + k / 30
      crowd.forEach((a, n) => {
        const m = capeMotion(a, t, wind)
        swing[n]!.push(Math.hypot(m.wind[0] + m.yaw, m.wind[1]))
        hem[n]!.push(pushCape(REST[middle]!, NORMALS[middle]!, AT[middle]!, limbsOf(a, FRAME, t), CAPE, a.hip, m)[0])
      })
    }
    let least = Infinity
    for (let k = 0; k < 600; k++) {
      const now = swing.map((s) => s[k]!)
      least = Math.min(least, Math.max(...now) - Math.min(...now))
    }
    expect(least).toBeGreaterThan(0.1)
    const together: number[] = []
    for (let n = 0; n < 24; n++) if (n % 6 < 5) together.push(correlation(hem[n]!, hem[n + 1]!))
    const mean = together.reduce((s, v) => s + v, 0) / together.length
    expect(mean).toBeGreaterThan(0.5)
    expect(mean).toBeLessThan(0.9)
    // 7.5 m downwind a gust arrives later: the push's best match is shifted by 0.5 to 2 s.
    let best = 0
    let bestR = -2
    for (let shift = -60; shift <= 60; shift++) {
      const r = correlation(swing[0]!.slice(60, 540), swing[5]!.slice(60 + shift, 540 + shift))
      if (r > bestR) (bestR = r), (best = shift / 30)
    }
    expect(best).toBeGreaterThan(0.5)
    expect(best).toBeLessThan(2)
  })

  test.each([60, 144])('a lattice in a storm is drawn between its steps at %i fps: no jump, the motion carried on', (fps) => {
    const a = actor({ beat: 1.37 })
    const wind: CapeWind = [0, -1, 1, 1]
    const capes = new Capes(1)
    capes.add(a, BUILD, SPEC, 0, wind)
    const data = capes.texture.image.data as Float32Array
    let before: Float32Array | null = null
    let last: Float32Array | null = null
    let most = 0
    let moving = 0
    for (let k = 0; k <= 6 * fps; k++) {
      const t = k / fps
      capes.advance(t, wind)
      const now = data.slice(0, 64)
      if (t > 2 && before && last) {
        for (let i = 0; i < 16; i++) {
          const jump = Math.hypot(now[i * 4]! - 2 * last[i * 4]! + before[i * 4]!, now[i * 4 + 1]! - 2 * last[i * 4 + 1]! + before[i * 4 + 1]!, now[i * 4 + 2]! - 2 * last[i * 4 + 2]! + before[i * 4 + 2]!)
          most = Math.max(most, jump)
        }
        if (Math.abs(now[15 * 4]! - last[15 * 4]!) > 1e-6) moving++
      }
      before = last
      last = now
    }
    // Drawn only on its 30 Hz steps, half of a 60 Hz screen's frames repeated the last and the next
    // jumped a whole step.
    expect(most).toBeLessThan(0.005)
    expect(moving / (4 * fps)).toBeGreaterThan(0.95)
  })
})
