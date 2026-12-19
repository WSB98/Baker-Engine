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
  test('one draw of the live clumps: every slot of every ring held, only those that grow drawn', () => {
    const t = make()
    expect(meshes(t)).toHaveLength(1)
    const g = meshes(t)[0]!.geometry as InstancedBufferGeometry
    // Nothing written yet: nothing drawn, and no draw call.
    expect(g.instanceCount).toBe(0)
    expect(t.stats).toMatchObject({ clumps: 0, slots: 25 * 6 + 9 * 4, triangles: 0, draws: 0 })
    // Wholly in the reeds (x under 4 everywhere the windows reach): every slot grows.
    t.update({ x: -20, y: 2, z: 0 }, { x: 0, z: 1 })
    expect(g.instanceCount).toBe(25 * 6 + 9 * 4)
    // Four blades of three pieces (five triangles each) and a plume of four.
    expect(clumpGeometry(4, 3).getAttribute('position').count / 3).toBe(4 * 5 + 4)
    expect(t.stats.triangles).toBe((25 * 6 + 9 * 4) * 24)
    expect(t.stats.draws).toBe(1)
  })

  test('simple rings draw a simpler clump in a second draw', () => {
    const t = make(7, 1000, [RINGS[0]!, { ...RINGS[1]!, simple: true }])
    expect(meshes(t)).toHaveLength(2)
    t.update({ x: -20, y: 2, z: 0 }, { x: 0, z: 1 })
    const [near, far] = meshes(t).map((m) => (m.geometry as InstancedBufferGeometry).instanceCount)
    expect([near, far]).toEqual([25 * 6, 9 * 4])
    // Three blades of one triangle and the plume.
    expect(t.stats.triangles).toBe(25 * 6 * 24 + 9 * 4 * (3 + 4))
    expect(t.stats.draws).toBe(2)
  })

  test('packed live first, in slot order: the clumps drawn are every slot that grows, as before, and no empty one', () => {
    const t = make()
    // Across the edge of the reeds at x = 4: about half the windows grow.
    t.update({ x: 4, y: 2, z: 0 }, { x: 0, z: 1 })
    const g = meshes(t)[0]!.geometry as InstancedBufferGeometry
    const n = g.instanceCount
    expect(n).toBeGreaterThan(30)
    expect(n).toBeLessThan(25 * 6 + 9 * 4 - 30)
    expect(t.stats.clumps).toBe(n)
    expect(t.stats.triangles).toBe(n * 24)
    // Every clump drawn has a size and stands in the reeds; in the order its slot holds it.
    const iA = g.getAttribute('iA')
    const iB = g.getAttribute('iB')
    for (let k = 0; k < n; k++) {
      expect(iB.getY(k)).toBeGreaterThan(0)
      expect(iA.getX(k)).toBeLessThanOrEqual(4)
    }
    // The same clumps as a field that grows everywhere, less those east of x = 4: packing drops
    // only what does not grow, and keeps the order the slots give.
    const all = new TallGrass({ at: (_x, z, spot) => reedbed.at(-100, z, spot) }, () => new MeshBasicMaterial(), { rings: RINGS, seed: 7, budget: 1000, metre: 1 })
    all.update({ x: 4, y: 2, z: 0 }, { x: 0, z: 1 })
    const allG = meshes(all)[0]!.geometry as InstancedBufferGeometry
    const row = (geo: InstancedBufferGeometry, k: number) => ['iA', 'iB', 'iC', 'iD'].flatMap((name) => Array.from({ length: 4 }, (_, c) => geo.getAttribute(name).array[k * 4 + c]!))
    const kept: number[][] = []
    for (let k = 0; k < allG.instanceCount; k++) if (allG.getAttribute('iA').getX(k) <= 4) kept.push(row(allG, k))
    expect(Array.from({ length: n }, (_, k) => row(g, k))).toEqual(kept)
  })

  test('a window where nothing grows issues no draw, and grows again when the camera returns', () => {
    const t = make()
    t.update({ x: 0, y: 2, z: 0 }, { x: 0, z: 1 })
    const g = meshes(t)[0]!.geometry as InstancedBufferGeometry
    const there = g.instanceCount
    expect(there).toBeGreaterThan(0)
    t.update({ x: 60, y: 2, z: 0 }, { x: 0, z: 1 })
    expect(g.instanceCount).toBe(0)
    expect(t.stats.draws).toBe(0)
    t.update({ x: 0, y: 2, z: 0 }, { x: 0, z: 1 })
    expect(g.instanceCount).toBe(there)
  })

  test('a tile is the same whenever it comes back; nothing grows where the site says no', () => {
    const a = make()
    const b = make()
    a.update({ x: 0, y: 2, z: 0 }, { x: 0, z: 1 })
    b.update({ x: 30, y: 2, z: 30 }, { x: 1, z: 0 })
    b.update({ x: 0, y: 2, z: 0 }, { x: 0, z: 1 })
    expect(arrays(b)).toEqual(arrays(a))
    const g = meshes(a)[0]!.geometry as InstancedBufferGeometry
    const iA = g.getAttribute('iA')
    for (let k = 0; k < g.instanceCount; k++) expect(iA.getX(k)).toBeLessThanOrEqual(4)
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
