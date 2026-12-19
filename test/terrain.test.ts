import { describe, expect, test } from 'vitest'
import { distanceInside, fbm, generateTerrain, gradient, heightAt, ridged, terraced, type Rain, type Recipe, type Stamp, type TerrainSpec } from '../src/terrain'
// Moved from Ensonya RTS with the layer (2026-12-13); its first game's canon land is pinned there.

const SEA = 0
const FLAT: Recipe = { base: 0.5, layers: [] }
const HILLY: Recipe = { base: 0.5, layers: [{ kind: 'fbm', amplitude: 1, wavelength: 6, octaves: 4 }] }
const PEAKS: Recipe = { base: 1, layers: [{ kind: 'ridged', amplitude: 3, wavelength: 5, octaves: 4 }], rise: { perUnit: 0.5, max: 4 } }
const WATER: Recipe = { base: -1, layers: [] }

/** A 40 by 30 world: sea on the west quarter, plains in the middle, a range of mountains in the east. */
const spec = (over: Partial<TerrainSpec> = {}): TerrainSpec => ({
  width: 40,
  depth: 30,
  spacing: 0.5,
  seed: 11,
  recipes: [WATER, HILLY, PEAKS],
  classAt: (x) => (x < -10 ? 0 : x < 8 ? 1 : 2),
  blend: 2,
  sea: { level: SEA, classes: [0], beach: 0.05, shallow: 0.1 },
  ...over,
})

describe('noise', () => {
  test('is repeatable and stays in range', () => {
    for (let k = 0; k < 500; k++) {
      const x = k * 0.37 - 40
      const y = k * 0.61 - 70
      expect(gradient(x, y, 3)).toBe(gradient(x, y, 3))
      expect(Math.abs(fbm(x, y, 3, { octaves: 5 }))).toBeLessThanOrEqual(1)
      const r = ridged(x, y, 3, { octaves: 5 })
      expect(r).toBeGreaterThanOrEqual(0)
      expect(r).toBeLessThanOrEqual(1)
    }
  })

  test('different salts give different streams', () => {
    let same = 0
    // Off the lattice: gradient noise is 0 at every lattice point, whatever the salt.
    for (let k = 0; k < 100; k++) if (gradient(k * 0.7 + 0.13, k * 0.3 + 0.41, 1) === gradient(k * 0.7 + 0.13, k * 0.3 + 0.41, 2)) same++
    expect(same).toBeLessThan(5)
  })
})

describe('distance field', () => {
  test('measures distance to the nearest sample outside the mask', () => {
    const nx = 9
    const mask = new Uint8Array(nx * nx).fill(1)
    mask[4 * nx + 0] = 0
    const d = distanceInside(mask, nx, nx)
    expect(d[4 * nx + 0]).toBe(0)
    expect(d[4 * nx + 3]).toBeCloseTo(3)
    expect(d[0]).toBeCloseTo(4)
  })
})

