import { describe, expect, test } from 'vitest'
import { roadField, roadLinks, roadNetwork, type HeightField, type RoadSite, type RoadSpec } from '../src/nav'

// After Ensonya RTS's `test/roads.test.ts`, moved with `nav/roads.ts` (2026-12-14), at its scale.
const SPEC: RoadSpec = {
  step: 0.6,
  sample: 0.15,
  climb: 30,
  cliff: 1.1,
  ford: 0.7,
  bridgeCost: 10,
  longestBridge: 2.2,
  shortestRoute: 1.5,
  reuse: 0.4,
  linkReach: 32,
  detour: 1.8,
  shore: 0.02,
  deck: 0.12,
  deckLift: 0.01,
}

/** Land 60 by 30, sea level 0, 0.3 up, with a band across it at z 14.5 to 15.5 at `water`. */
function landWith(water: number): HeightField {
  const nx = 201
  const nz = 101
  const spacing = 0.3
  const heights = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) heights[j * nx + i] = Math.abs(j * spacing - 15) <= 0.5 ? water : 0.3
  return { nx, nz, spacing, x0: 0, z0: 0, heights, seaLevel: 0 }
}

/** Bilinear, as Baker's terrain samples between samples. */
const heightOf = (f: HeightField) => (x: number, z: number) => {
  const fi = Math.min(f.nx - 1, Math.max(0, (x - f.x0) / f.spacing))
  const fj = Math.min(f.nz - 1, Math.max(0, (z - f.z0) / f.spacing))
  const i = Math.min(f.nx - 2, Math.floor(fi))
  const j = Math.min(f.nz - 2, Math.floor(fj))
  const [u, v] = [fi - i, fj - j]
  const h = (a: number, b: number) => f.heights[b * f.nx + a]!
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v
}

const SITES: RoadSite[] = [
  { x: 8, z: 5, reach: 1 },
  { x: 8, z: 25, reach: 1 },
  { x: 50, z: 5, reach: 1.5 },
]

