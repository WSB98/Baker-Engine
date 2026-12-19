import { describe, expect, test } from 'vitest'
import { MeshBasicMaterial, type InstancedBufferGeometry, type Mesh } from 'three'
import { clumpGeometry, gustOf, LEAN, leanOf, SPRING, TallGrass, type TallRing, type TallSite, type TallSpot } from '../src/art'

const RINGS: readonly TallRing[] = [
  { tile: 1, across: 5, ahead: 1, reach: 3, clumps: 6 },
  { tile: 3, across: 3, ahead: 3, reach: 9, clumps: 4, scale: 1.5 },
]

/** Reeds everywhere but dry ground east of x = 4, two metres tall. */
const reedbed: TallSite = {
  at(x: number, _z: number, spot: TallSpot) {
    if (x > 4) return false
    Object.assign(spot, { y: 0.1, grass: 1, height: 2, plumes: 0.5, stiffness: 0.3, r: 0.2, g: 0.3, b: 0.1, dry: 0.2 })
    return true
  },
}

const make = (seed = 7, budget = 1000, rings = RINGS) => new TallGrass(reedbed, () => new MeshBasicMaterial(), { rings, seed, budget, metre: 1 })
const meshes = (t: TallGrass) => t.object.children as Mesh[]
const arrays = (t: TallGrass) => meshes(t).flatMap((m) => ['iA', 'iB', 'iC', 'iD'].map((n) => Array.from(m.geometry.getAttribute(n).array)))

describe('tall grass', () => {
  test('one draw, a fixed count of clumps: every slot of every ring', () => {
    const t = make()
    expect(meshes(t)).toHaveLength(1)
    expect((meshes(t)[0]!.geometry as InstancedBufferGeometry).instanceCount).toBe(25 * 6 + 9 * 4)
    // Four blades of three pieces (five triangles each) and a plume of four.
    expect(clumpGeometry(4, 3).getAttribute('position').count / 3).toBe(4 * 5 + 4)
    expect(t.stats.triangles).toBe((25 * 6 + 9 * 4) * 24)
  })

  test('simple rings draw a simpler clump in a second draw', () => {
    const t = make(7, 1000, [RINGS[0]!, { ...RINGS[1]!, simple: true }])
    expect(meshes(t)).toHaveLength(2)
    const [near, far] = meshes(t).map((m) => (m.geometry as InstancedBufferGeometry).instanceCount)
    expect([near, far]).toEqual([25 * 6, 9 * 4])
    // Three blades of one triangle and the plume.
    expect(t.stats.triangles).toBe(25 * 6 * 24 + 9 * 4 * (3 + 4))
    expect(t.stats.draws).toBe(2)
  })

  test('a tile is the same whenever it comes back; nothing grows where the site says no', () => {
    const a = make()
    const b = make()
    a.update({ x: 0, y: 2, z: 0 }, { x: 0, z: 1 })
    b.update({ x: 30, y: 2, z: 30 }, { x: 1, z: 0 })
    b.update({ x: 0, y: 2, z: 0 }, { x: 0, z: 1 })
    expect(arrays(b)).toEqual(arrays(a))
    const iA = meshes(a)[0]!.geometry.getAttribute('iA')
    const iB = meshes(a)[0]!.geometry.getAttribute('iB')
    for (let k = 0; k < iA.count; k++) if (iA.getX(k) > 4) expect(iB.getY(k)).toBe(0)
  })

  test('stalks lean downwind, more in a gust, and swing back past their rest as the gust passes', () => {
    const at = { x: 3, z: 5 }
    const steps = Array.from({ length: 600 }, (_, k) => k * 0.05)
    const leans = steps.map((t) => leanOf(at.x, at.z, t, 1, 0, 0.8, 0.2, 0))
    const rest = (LEAN.calm + LEAN.steady * 0.8) * (1 - 0.1)
    expect(Math.max(...leans)).toBeGreaterThan(rest + 0.25)
    // A light wind's gust still bows a soft stalk by a third of a radian or more.
    const light = steps.map((t) => leanOf(at.x, at.z, t, 1, 0, 0.16, 0.15, 0))
    expect(Math.max(...light) - Math.min(...light)).toBeGreaterThan(0.33)
    // The spring's overshoot: somewhere the lean falls below its steady rest, which the gust alone
    // (never under 0) cannot do.
    expect(Math.min(...leans)).toBeLessThan(rest - 0.05)
    for (const l of leans) expect(Math.abs(l)).toBeLessThanOrEqual(LEAN.most)
  })

  test('a stalk follows the gust at its root a moment later; a stiff stalk later and less', () => {
    // With no overshoot and no flutter, the lean is the gust a lag ago: the field read at t - lag.
    const t = 7.3
    const flutter = LEAN.flutter * 1.3 * Math.sin(t * 5)
    const soft = (leanOf(0, 0, t, 1, 0, 1, 0, 0) - flutter - LEAN.calm - LEAN.steady) / LEAN.gust
    const now = gustOf(0, 0, t - SPRING.lag[0], 1, 0)
    const before = gustOf(0, 0, t - SPRING.lag[0] - SPRING.recover, 1, 0)
    expect(soft).toBeCloseTo(now + SPRING.overshoot * (now - before), 5)
    const steps = Array.from({ length: 2000 }, (_, k) => k * 0.01)
    const most = (stiffness: number) => Math.max(...steps.map((s) => leanOf(0, 0, s, 1, 0, 1, stiffness, 0)))
    expect(most(1)).toBeLessThan(most(0))
    expect(SPRING.lag[1]).toBeGreaterThan(SPRING.lag[0])
  })
})
