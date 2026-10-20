import { Euler, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import { seedRng } from '../src/kernel'
import { Spawner } from '../src/world/spawner'
import { IAB, Viewability, type Measured, type Viewed } from '../src/world/ads'
import { houseAds } from '../src/world/house'
import { aim } from '../src/world/screens'

describe('Spawner', () => {
  const run = (seed: number) => {
    const log: string[] = []
    let id = 0
    const s = new Spawner<{ id: number; until: number }>({
      capacity: 4,
      every: 1,
      warm: 0.5,
      rolls: { rng: seedRng(seed) },
      spawn: (_r, now, warm) => (log.push(`${now.toFixed(2)}${warm ? 'w' : ''}`), { id: id++, until: now + 3 }),
      done: (e, now) => now >= e.until,
      release: (e) => log.push(`-${e.id}`),
    })
    for (let t = 0; t <= 10; t += 0.25) s.update(t)
    return { log, live: s.live.length }
  }

  test('warms half the pool, then spawns on a seeded schedule, never past capacity', () => {
    const a = run(7)
    expect(a.log.slice(0, 2)).toEqual(['0.00w', '0.00w'])
    expect(a.live).toBeLessThanOrEqual(4)
    expect(run(7)).toEqual(a)
    expect(run(8).log).not.toEqual(a.log)
  })

  test('a long gap spawns a few, not a flood', () => {
    let spawned = 0
    const s = new Spawner({ capacity: 100, every: 1, warm: 0, rolls: { rng: seedRng(1) }, spawn: () => ++spawned, done: () => false, release: () => {} })
    s.update(0)
    s.update(1000)
    expect(spawned).toBeLessThan(10)
  })
})

describe('Viewability', () => {
  // A 4 x 2 board at the origin facing +z.
  const board: Measured = { id: 'b', corners: () => [new Vector3(-2, -1, 0), new Vector3(2, -1, 0), new Vector3(2, 1, 0), new Vector3(-2, 1, 0)] }
  const camera = (z: number, x = 0) => {
    const c = new PerspectiveCamera(60, 1, 0.1, 100)
    c.position.set(x, 0, z)
    c.lookAt(0, 0, 0)
    c.updateMatrixWorld()
    return c
  }

  test('measures screen share, the share on screen, and angle', () => {
    const v = new Viewability([board], () => {})
    const near = v.measure(board, camera(4), 1)
    expect(near.visibleShare).toBeCloseTo(1)
    expect(near.screenShare).toBeGreaterThan(0.1)
    expect(near.angle).toBeCloseTo(0)
    // So close the board overflows the screen: only part of it is visible.
    expect(v.measure(board, camera(0.8), 1).visibleShare).toBeLessThan(0.5)
    // Seen from behind it is never viewable.
    const back = camera(-4)
    expect(v.measure(board, back, 1).screenShare).toBe(0)
  })

  test('counts once, after a full second above the bar', () => {
    const seen: Viewed[] = []
    const v = new Viewability([board], (x) => seen.push(x))
    const c = camera(6)
    for (let t = 0; t < 0.9; t += IAB.sampleEvery) v.update(c, t, 1)
    expect(seen).toHaveLength(0)
    for (let t = 1; t < 3; t += IAB.sampleEvery) v.update(c, t, 1)
    expect(seen).toHaveLength(1)
    v.reset('b')
    for (let t = 3; t < 5; t += IAB.sampleEvery) v.update(c, t, 1)
    expect(seen).toHaveLength(2)
  })

  test('reports every sample, viewable or not, at the sampling rate', () => {
    const samples: Viewed[] = []
    const v = new Viewability([board], () => {}, undefined, undefined, (x) => samples.push(x))
    // Ten frames inside one sample period: only the first is sampled.
    for (let i = 0; i < 10; i++) v.update(camera(-4), i * 0.018, 1)
    expect(samples).toHaveLength(1)
    expect(samples[0]!.screenShare).toBe(0)
    v.update(camera(4), IAB.sampleEvery, 1)
    expect(samples).toHaveLength(2)
    expect(samples[1]!.visibleShare).toBeCloseTo(1)
  })

  test('too oblique or too small does not count', () => {
    const seen: Viewed[] = []
    const v = new Viewability([board], (x) => seen.push(x))
    const steep = camera(2, 8)
    expect(v.measure(board, steep, 1).angle).toBeGreaterThan(IAB.maxAngle)
    const far = camera(80)
    expect(v.measure(board, far, 1).screenShare).toBeLessThan(IAB.screenShare)
    for (let t = 0; t < 3; t += IAB.sampleEvery) v.update(t < 1.5 ? steep : far, t, 1)
    expect(seen).toHaveLength(0)
  })

  test('orthographic cameras measure by view direction', () => {
    const c = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100)
    c.position.set(0, 0, 10)
    c.lookAt(0, 0, 0)
    c.updateMatrixWorld()
    const m = new Viewability([board], () => {}).measure(board, c, 1)
    expect(m.screenShare).toBeCloseTo(8 / 100)
    expect(m.angle).toBeCloseTo(0)
  })
})