describe('roads', () => {
  test('every site is joined, and a far way round earns a direct link', () => {
    const ring = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
      { x: 0, z: 12 },
    ]
    const links = roadLinks(ring, SPEC.linkReach, SPEC.detour)
    const root = ring.map((_, i) => i)
    const find = (i: number): number => (root[i] === i ? i : find(root[i]!))
    for (const [a, b] of links) root[find(a)] = find(b)
    expect(new Set(ring.map((_, i) => find(i))).size).toBe(1)
    // The spanning network is 3 links; round it from the first to the last is over 1.8 times the 12 between them.
    expect(links).toHaveLength(4)
  })

  test('a road crosses a river by a short bridge, stays on dry land, and stops at each site', () => {
    const land = landWith(-0.4)
    const heightAt = heightOf(land)
    const { roads, bridges, routes } = roadNetwork(land, SITES, SPEC, heightAt)
    expect(roads.length).toBeGreaterThan(0)
    expect(bridges).toHaveLength(1)
    const bridge = bridges[0]!
    expect(Math.hypot(bridge.to[0] - bridge.from[0], bridge.to[1] - bridge.from[1])).toBeLessThan(SPEC.longestBridge)
    for (const road of roads) {
      for (const [x, z] of road.points) {
        expect(heightAt(x, z)).toBeGreaterThan(0)
        for (const s of SITES) expect(Math.hypot(x - s.x, z - s.z)).toBeGreaterThanOrEqual(s.reach - 1e-9)
      }
    }
    // A cart's route runs on over the bridge, on its deck.
    const over = routes.find((r) => r.points.some(([, , z]) => z > 14.5 && z < 15.5))!
    for (const [, y, z] of over.points) if (z > 14.6 && z < 15.4) expect(y).toBeCloseTo(bridge.y)
  })

  test('with banks, a bridge spans a cut valley from top to top, and the road no longer drops to the water', () => {
    // Land 0.63 up and a river 1 wide at z 15 in a valley cut 0.6 either side of it, its banks climbing
    // from the water at a grade of 1, under the roads' cliff of 1.1.
    const nx = 201
    const nz = 101
    const spacing = 0.3
    const heights = new Float32Array(nx * nz)
    for (let j = 0; j < nz; j++) {
      const d = Math.abs(j * spacing - 15)
      for (let i = 0; i < nx; i++) heights[j * nx + i] = d <= 0.5 ? -0.4 : Math.min(0.63, 0.03 + (d - 0.5))
    }
    const land: HeightField = { nx, nz, spacing, x0: 0, z0: 0, heights, seaLevel: 0 }
    const heightAt = heightOf(land)
    const sites = SITES.slice(0, 2)
    /** The bridge, and the lowest the route over it goes in the valley. */
    const crossing = (spec: RoadSpec) => {
      const { bridges, routes } = roadNetwork(land, sites, spec, heightAt)
      expect(bridges).toHaveLength(1)
      let lowest = Infinity
      for (const { points } of routes) for (const [, y, z] of points) if (Math.abs(z - 15) < 0.8) lowest = Math.min(lowest, y)
      return { bridge: bridges[0]!, lowest }
    }
    const plain = crossing(SPEC)
    const banked = crossing({ ...SPEC, banks: { reach: 0.8, grade: 0.5 } })
    const length = (b: typeof plain.bridge) => Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1])
    expect(length(banked.bridge)).toBeGreaterThan(length(plain.bridge) + 0.4)
    // Plain, the road goes down one bank to a deck near the water and up the other; banked, the deck
    // stands up the banks and the road's lowest point over the valley is the deck.
    expect(plain.lowest).toBeLessThan(0.2)
    expect(banked.bridge.y).toBeGreaterThan(plain.bridge.y + 0.25)
    expect(banked.lowest).toBeGreaterThan(banked.bridge.y - 0.1)
  })

  test('deep water stops a road: no bridge, and nothing reaches across', () => {
    const { roads, bridges } = roadNetwork(landWith(-3), SITES, SPEC, heightOf(landWith(-3)))
    expect(bridges).toHaveLength(0)
    expect(roads.length).toBeGreaterThan(0)
    for (const road of roads) for (const [, z] of road.points) expect(z).toBeLessThan(14.5)
  })

  test('a step off the land samples searches on whole samples, and still joins the sites', () => {
    // 0.7 is not a whole number of 0.3 samples: the grid takes two (0.6) and every cell is a sample.
    const land = landWith(-0.4)
    const { roads } = roadNetwork(land, SITES.slice(0, 2), { ...SPEC, step: 0.7 }, heightOf(land))
    expect(roads.length).toBeGreaterThan(0)
  })

  test('a site with gates meets its roads at the gate facing the other site, and no road crosses it', () => {
    const land = landWith(0.3)
    // A middle site on the straight way between two others, gated west and east; the others not.
    const middle: RoadSite = { x: 30, z: 8, reach: 3, gates: [{ x: 26.8, z: 8 }, { x: 33.2, z: 8 }, { x: 30, z: 4.8 }] }
    const sites: RoadSite[] = [{ x: 8, z: 8, reach: 1 }, middle, { x: 52, z: 8, reach: 1 }]
    const { roads, routes } = roadNetwork(land, sites, SPEC, heightOf(land))
    expect(roads).toHaveLength(2)
    const ends = roads.flatMap((r) => [r.points[0]!, r.points.at(-1)!])
    // Each road ends exactly on the gate facing it; the north gate faces neither.
    expect(ends).toContainEqual([26.8, 8])
    expect(ends).toContainEqual([33.2, 8])
    expect(ends.some(([x, z]) => x === 30 && z === 4.8)).toBe(false)
    for (const r of roads) for (const [x, z] of r.points) expect(Math.hypot(x - middle.x, z - middle.z)).toBeGreaterThanOrEqual(middle.reach - 0.2)
    // A cart's route ends on the gate too.
    expect(routes.flatMap((r) => [r.points[0]!, r.points.at(-1)!]).some(([x, , z]) => x === 26.8 && z === 8)).toBe(true)
  })

  test('a road to a gate on the far side goes round the site to it', () => {
    const land = landWith(0.3)
    // One gate, on the south side, and the two sites it joins west and east of it.
    const block: RoadSite = { x: 30, z: 8, reach: 3, gates: [{ x: 30, z: 11.2 }] }
    const sites: RoadSite[] = [{ x: 21, z: 4, reach: 1 }, block, { x: 39, z: 4, reach: 1 }]
    const { roads } = roadNetwork(land, sites, SPEC, heightOf(land))
    expect(roads).toHaveLength(2)
    for (const r of roads) {
      expect([r.points[0], r.points.at(-1)]).toContainEqual([30, 11.2])
      for (const [x, z] of r.points) expect(Math.hypot(x - block.x, z - block.z)).toBeGreaterThanOrEqual(block.reach - 0.2)
    }
  })

  test('a widened road is drawn wider in the road map', () => {
    const land = { nx: 31, nz: 31, x0: 0, z0: 0, spacing: 0.3 }
    const field = roadField(land, [{ points: [[1, 1], [5, 1]], widen: 0.2 }], 0.1, 0.6)
    expect(field.distanceAt(3, 1.2)).toBeLessThan(0.01)
    expect(field.distanceAt(3, 1.5)).toBeCloseTo(0.3, 1)
  })

  test('the road map holds the distance to the nearest road, out to its reach, and is kept', () => {
    const land = { nx: 31, nz: 31, x0: 0, z0: 0, spacing: 0.3 }
    const roads = [{ points: [[1, 1], [5, 1]] as [number, number][] }]
    const field = roadField(land, roads, 0.1, 0.6)
    expect(field.distanceAt(3, 1)).toBeLessThan(0.01)
    expect(field.distanceAt(3, 1.3)).toBeCloseTo(0.3, 1)
    expect(field.distanceAt(3, 4)).toBe(0.6)
    expect(field.distanceAt(-5, -5)).toBe(0.6)
    expect(roadField(land, roads, 0.1, 0.6)).toBe(field)
  })
})