describe('terrain', () => {
  test('the same spec builds the same land; another seed builds other land', () => {
    const a = generateTerrain(spec())
    const b = generateTerrain(spec())
    const c = generateTerrain(spec({ seed: 12 }))
    expect(a.heights).toEqual(b.heights)
    expect(a.heights).not.toEqual(c.heights)
  })

  test('keeps the coast: water below the sea, land above it', () => {
    const t = generateTerrain(spec())
    expect(heightAt(t, -18, 0)).toBeLessThan(SEA)
    for (let x = -8; x <= 19; x += 1) expect(heightAt(t, x, 0)).toBeGreaterThan(SEA)
  })

  test('each class keeps its character: the range stands far above the plains, rising toward its middle', () => {
    const t = generateTerrain(spec())
    let plains = 0
    let edge = 0
    let middle = 0
    for (let z = -12; z <= 12; z += 1) {
      plains += heightAt(t, -2, z)
      edge += heightAt(t, 9, z)
      middle += heightAt(t, 16, z)
    }
    expect(middle).toBeGreaterThan(edge)
    expect(edge).toBeGreaterThan(plains)
  })

  test('blends across class borders without a step', () => {
    const t = generateTerrain(spec({ recipes: [WATER, FLAT, { base: 3, layers: [] }] }))
    // Neighbouring samples across the plains-to-highland border differ by far less than the 2.5 gap.
    for (let x = 4; x < 12; x += 0.5) expect(Math.abs(heightAt(t, x + 0.5, 0) - heightAt(t, x, 0))).toBeLessThan(0.6)
  })

  test('stamps: flatten holds a level pad, a crater sinks its floor under its rim, a shelf sits partway up', () => {
    const t = generateTerrain(
      spec({
        stamps: [
          { kind: 'flatten', x: 0, z: 0, radius: 2, falloff: 1, to: { mode: 'absolute', height: 2 } },
          { kind: 'crater', x: -5, z: 8, radius: 2.5, wall: 2, rim: 1.2, depth: 0 },
          { kind: 'flatten', x: 14, z: -6, radius: 1.2, falloff: 1, to: { mode: 'shelf', fraction: 0.5, reach: 5 } },
        ],
      }),
    )
    expect(heightAt(t, 0, 0)).toBeCloseTo(2, 1)
    expect(heightAt(t, 1, 1)).toBeCloseTo(2, 1)
    expect(heightAt(t, -5 + 3.2, 8)).toBeGreaterThan(heightAt(t, -5, 8) + 0.8)
    const shelf = heightAt(t, 14, -6)
    const plain = generateTerrain(spec())
    let lo = Infinity
    let hi = -Infinity
    for (let x = 9; x <= 19; x += 0.5) for (let z = -11; z <= -1; z += 0.5) {
      if ((x - 14) ** 2 + (z + 6) ** 2 > 25) continue
      lo = Math.min(lo, heightAt(plain, x, z))
      hi = Math.max(hi, heightAt(plain, x, z))
    }
    expect(shelf).toBeGreaterThan(lo + (hi - lo) * 0.3)
    expect(shelf).toBeLessThan(lo + (hi - lo) * 0.7)
  })

  describe('digging stamps', () => {
    const flat = (over: Partial<TerrainSpec> = {}) => spec({ recipes: [WATER, FLAT, FLAT], ...over })
    const sampleOf = (t: ReturnType<typeof generateTerrain>, x: number, z: number) => Math.round((z - t.z0) / t.spacing) * t.nx + Math.round((x - t.x0) / t.spacing)

    test('a pit sinks below the sea inland and stays dry; beside the shore the sea fills it', () => {
      const t = generateTerrain(
        flat({
          stamps: [
            { kind: 'pit', x: 2, z: 0, radius: 2, wall: 1, depth: 1.2 },
            { kind: 'pit', x: -8, z: 8, radius: 2.5, wall: 1, depth: 1.2 },
          ],
        }),
      )
      // Inland: its floor 1.2 below the plain's 0.5, under the sea, and dry.
      expect(heightAt(t, 2, 0)).toBeCloseTo(-0.7, 1)
      expect(t.hollows?.[sampleOf(t, 2, 0)]).toBe(1)
      // Beyond its wall, the plain untouched.
      expect(heightAt(t, 2 + 3.5, 0)).toBeCloseTo(0.5, 2)
      // At the shore the sea reaches its floor: water, not a hollow.
      expect(heightAt(t, -8.5, 8)).toBeLessThan(SEA)
      expect(t.hollows?.[sampleOf(t, -8.5, 8)] ?? 0).toBe(0)
    })

    test('a ragged pit is not round, and hardened walls stand through erosion', () => {
      const erosion = { passes: 30, talus: 0.4, rate: 0.5 }
      const pit = { kind: 'pit', x: 2, z: 0, radius: 2, wall: 0.6, depth: 1.5 } as const
      const steepest = (t: ReturnType<typeof generateTerrain>) => {
        let most = 0
        for (let x = 2; x < 6; x += t.spacing) most = Math.max(most, Math.abs(heightAt(t, x + t.spacing, 0) - heightAt(t, x, 0)) / t.spacing)
        return most
      }
      const soft = generateTerrain(flat({ erosion, stamps: [pit] }))
      const hard = generateTerrain(flat({ erosion, stamps: [{ ...pit, hard: 4 }] }))
      expect(steepest(soft)).toBeLessThan(erosion.talus * 1.6)
      expect(steepest(hard)).toBeGreaterThan(steepest(soft) * 2)
      // Ragged: the wall stands at different distances in different directions.
      const ragged = generateTerrain(flat({ stamps: [{ ...pit, rough: 0.3 }] }))
      const edgeAlong = (dx: number, dz: number) => {
        for (let r = 0; r < 4; r += 0.05) if (heightAt(ragged, 2 + dx * r, dz * r) > -0.6) return r
        return 4
      }
      const edges = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7]].map(([dx, dz]) => edgeAlong(dx!, dz!))
      expect(Math.max(...edges) - Math.min(...edges)).toBeGreaterThan(0.3)
    })

    test('a scar gouges below the land along its path; a rim heaps along a ring; both leave the rest alone', () => {
      const ring: [number, number][] = Array.from({ length: 24 }, (_, k) => [Math.cos((k / 24) * Math.PI * 2) * 3, 8 + Math.sin((k / 24) * Math.PI * 2) * 3])
      const t = generateTerrain(
        flat({
          stamps: [
            { kind: 'scar', path: [[0, -8], [6, -8]], width: 0.6, bank: 0.4, depth: 0.4 },
            { kind: 'rim', path: ring, closed: true, width: 0.4, bank: 0.6, height: 0.3 },
          ],
        }),
      )
      expect(heightAt(t, 3, -8)).toBeCloseTo(0.1, 2)
      expect(heightAt(t, 3, -10)).toBeCloseTo(0.5, 2)
      expect(heightAt(t, 3, 8)).toBeCloseTo(0.8, 2)
      expect(heightAt(t, 0, 8)).toBeCloseTo(0.5, 2)
      // A scar that stays above the sea marks no hollows; nothing dug below it.
      expect(t.hollows ?? null).toBeNull()
    })

    test('erosion records what it cut and laid; a land with neither rain nor erosion records nothing', () => {
      const t = generateTerrain(spec({ erosion: { passes: 8, talus: 0.6, rate: 0.3 } }))
      const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0)
      const cut = sum(t.wear!.cut)
      const laid = sum(t.wear!.laid)
      expect(cut).toBeGreaterThan(0)
      // Slumping moves soil, it makes none: what is cut is laid, but for the coast's clamp.
      expect(Math.abs(cut - laid) / cut).toBeLessThan(0.02)
      // Cut on the range's slopes, laid at their feet: the peaks lose more than the plain.
      const at = (x: number, z: number) => sampleOf(t, x, z)
      let peaks = 0
      let plain = 0
      for (let z = -10; z <= 10; z += 0.5) {
        peaks += t.wear!.cut[at(14, z)]!
        plain += t.wear!.cut[at(0, z)]!
      }
      expect(peaks).toBeGreaterThan(plain)
      expect(generateTerrain(spec()).wear ?? null).toBeNull()
    })
  })

  test('a carved channel holds water inland, a ring closes on itself, and land beyond the banks is untouched', () => {
    const plain = generateTerrain(spec({ recipes: [WATER, FLAT, FLAT] }))
    const ring: [number, number][] = Array.from({ length: 24 }, (_, k) => [Math.cos((k / 24) * Math.PI * 2) * 4, Math.sin((k / 24) * Math.PI * 2) * 4])
    const t = generateTerrain(
      spec({
        recipes: [WATER, FLAT, FLAT],
        stamps: [
          { kind: 'carve', path: ring, closed: true, width: 1, bank: 0.5, depth: 0.3 },
          { kind: 'carve', path: [[-4, 0], [-14, 0]], width: 1, bank: 0.5, depth: 0.3 },
        ],
      }),
    )
    // On the ring, all the way round, and along the channel to the sea: under the water.
    for (let k = 0; k < 24; k++) expect(heightAt(t, ring[k]![0], ring[k]![1])).toBeLessThan(SEA)
    expect(heightAt(t, -7, 0)).toBeLessThan(SEA)
    // Inside the ring and well clear of the banks: the land as it was.
    expect(heightAt(t, 0, 0)).toBeCloseTo(heightAt(plain, 0, 0), 5)
    expect(heightAt(t, 4, 8)).toBeCloseTo(heightAt(plain, 4, 8), 5)
  })

  test('a stream narrower than the sample spacing, cut through high ground, is water all along its line', () => {
    const PLATEAU: Recipe = { base: 4, layers: [] }
    const path: [number, number][] = [[-6, -3.1], [6, 2.9]]
    const t = generateTerrain(spec({ recipes: [WATER, PLATEAU, PLATEAU], stamps: [{ kind: 'carve', path, width: 0.2, bank: 0.3, depth: 0.4 }] }))
    for (let u = 0.1; u <= 0.9; u += 0.01) {
      expect(heightAt(t, -6 + 12 * u, -3.1 + 6 * u)).toBeLessThan(SEA)
    }
  })

  test('erosion softens the steepest slopes', () => {
    const steepest = (heights: Float32Array, nx: number) => {
      let s = 0
      for (let k = 1; k < heights.length; k++) if (k % nx) s = Math.max(s, Math.abs(heights[k]! - heights[k - 1]!))
      return s
    }
    const raw = generateTerrain(spec())
    const eroded = generateTerrain(spec({ erosion: { passes: 20, talus: 1, rate: 0.5 } }))
    expect(steepest(eroded.heights, eroded.nx)).toBeLessThan(steepest(raw.heights, raw.nx))
  })

  describe('ramps', () => {
    test('a ramp climbs at an even grade along its path, level across it, from the land at its foot to the land at its top', () => {
      // A plateau 2.5 high and a way wound half round its side, from the plain to its top.
      const plateau = { kind: 'plateau' as const, x: 0, z: 0, radius: 4, edge: 2, raise: 2.5 }
      const path = Array.from({ length: 13 }, (_, k): [number, number] => {
        const a = -Math.PI / 2 + (k / 12) * Math.PI
        const r = 7 - (k / 12) * 4
        return [r * Math.cos(a), r * Math.sin(a)]
      })
      const way = { kind: 'ramp' as const, path, width: 0.8, bank: 0.6 }
      const bare = generateTerrain(spec({ stamps: [plateau] }))
      const cut = generateTerrain(spec({ stamps: [plateau, way] }))
      const foot = heightAt(bare, ...path[0]!)
      const top = heightAt(bare, ...path[12]!)
      expect(top - foot).toBeGreaterThan(1)
      let along = 0
      let total = 0
      for (let k = 1; k < path.length; k++) total += Math.hypot(path[k]![0] - path[k - 1]![0], path[k]![1] - path[k - 1]![1])
      for (let k = 0; k < path.length; k++) {
        if (k > 0) along += Math.hypot(path[k]![0] - path[k - 1]![0], path[k]![1] - path[k - 1]![1])
        const [x, z] = path[k]!
        expect(heightAt(cut, x, z)).toBeCloseTo(foot + ((top - foot) * along) / total, 1)
        // Level across, a quarter of its width either side toward and away from the plateau's middle, as
        // far as samples 0.5 apart can draw it: the plateau's side alone rises about 0.5 over that.
        const r = Math.hypot(x, z)
        const side = (d: number) => heightAt(cut, (x / r) * (r + d), (z / r) * (r + d))
        expect(Math.abs(side(0.2) - side(-0.2))).toBeLessThan(0.1)
      }
    })

    test('ends, when given, are its heights at its first and last points', () => {
      const cut = generateTerrain(spec({ stamps: [{ kind: 'ramp', path: [[-6, -4], [6, -4]], width: 1, bank: 0.5, ends: [0.5, 1.7] }] }))
      expect(heightAt(cut, -6, -4)).toBeCloseTo(0.5, 1)
      expect(heightAt(cut, 0, -4)).toBeCloseTo(1.1, 1)
      expect(heightAt(cut, 6, -4)).toBeCloseTo(1.7, 1)
    })

    test('builds the land it built before its walk along the path was shared with road beds (2026-12-17)', () => {
      // Heights read from the code before the change. Checked then: both builds equal sample for sample
      // on these two and a straight ramp with ends.
      const plateau = { kind: 'plateau' as const, x: 0, z: 0, radius: 4, edge: 2, raise: 2.5 }
      const path = Array.from({ length: 13 }, (_, k): [number, number] => {
        const a = -Math.PI / 2 + (k / 12) * Math.PI
        const r = 7 - (k / 12) * 4
        return [r * Math.cos(a), r * Math.sin(a)]
      })
      const wound = generateTerrain(spec({ stamps: [plateau, { kind: 'ramp', path, width: 0.8, bank: 0.6 }] }))
      const before = [0.464025, 0.738768, 1.002792, 1.259481, 1.496472, 1.720069, 1.932189, 2.128045, 2.318911, 2.494168, 2.653756, 2.800862, 2.937378]
      path.forEach(([x, z], k) => expect(heightAt(wound, x, z)).toBeCloseTo(before[k]!, 5))
      const legs = generateTerrain(spec({ stamps: [{ kind: 'ramp', path: [[-12, 5], [-2, 6], [10, 2], [14, -8]], width: 0.5, bank: 1, ends: [0.2, 2.4] }] }))
      const at: [number, number, number][] = [[-7, 5.5, 0.530298], [-2, 6, 0.860597], [4, 4, 1.276322], [10, 2, 1.692046], [12, -3, 2.046023], [14, -8, 2.4]]
      for (const [x, z, y] of at) expect(heightAt(legs, x, z)).toBeCloseTo(y, 5)
    })
  })

  describe('road beds', () => {
    // Level land 0.5 up, a spur heaped across the road's line and a neck dug across it beyond.
    const level = (stamps: readonly Stamp[]) => generateTerrain(spec({ recipes: [WATER, FLAT], classAt: () => 1, stamps }))
    const spur = { kind: 'rim' as const, path: [[-2, -2], [-2, 6]] as [number, number][], width: 0.4, bank: 1, height: 1 }
    const neck = { kind: 'scar' as const, path: [[2, -2], [2, 6]] as [number, number][], width: 0.2, bank: 0.8, depth: 0.6 }
    const path: [number, number][] = [[-7, 2], [7, 2]]

    test('cuts a spur and fills the neck beside it, until no stretch is steeper than its most', () => {
      const bare = level([spur, neck])
      const bed = level([spur, neck, { kind: 'grade', path, width: 0.6, bank: 0.6, most: 0.15 }])
      expect(heightAt(bare, -2, 2) - heightAt(bare, 2, 2)).toBeGreaterThan(1.2)
      expect(heightAt(bed, -2, 2)).toBeLessThan(heightAt(bare, -2, 2) - 0.3)
      expect(heightAt(bed, 2, 2)).toBeGreaterThan(heightAt(bare, 2, 2) + 0.3)
      // Steps of a sample along it, at most the limit and what samples 0.5 apart can't draw.
      for (let x = -7; x < 7; x += 0.5) expect(Math.abs(heightAt(bed, x + 0.5, 2) - heightAt(bed, x, 2)) / 0.5).toBeLessThan(0.2)
      // Its ends stay on the land, and level across.
      expect(heightAt(bed, -7, 2)).toBeCloseTo(heightAt(bare, -7, 2), 2)
      expect(heightAt(bed, 7, 2)).toBeCloseTo(heightAt(bare, 7, 2), 2)
      expect(Math.abs(heightAt(bed, 1, 2.2) - heightAt(bed, 1, 1.8))).toBeLessThan(0.02)
      // What came off the spur went into the neck: along the road the earth moved nets out to little.
      let moved = 0
      let net = 0
      for (let x = -7; x <= 7; x += 0.25) {
        const d = heightAt(bed, x, 2) - heightAt(bare, x, 2)
        moved += Math.abs(d)
        net += d
      }
      expect(Math.abs(net)).toBeLessThan(0.1 * moved)
    })

    test('leaves gentle ground as it lies', () => {
      const bare = level([spur])
      const bed = level([spur, { kind: 'grade', path: [[3, -2], [3, 6]], width: 0.6, bank: 0.6, most: 0.2 }])
      for (let z = -2; z <= 6; z += 0.5) expect(heightAt(bed, 3, z)).toBeCloseTo(heightAt(bare, 3, z), 3)
    })

    test('runs evenly between ends further apart in height than its most allows', () => {
      const bare = level([spur])
      const up: [number, number][] = [[-5, 2], [-2, 2]]
      const bed = level([spur, { kind: 'grade', path: up, width: 0.6, bank: 0.6, most: 0.05 }])
      const foot = heightAt(bare, -5, 2)
      const top = heightAt(bare, -2, 2)
      for (let x = -5; x <= -2; x += 0.5) expect(heightAt(bed, x, 2)).toBeCloseTo(foot + ((top - foot) * (x + 5)) / 3, 1)
    })
  })

  describe('terraces', () => {
    test('a band is a nearly flat bench, then a cliff up to the next', () => {
      const step = 1
      const bench = terraced(0.7, step, 0.2) - terraced(0.1, step, 0.2)
      const cliff = terraced(0.95, step, 0.2) - terraced(0.85, step, 0.2)
      expect(bench).toBeLessThan(0.12)
      expect(cliff).toBeGreaterThan(0.4)
      // Whole bands land on themselves: the profile meets the next band without a jump.
      expect(terraced(2, step, 0.2)).toBeCloseTo(2, 9)
      expect(terraced(1.9999, step, 0.2)).toBeCloseTo(2, 3)
    })

    test("hard rock keeps the cliffs that the land's own talus would slump", () => {
      // Steps between neighbouring samples steeper than 1.6 (rise over run): cliffs.
      const cliffs = (heights: Float32Array, nx: number) => {
        let n = 0
        for (let k = 1; k < heights.length; k++) if (k % nx && Math.abs(heights[k]! - heights[k - 1]!) > 0.8) n++
        return n
      }
      const mesa: Recipe = { ...PEAKS, terrace: { step: 1, cliff: 0.2, wander: 0.3 } }
      const erosion = { passes: 20, talus: 1, rate: 0.5 }
      const soft = generateTerrain(spec({ recipes: [WATER, HILLY, mesa], erosion }))
      const hard = generateTerrain(spec({ recipes: [WATER, HILLY, { ...mesa, talus: 6 }], erosion }))
      expect(cliffs(hard.heights, hard.nx)).toBeGreaterThan(cliffs(soft.heights, soft.nx) * 2 + 10)
    })
  })

  describe('rain', () => {
    const rain: Rain = { droplets: 0.6, life: 40, inertia: 0.1, capacity: 3, erode: 0.3, deposit: 0.3, evaporate: 0.03, friction: 0.3, radius: 2, most: 0.05 }
    /** Mean height change between two lands over the strip of x from `from` to `to`. */
    const change = (a: Float32Array, b: Float32Array, nx: number, from: number, to: number) => {
      let sum = 0
      let n = 0
      for (let k = 0; k < a.length; k++) {
        const x = (k % nx) * 0.5 - 20
        if (x < from || x >= to) continue
        sum += Math.abs(a[k]! - b[k]!)
        n++
      }
      return sum / n
    }

    test('the same seed rains the same way', () => {
      expect(generateTerrain(spec({ rain })).heights).toEqual(generateTerrain(spec({ rain })).heights)
    })

    test('carves the mountains, leaves flat plains away from them as they were, and the sea where it was', () => {
      const raw = generateTerrain(spec({ recipes: [WATER, FLAT, PEAKS] }))
      const wet = generateTerrain(spec({ recipes: [WATER, FLAT, PEAKS], rain }))
      // The plain at least 6 units from the range's foot (x 6) and from the coast's slope (x -8): the
      // range's fans stop short of it, all but a hundredth of a unit (a hex is 1.7 across).
      const plain = change(raw.heights, wet.heights, raw.nx, -2, 0)
      expect(plain).toBeLessThan(0.02)
      expect(change(raw.heights, wet.heights, raw.nx, 10, 20)).toBeGreaterThan(plain * 5)
      // A droplet that reaches the water is gone with its soil: the sea beyond the coast's slope is as it was.
      for (let k = 0; k < wet.heights.length; k++) if ((k % wet.nx) * 0.5 - 20 < -14) expect(wet.heights[k]).toBe(raw.heights[k])
    })

    test('a dry class takes its share of the rain, and is carved the less for it', () => {
      const raw = generateTerrain(spec())
      const wet = generateTerrain(spec({ rain }))
      const dry = generateTerrain(spec({ rain, recipes: [WATER, HILLY, { ...PEAKS, rain: 0.2 }] }))
      expect(change(raw.heights, dry.heights, raw.nx, 10, 20)).toBeLessThan(change(raw.heights, wet.heights, raw.nx, 10, 20) * 0.6)
    })

    test('in squares, an edit to the land changes the rain only within a square and two droplet reaches of the change', () => {
      // A short-lived rain in squares of 4 samples (2 units): a droplet reaches 6 steps, and its brush 2 more.
      const squared: Rain = { ...rain, life: 6, tile: 4 }
      const reach = (squared.tile! + 2 * (squared.life + squared.radius + 2)) * 0.5
      // The edit: new land, an islet of hills 6 units across in the sea at (-16, 0). It adds samples
      // the rain falls on, which in one order over the whole land moves every droplet's start.
      const edited = (over: Partial<TerrainSpec>) => spec({ classAt: (x, z) => (Math.hypot(x + 16, z) < 3 ? 1 : x < -10 ? 0 : x < 8 ? 1 : 2), ...over })
      const farthest = (a: Float32Array, b: Float32Array) => {
        let most = 0
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) most = Math.max(most, Math.hypot((k % 81) * 0.5 - 20 + 16, Math.floor(k / 81) * 0.5 - 15))
        return most
      }
      const dry = farthest(generateTerrain(spec()).heights, generateTerrain(edited({})).heights)
      const squares = farthest(generateTerrain(spec({ rain: squared })).heights, generateTerrain(edited({ rain: squared })).heights)
      const unsquared: Rain = { ...rain, life: squared.life }
      const oneOrder = farthest(generateTerrain(spec({ rain: unsquared })).heights, generateTerrain(edited({ rain: unsquared })).heights)
      expect(squares).toBeLessThanOrEqual(dry + reach)
      expect(oneOrder).toBeGreaterThan(dry + reach)
      expect(generateTerrain(spec({ rain: squared })).heights).toEqual(generateTerrain(spec({ rain: squared })).heights)
    })

    test('runs before the stamps: a pad stays level, rain or no rain', () => {
      const pad = { kind: 'flatten' as const, x: 14, z: 0, radius: 2, falloff: 1, to: { mode: 'absolute' as const, height: 3 } }
      const wet = generateTerrain(spec({ rain, stamps: [pad] }))
      for (const [x, z] of [[14, 0], [15, 1], [13, -1]] as const) expect(heightAt(wet, x, z)).toBeCloseTo(3, 3)
    })
  })
})

