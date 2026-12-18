import { describe, expect, it } from 'vitest'
import { Solid, type V3 } from '../src/art'
import { surfaceCode } from '../src/render'
import { anchor, cask, Hull, lantern, MATERIALS, paint, shrouds, stations, tinted, type HullLines } from '../src/world'

/** A cog's lines, as Ensonya RTS's `kit/cog.ts` gives them. */
const COG: HullLines = {
  half: 0.39,
  sheerAt: (t) => 0.14 + 0.035 * t * t + (t < 0 ? 0.02 * t * t : 0),
  keelAt: (t) => (t > 0.55 ? 0.11 * ((t - 0.55) / 0.45) ** 2 : t < -0.85 ? 0.025 * ((-t - 0.85) / 0.15) : 0),
  beamAt: (t) => (t >= 0 ? 0.14 * Math.max(0, 1 - t ** 2.2) ** 0.55 : 0.14 * (1 - 0.72 * t * t) ** 0.7),
  profile: [[0, 0], [0.38, 0.06], [0.72, 0.2], [0.92, 0.42], [1, 0.66], [0.99, 0.86], [0.96, 1]],
  bulwark: 0.03,
  thickness: 0.006,
}

/** Every triangle of a geometry: its corners, and its first corner's normal. */
function triangles(g: ReturnType<Solid['geometry']>): { readonly p: V3[]; readonly n: V3 }[] {
  const pos = g.getAttribute('position')
  const nor = g.getAttribute('normal')
  const out: { p: V3[]; n: V3 }[] = []
  for (let i = 0; i < pos.count; i += 3) {
    const p = [0, 1, 2].map((k): V3 => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)])
    out.push({ p, n: [nor.getX(i), nor.getY(i), nor.getZ(i)] })
  }
  return out
}

/** The triangle's own facing from its winding, dotted with its normal: positive when they agree. */
function agrees({ p: [a, b, c], n }: { readonly p: V3[]; readonly n: V3 }): boolean {
  const u = [b![0] - a![0], b![1] - a![1], b![2] - a![2]]
  const v = [c![0] - a![0], c![1] - a![1], c![2] - a![2]]
  const f = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!]
  return f[0]! * n[0] + f[1]! * n[1] + f[2]! * n[2] > 0
}

describe('materials', () => {
  it('paints a colour into linear RGB and its surface into its code', () => {
    const deck = paint(MATERIALS.deck)
    expect(deck.code).toBe(surfaceCode('planks', true))
    expect(paint(MATERIALS.rope).code).toBe(0)
    for (const v of deck.rgb) expect(v).toBeGreaterThan(0)
    expect(paint(tinted(MATERIALS.strakes, [0.5, 0.1, 30])).code).toBe(deck.code)
  })
})

describe('Solid', () => {
  it('turns every face of a box and a capped rod outward, its winding with its normal', () => {
    const s = new Solid()
    s.box([0, 0, 0], [1, 2, 3], [1, 1, 1])
    s.rod([0, 0, 0], [0, 1, 0], 0.2, 0.1, 6, [1, 1, 1], 0, true)
    const all = triangles(s.geometry())
    expect(all.length).toBe(12 + 6 * 2 + 6 * 2)
    expect(all.every(agrees)).toBe(true)
  })
})

describe('the hull planking kit', () => {
  const hull = new Hull(COG)

  it('runs from the keel at row 0 to the sheer at the last row, beam at its widest', () => {
    expect(hull.at(0, 0, 1)).toEqual([0, 0, 0])
    const [x, y, z] = hull.at(0, 6, 1)
    expect(y).toBeCloseTo(COG.sheerAt(0))
    expect(x).toBeCloseTo(COG.beamAt(0) * 0.96)
    expect(z).toBe(0)
    // A fractional row lies between its neighbours.
    expect(hull.at(0.3, 4.5, -1)[1]).toBeGreaterThan(hull.at(0.3, 4, -1)[1])
    expect(hull.at(0.3, 4.5, -1)[1]).toBeLessThan(hull.at(0.3, 5, -1)[1])
  })

  it('planks a hull whose every face looks out, away from the keel line', () => {
    const s = new Solid()
    const strakes = [MATERIALS.tar, MATERIALS.tar, MATERIALS.strakes, MATERIALS.strakes, MATERIALS.wale, MATERIALS.topside].map(paint)
    hull.plank(s, stations(15), [0, 1, 2, 3, 4, 5, 6], strakes, paint(MATERIALS.topside))
    const all = triangles(s.geometry())
    // At the stem the sections close to a line, and a sliver's smoothed normal can turn past its own
    // face (a hair-thin face, never seen); everywhere else the winding and the normal agree.
    const onStem = ({ p }: { readonly p: V3[] }) => p.some(([x, , z]) => Math.abs(x) < 1e-6 && z > COG.half * 0.9)
    const wrong = all.filter((f) => !agrees(f))
    expect(wrong.filter((f) => !onStem(f))).toEqual([])
    expect(wrong.length).toBeLessThanOrEqual(2)
    // Off the transom, a planking face's normal points away from the hull's middle line across.
    const sides = all.filter(({ p }) => p.some(([, , z]) => z > -COG.half + 1e-6))
    const outward = sides.filter(({ p, n }) => {
      const mx = (p[0]![0] + p[1]![0] + p[2]![0]) / 3
      return Math.abs(mx) < 1e-3 || mx * n[0] >= -1e-6
    })
    expect(outward.length / sides.length).toBeGreaterThan(0.97)
  })

  it('builds the deck inside the bulwark, under the sheer', () => {
    for (const t of stations(9)) {
      expect(hull.deckAt(t)).toBeCloseTo(COG.sheerAt(t) - COG.bulwark)
      expect(hull.insideAt(t)).toBeLessThan(COG.beamAt(t))
    }
  })
})

describe('rigging and deck fittings', () => {
  const rope = paint(MATERIALS.rope)

  it('rigs shrouds with a rung of ratlines between each pair at each height', () => {
    const plain = new Solid()
    shrouds(plain, [0.01, 0.8, 0], [[0.1, 0.15, -0.06], [0.12, 0.15, 0], [0.11, 0.15, 0.05]], rope)
    const rigged = new Solid()
    shrouds(rigged, [0.01, 0.8, 0], [[0.1, 0.15, -0.06], [0.12, 0.15, 0], [0.11, 0.15, 0.05]], rope, { ratlines: [0.2, 0.4], chainPlate: paint(MATERIALS.iron) })
    // Each rope 3 sides of 2 triangles; 2 heights times 2 gaps of rungs; 3 chain plates of 12.
    expect(plain.triangles).toBe(3 * 6)
    expect(rigged.triangles).toBe(3 * 6 + 4 * 6 + 3 * 12)
  })

  it('builds casks, anchors and lanterns facing out', () => {
    const s = new Solid()
    cask(s, [0, 0, 0], paint(MATERIALS.cask), paint(MATERIALS.iron))
    anchor(s, [0.15, 0.13, 0.29], paint(MATERIALS.iron), paint(MATERIALS.spar))
    lantern(s, [0, 0.3, -0.36], paint(MATERIALS.glass), { paint: paint(MATERIALS.spar), length: 0.033 })
    const all = triangles(s.geometry())
    expect(all.length).toBeGreaterThan(0)
    expect(all.every(agrees)).toBe(true)
  })
})
