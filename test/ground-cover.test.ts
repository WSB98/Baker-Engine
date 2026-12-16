import { describe, expect, test } from 'vitest'
import { MeshBasicMaterial, type InstancedBufferGeometry, type Mesh } from 'three'
import { GroundCover, stoneGeometry, tuftGeometry, type CoverRing, type CoverSite, type CoverSpot } from '../src/art'

const RINGS: readonly CoverRing[] = [
  { tile: 1, across: 5, ahead: 1, reach: 3, plants: 10, stones: 2 },
  { tile: 3, across: 3, ahead: 3, reach: 8, plants: 6, stones: 3, scale: 1.5 },
]

/** Grass everywhere but a pond west of x = -4, a dark green ground. */
const meadow: CoverSite = {
  at(x: number, _z: number, spot: CoverSpot) {
    if (x < -4) return false
    Object.assign(spot, { y: 0.5, grass: 1, flowers: 0.2, pebbles: 0.3, stones: 0.2, r: 0.1, g: 0.3, b: 0.08, dry: 0 })
    return true
  },
}

const make = (site = meadow, budget = 1000, seed = 7) => new GroundCover(site, () => new MeshBasicMaterial(), { rings: RINGS, seed, budget, metre: 1 })
const meshes = (c: GroundCover) => c.object.children as Mesh[]
const arrays = (c: GroundCover) => meshes(c).flatMap((m) => ['iA', 'iB', 'iC', 'iD'].map((n) => Array.from(m.geometry.getAttribute(n).array)))
const sizes = (c: GroundCover, mesh: number) => {
  const b = meshes(c)[mesh]!.geometry.getAttribute('iB')
  return Array.from({ length: b.count }, (_, i) => b.getX(i))
}

describe('ground cover', () => {
  test('two draws, a fixed count of pieces: every slot of every ring', () => {
    const c = make()
    expect(meshes(c)).toHaveLength(2)
    const [plants, stones] = meshes(c).map((m) => (m.geometry as InstancedBufferGeometry).instanceCount)
    expect(plants).toBe(25 * 10 + 9 * 6)
    expect(stones).toBe(25 * 2 + 9 * 3)
    expect(c.stats.triangles).toBe(plants! * (6 + 4) + stones! * 15)
  })

  test('a tuft is its blades and a four-sided head; a stone fifteen faces; every normal a unit long', () => {
    expect(tuftGeometry(6).getAttribute('position').count / 3).toBe(10)
    expect(tuftGeometry(4).getAttribute('position').count / 3).toBe(8)
    const heads = Array.from(tuftGeometry(6).getAttribute('aPart').array).filter((p) => p === 1).length
    expect(heads).toBe(12)
    const stone = stoneGeometry()
    expect(stone.getAttribute('position').count / 3).toBe(15)
    const n = stone.getAttribute('normal')
    for (let i = 0; i < n.count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 5)
  })

  test('fills its windows round the camera, nothing where the site says no', () => {
    const c = make()
    c.update({ x: 0, y: 1, z: 0 }, { x: 0, z: 1 })
    expect(c.stats.written).toBe(25 + 9)
    expect(c.stats.pending).toBe(0)
    const grown = sizes(c, 0).filter((s) => s > 0)
    expect(grown.length).toBeGreaterThan(100)
    // Nothing grew in the pond.
    const iA = meshes(c)[0]!.geometry.getAttribute('iA')
    const iB = meshes(c)[0]!.geometry.getAttribute('iB')
    for (let i = 0; i < iA.count; i++) if (iB.getX(i) > 0) expect(iA.getX(i)).toBeGreaterThanOrEqual(-4)
  })

  test('the same seed grows the same cover; another seed another', () => {
    const a = make()
    const b = make()
    const c = make(meadow, 1000, 8)
    for (const k of [a, b, c]) k.update({ x: 0, y: 1, z: 0 }, { x: 1, z: 0 })
    expect(arrays(a)).toEqual(arrays(b))
    expect(arrays(a)).not.toEqual(arrays(c))
  })

  test('a tile is the same whenever it comes back: walking away and back rewrites it identically', () => {
    const a = make()
    a.update({ x: 0, y: 1, z: 0 }, { x: 0, z: 1 })
    const before = arrays(a)
    a.update({ x: 40, y: 1, z: 0 }, { x: 0, z: 1 })
    a.update({ x: 0, y: 1, z: 0 }, { x: 0, z: 1 })
    expect(arrays(a)).toEqual(before)
  })

  test('a step of one tile writes one row of the fine window, and nothing more when still', () => {
    const c = make()
    c.update({ x: 0.5, y: 1, z: 0.5 }, { x: 0, z: 1 })
    c.update({ x: 0.5, y: 1, z: 1.5 }, { x: 0, z: 1 })
    expect(c.stats.written).toBe(5)
    c.update({ x: 0.5, y: 1, z: 1.5 }, { x: 0, z: 1 })
    expect(c.stats.written).toBe(0)
  })

  test('writes at most its budget an update, nearest first, and says what waits', () => {
    const c = make(meadow, 6)
    c.update({ x: 0, y: 1, z: 0 }, { x: 0, z: 1 })
    expect(c.stats.written).toBe(6)
    expect(c.stats.pending).toBe(34 - 6)
    for (let k = 0; k < 10; k++) c.update({ x: 0, y: 1, z: 0 }, { x: 0, z: 1 })
    expect(c.stats.pending).toBe(0)
  })

  test('the hook moves pieces in the shader by the wind and the snow it declares', () => {
    let seen = ''
    new GroundCover(meadow, (hook) => {
      seen = `${hook.head}\n${hook.body}`
      return new MeshBasicMaterial()
    }, { rings: RINGS, seed: 1 })
    for (const name of ['uCoverWind', 'uCoverSnow', 'uCoverMetre', 'iA', 'iB', 'iC', 'iD', 'aPart', 'cameraPosition', 'uTime']) expect(seen).toContain(name)
  })
})