describe('wetlands (`sea.wetlands`, 2026-12-18)', () => {
  /** FNV-1a over the heights' bits: any change to any sample changes it. */
  const hashOf = (values: Float32Array): string => {
    const bits = new Uint32Array(values.buffer, values.byteOffset, values.length)
    let h = 0x811c9dc5
    for (let i = 0; i < bits.length; i++) h = Math.imul(h ^ bits[i]!, 0x01000193) >>> 0
    return h.toString(16).padStart(8, '0')
  }
  const LOW: Recipe = { base: 0.02, layers: [{ kind: 'fbm', amplitude: 0.3, wavelength: 4, octaves: 3 }] }
  /** The sea west, plains, a low country north of the plains (class 3), the range east. */
  const marsh = (over: Partial<TerrainSpec> = {}): TerrainSpec =>
    spec({ recipes: [WATER, HILLY, PEAKS, LOW], classAt: (x, z) => (x < -10 ? 0 : x < 8 ? (z > 5 ? 3 : 1) : 2), ...over })
  const rain: Rain = { droplets: 0.8, life: 30, inertia: 0.1, capacity: 8, erode: 0.5, deposit: 0.3, evaporate: 0.03, friction: 0.3, radius: 2, most: 0.05, tile: 16 }
  const stamps: Stamp[] = [
    { kind: 'pit', x: -8, z: 0, radius: 2, wall: 0.5, depth: 1 },
    { kind: 'pit', x: 2, z: -6, radius: 1.5, wall: 0.5, depth: 1 },
    { kind: 'carve', path: [[-15, 3], [5, 3]], width: 0.6, bank: 0.3, depth: 0.4 },
  ]

  // The hashes were taken from the terrain as it stood before wetlands (Baker 8ed2ae1), so a land that
  // names none is the same land, sample for sample, with the field left out or empty.
  test.each([
    ['plain', {}, 'b5208769'],
    ['rained and slumped', { rain, erosion: { passes: 6, talus: 1.6, rate: 0.35 } }, 'd834889f'],
    ['dug and carved', { stamps }, 'cd1c313a'],
    // Ramps, since a ramp marks what it builds up where wetlands are named (causeways, the same day).
    [
      'ramped',
      {
        stamps: [
          { kind: 'ramp', path: [[-6, 11], [4, 11]], width: 0.6, bank: 0.4 },
          { kind: 'ramp', path: [[-6, -3], [0, 2], [6, -3]], width: 0.4, bank: 0.3, ends: [0.3, 0.6] },
        ] satisfies Stamp[],
      },
      'b53aa673',
    ],
  ] as const)('none named leaves a %s land as it was', (_, over, hash) => {
    const s = marsh(over)
    expect(hashOf(generateTerrain(s).heights)).toBe(hash)
    expect(hashOf(generateTerrain({ ...s, sea: { ...s.sea, wetlands: [] } }).heights)).toBe(hash)
  })

  test('a wetland keeps to its band: shallow pools and hummocks, and its shore meets it without a step', () => {
    const band = { class: 3, deepest: 0.04, highest: 0.03 }
    const t = generateTerrain(marsh({ sea: { level: SEA, classes: [0], beach: 0.05, shallow: 0.1, wetlands: [band] } }))
    let under = 0
    let over = 0
    for (let x = -7; x <= 5; x += 0.25) {
      for (let z = 9; z <= 13; z += 0.25) {
        const h = heightAt(t, x, z)
        expect(h).toBeGreaterThanOrEqual(SEA - band.deepest - 1e-6)
        expect(h).toBeLessThanOrEqual(SEA + band.highest + 1e-6)
        if (h < SEA) under++
        else over++
      }
    }
    // Both pools and dry hummocks, in good number.
    expect(under).toBeGreaterThan(50)
    expect(over).toBeGreaterThan(50)
    // Flat ground at the water line is lifted to the beach height (0.05) far from the wetland, and
    // eased down toward the wetland's own height beside it, with no step at the border.
    const flat = generateTerrain(
      marsh({ recipes: [WATER, { base: SEA, layers: [] }, PEAKS, LOW], sea: { level: SEA, classes: [0], beach: 0.05, shallow: 0.1, wetlands: [band] } }),
    )
    expect(heightAt(flat, 0, -6)).toBeCloseTo(SEA + 0.05, 6)
    expect(heightAt(flat, 0, 4.5)).toBeLessThan(SEA + 0.04)
    expect(heightAt(flat, 0, 4.5)).toBeGreaterThan(heightAt(flat, 0, 5.5) - 0.03)
    // Without the band the same low country is lifted clear of the water everywhere.
    const dry = generateTerrain(marsh())
    for (let x = -7; x <= 5; x += 1) expect(heightAt(dry, x, 11)).toBeGreaterThan(SEA)
  })

  test('a ramp built up across a wetland stands as a causeway; one cut down is held to the band', () => {
    const band = { class: 3, deepest: 0.04, highest: 0.03 }
    const sea = { level: SEA, classes: [0], beach: 0.05, shallow: 0.1, wetlands: [band] }
    const path: [number, number][] = [[-6, 11], [4, 11]]
    const built = generateTerrain(marsh({ sea, stamps: [{ kind: 'ramp', path, width: 0.6, bank: 0.4, ends: [SEA + 0.1, SEA + 0.1] }] }))
    // Its top at the height it was built to, over the band, the whole way across.
    for (let x = -4; x <= 2; x += 0.5) expect(heightAt(built, x, 11)).toBeCloseTo(SEA + 0.1, 2)
    // Off it the wetland keeps to its band.
    for (let x = -4; x <= 2; x += 0.5) expect(heightAt(built, x, 13)).toBeLessThanOrEqual(SEA + band.highest + 1e-6)
    // Cut down instead, it goes no deeper than the band's floor.
    const cut = generateTerrain(marsh({ sea, stamps: [{ kind: 'ramp', path, width: 0.6, bank: 0.4, ends: [SEA - 0.3, SEA - 0.3] }] }))
    for (let x = -4; x <= 2; x += 0.5) expect(heightAt(cut, x, 11)).toBeGreaterThanOrEqual(SEA - band.deepest - 1e-6)
  })
})