describe('Seen from a seat', () => {
  const board: Measured = { id: 'b', corners: () => [new Vector3(-2, -1, 0), new Vector3(2, -1, 0), new Vector3(2, 1, 0), new Vector3(-2, 1, 0)] }
  const camera = new PerspectiveCamera(60, 1, 0.1, 100)
  camera.position.set(0, 0, 6)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()

  test('what the HUD covers is taken away', () => {
    const v = new Viewability([board], () => {})
    const open = v.measure(board, camera, 1)
    // The board's left half sits under a panel over the screen's left half.
    const half = v.measure(board, camera, 1, [{ x0: 0, y0: 0, x1: 0.5, y1: 1 }])
    expect(half.screenShare).toBeCloseTo(open.screenShare / 2, 4)
    expect(half.visibleShare).toBeCloseTo(0.5, 4)
    // A panel elsewhere changes nothing.
    expect(v.measure(board, camera, 1, [{ x0: 0, y0: 0, x1: 0.1, y1: 0.1 }]).screenShare).toBeCloseTo(open.screenShare, 6)
  })

  test('a covered board never counts', () => {
    const seen: Viewed[] = []
    const v = new Viewability([board], (x) => seen.push(x), () => [{ x0: 0, y0: 0, x1: 1, y1: 1 }])
    for (let t = 0; t < 3; t += IAB.sampleEvery) v.update(camera, t, 1)
    expect(seen).toHaveLength(0)
  })

  test('scenery in front of a board takes away what it hides', () => {
    const v = new Viewability([board], () => {})
    const open = v.measure(board, camera, 1)
    // A ball halfway to the eye, in front of the board's left side: the left two fifths go.
    const hid = v.measure(board, camera, 1, [], [{ x: -1, y: 0, z: 3, r: 0.7 }])
    expect(hid.screenShare).toBeCloseTo(open.screenShare * 0.6, 4)
    // Off to the side, or behind the board, it hides nothing.
    expect(v.measure(board, camera, 1, [], [{ x: 6, y: 0, z: 3, r: 0.7 }]).screenShare).toBeCloseTo(open.screenShare, 6)
    expect(v.measure(board, camera, 1, [], [{ x: 0, y: 0, z: -3, r: 2 }]).screenShare).toBeCloseTo(open.screenShare, 6)
  })

  test('a board behind a tree never counts', () => {
    const seen: Viewed[] = []
    const v = new Viewability([board], (x) => seen.push(x), () => [], () => [{ x: 0, y: 0, z: 3, r: 1.6 }])
    for (let t = 0; t < 3; t += IAB.sampleEvery) v.update(camera, t, 1)
    expect(seen).toHaveLength(0)
  })

  test('aim turns a board to face the eye head-on', () => {
    const at = new Vector3(8, 1, -10)
    const eye = { x: 0, y: 4, z: 6 }
    const { yaw, tilt } = aim(at, eye)
    const normal = new Vector3(0, 0, 1).applyEuler(new Euler(-tilt, yaw, 0, 'YXZ'))
    const toEye = new Vector3(eye.x, eye.y, eye.z).sub(at).normalize()
    expect(normal.dot(toEye)).toBeCloseTo(1, 6)
  })

  test('house ads leave out the game they are shown in', async () => {
    const source = houseAds({}, ['house:churn'])
    const ids = await Promise.all(Array.from({ length: 6 }, async (_, i) => (await source.fill('board', i))?.id))
    expect(ids).not.toContain('house:churn')
    expect(new Set(ids)).toEqual(new Set(['house:spellbox', 'house:baker-games']))
  })
})
