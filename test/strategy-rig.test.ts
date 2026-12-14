import { describe, expect, test } from 'vitest'
import { STRATEGY_PITCH, StrategyRig, type PaceStop } from '../src/render'

const size = [1280, 720] as const
const deg = (d: number) => (d * Math.PI) / 180

describe('strategy rig', () => {
  test('pitch rises as the camera pulls back, continuous through each stop', () => {
    const rig = new StrategyRig({ distance: [1, 230], pitch: [[1, deg(10)], [2.6, deg(24)], [230, deg(60)]] })
    let last = -Infinity
    for (let d = 1; d <= 230; d *= 1.05) {
      expect(rig.pitchAt(d)).toBeGreaterThan(last)
      last = rig.pitchAt(d)
    }
    expect(rig.pitchAt(2.6)).toBeCloseTo(deg(24), 9)
    expect(Math.abs(rig.pitchAt(2.6 * 1.001) - rig.pitchAt(2.6 * 0.999))).toBeLessThan(1e-3)
    expect(new StrategyRig().pitchAt(1000)).toBe(STRATEGY_PITCH[STRATEGY_PITCH.length - 1]![1])
  })

  test('the pace is interpolated on a log scale, held below the first stop, and drags grow past the last', () => {
    const pace: PaceStop[] = [
      [1, { drag: 1, keys: 0.25, wheel: 0.25, stiffness: 4 }],
      [4, { drag: 4, keys: 1, wheel: 1, stiffness: 16 }],
    ]
    const rig = new StrategyRig({ distance: [0.5, 100], pace })
    expect(rig.paceAt(0.5)).toEqual(pace[0]![1])
    const mid = rig.paceAt(2)
    for (const k of ['drag', 'keys', 'wheel', 'stiffness'] as const) expect(mid[k]).toBeCloseTo(pace[0]![1][k] * 2, 9)
    expect(rig.paceAt(40)).toEqual({ drag: 40, keys: 1, wheel: 1, stiffness: 16 })
  })

  test('a zoom at a point moves the target toward it, pulled at most twice the distance', () => {
    const rig = new StrategyRig()
    rig.look({ x: 0, z: 0 }, 100, true)
    rig.zoomAt(2, { x: 20, z: -10 })
    expect(rig.goal).toMatchObject({ distance: 50, x: 10, z: -5 })
    const near = new StrategyRig({ distance: [0.7, 230] })
    near.look({ x: 0, z: 0 }, 1, true)
    near.zoomAt(2, { x: 40, z: 0 })
    // A share of 0.3 of the zoom, of a pull capped at 2 units, not 0.3 of 40.
    expect(near.goal.x).toBeCloseTo(0.6, 6)
  })

  test('the target stays inside the bounds and the distance inside its limits', () => {
    const rig = new StrategyRig({ bounds: { halfWidth: 10, halfDepth: 5 }, distance: [8, 200] })
    rig.shift(1000, -1000)
    expect(rig.goal).toMatchObject({ x: 10, z: -5 })
    rig.zoomBy(1000)
    expect(rig.goal.distance).toBe(8)
    rig.zoomBy(0.0001)
    expect(rig.goal.distance).toBe(200)
  })

  test('it eases toward its goal at its pace and says when it has settled', () => {
    const settle = (stiffness: number) => {
      const rig = new StrategyRig({ pace: [[8, { drag: 7.2, keys: 0.9, wheel: 1, stiffness }]] })
      rig.look({ x: 30, z: 0 }, 40)
      let frames = 0
      while (rig.update(1 / 60, ...size) && frames < 2000) frames++
      expect(rig.target.x).toBe(30)
      return frames
    }
    // A quarter of the stiffness takes about four times as long.
    expect(settle(2.5) / settle(10)).toBeGreaterThan(3)
  })

  test('the camera looks at its target from the side its yaw names, and keeps over the land', () => {
    const rig = new StrategyRig({ distance: [3.5, 200] })
    rig.goal.yaw = 0
    rig.look({ x: 0, z: 0 }, 50, true)
    rig.update(Infinity, ...size)
    expect(rig.camera.position.z).toBeGreaterThan(0)
    expect(Math.abs(rig.camera.position.x)).toBeLessThan(1e-9)
    // A plateau at 2 where the target is and a ridge at 4 where the camera would stand.
    rig.ground = (_x, z) => (z > 2 ? 4 : 2)
    rig.look({ x: 0, z: 0 }, 3.5, true)
    rig.update(Infinity, ...size)
    expect(rig.camera.position.y).toBeGreaterThan(4)
  })

  test('a slide moves by shares of the view a whole width its drag, and a coast slows to a stop', () => {
    const rig = new StrategyRig({ distance: [1, 230], pace: [[1, { drag: 1.1, keys: 0.3, wheel: 0.4, stiffness: 4 }], [8, { drag: 7.2, keys: 0.9, wheel: 1, stiffness: 10 }]] })
    rig.goal.yaw = 0
    rig.look({ x: 0, z: 0 }, 1, true)
    const moved = rig.slide(1, 0)
    expect(Math.hypot(moved.x, moved.z)).toBeCloseTo(1.1, 9)
    rig.coast(1, 0)
    const from = rig.goal.x
    let frames = 0
    while (rig.update(1 / 60, ...size) && frames < 600) frames++
    // About the glide's time constant (0.35 s) times the speed, and settled.
    expect(rig.goal.x - from).toBeGreaterThan(0.3)
    expect(rig.goal.x - from).toBeLessThan(0.4)
    expect(frames).toBeLessThan(600)
  })
})

describe('following someone', () => {
  const walk = (hz: number, seconds: number) => {
    const rig = new StrategyRig({ distance: [0.7, 230] })
    rig.look({ x: 0, z: 0 }, 1, true)
    rig.update(Infinity, ...size)
    for (let t = 0; t <= seconds; t += 1 / hz) {
      rig.follow({ x: 0.08 * t, z: 0 })
      rig.update(1 / hz, ...size)
    }
    return rig
  }

  test('keeps a steady walker in the middle at any frame rate', () => {
    for (const hz of [30, 60, 144]) expect(walk(hz, 4).lag!).toBeLessThan(0.01)
  })

  test('a walker who stops is barely overshot, and letting go leaves the camera where it is', () => {
    const rig = new StrategyRig({ distance: [0.7, 230] })
    rig.look({ x: 0, z: 0 }, 1, true)
    rig.update(Infinity, ...size)
    let most = 0
    for (let k = 0; k < 600; k++) {
      rig.follow({ x: 0.08 * Math.min(k / 60, 3), z: 0 })
      rig.update(1 / 60, ...size)
      most = Math.max(most, rig.target.x)
    }
    expect(most).toBeLessThan(0.26)
    const at = rig.target.x
    rig.follow(null)
    for (let k = 0; k < 60; k++) rig.update(1 / 60, ...size)
    expect(rig.following).toBe(false)
    expect(rig.target.x).toBeCloseTo(at, 6)
  })

  test('a frozen clock snaps onto the walker', () => {
    const rig = new StrategyRig()
    rig.look({ x: 0, z: 0 }, 40, true)
    rig.follow({ x: 5, z: 3 })
    rig.update(Infinity, ...size)
    expect(rig.target).toEqual({ x: 5, z: 3 })
  })
})
