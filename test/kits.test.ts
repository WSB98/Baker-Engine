import { describe, expect, it } from 'vitest'
import { Solid, type V3 } from '../src/art'
import { surfaceCode } from '../src/render'
import { anchor, cask, casement, doorIron, dormer, Hull, lantern, MATERIALS, onFace, paint, pentRoof, proud, ridgeRoll, roofCourses, shrouds, shutters, stackTop, stations, tinted, type HullLines, type OnFace, type RoofSlope } from '../src/world'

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

describe('the building kit', () => {
  const timber = paint({ colour: [0.42, 0.04, 50], surface: 'timber' })
  const tile = paint({ colour: [0.56, 0.09, 40], surface: 'tile' })
  const iron = paint(MATERIALS.iron)
  /** A wall's face looking along +x, its window's foot at (1, 0.5, 2). */
  const face: OnFace = { at: [1, 0.5, 2], yaw: Math.PI / 2 }
  const built = (draw: (s: Solid) => void): Solid => {
    const s = new Solid()
    draw(s)
    return s
  }

  it('places a point across, up and out of a face as a solid turns its boxes', () => {
    expect(onFace(face, 0, 0, 0.1)).toEqual([1.1, 0.5, 2])
    const across = onFace(face, 0.1, 0.2, 0)
    expect(across[0]).toBeCloseTo(1)
    expect(across[1]).toBeCloseTo(0.7)
    expect(across[2]).toBeCloseTo(1.9)
  })

  it('builds each piece to its count, every face wound the way its normal points', () => {
    const counts: [string, Solid, number][] = [
      ['a block out of a face, its back left out', built((s) => proud(s, face, 0, 0, 0.1, 0.1, 0.01, timber)), 10],
      ['a cross casement', built((s) => casement(s, face, 0.05, 0.07, timber)), 60],
      ['a pair of shutters', built((s) => shutters(s, face, 0.05, 0.07, timber)), 24],
      ['a pair of ledged shutters', built((s) => shutters(s, face, 0.05, 0.07, timber, { ledge: timber })), 72],
      ['a door\'s ironwork', built((s) => doorIron(s, face, 0.04, 0.08, iron)), 60],
      ['a pent roof on brackets', built((s) => pentRoof(s, face, 0.07, 0.016, 0.007, tile, timber)), 26],
      ['a bare dormer', built((s) => dormer(s, face, { w: 0.05, h: 0.04, rise: 0.02 }, 1, { walls: timber, roof: tile, glass: iron })), 17],
      ['a dormer with its casement', built((s) => dormer(s, face, { w: 0.05, h: 0.04, rise: 0.02 }, 1, { walls: timber, roof: tile, glass: iron, frame: timber })), 67],
      ['a ridge of four tiles', built((s) => ridgeRoll(s, [0, 1, 0], [0.088, 1, 0], 0.0075, tile, 0.022)), 80],
      ['a stack top with three pots', built((s) => stackTop(s, [0, 1, 0], 0.07, 0.04, 0, timber, tile, 3)), 24 + 3 * 36],
    ]
    for (const [what, s, n] of counts) {
      expect(s.triangles, what).toBe(n)
      expect(triangles(s.geometry()).every(agrees), what).toBe(true)
    }
  })

  it('swings shutters out from the wall either side of their opening, and their ledges face out', () => {
    const s = built((o) => shutters(o, { at: [0, 0, 0], yaw: 0 }, 0.05, 0.07, timber, { ledge: iron }))
    const g = s.geometry()
    const all = triangles(g)
    // Nothing behind the wall, nothing over the opening.
    expect(all.every((t) => t.p.every((p) => p[2] > -0.002))).toBe(true)
    expect(all.every((t) => t.p.every((p) => Math.abs(p[0]) > 0.025 - 1e-6))).toBe(true)
    // Each leaf's ledges stand further out of the wall than the leaf itself.
    const colour = g.getAttribute('color')
    const isLedge = (k: number) => Math.abs(colour.getX(k * 3) - iron.rgb[0]) < 1e-6
    const mid = (t: { readonly p: V3[] }) => (t.p[0]![2] + t.p[1]![2] + t.p[2]![2]) / 3
    for (const side of [-1, 1]) {
      const own = all.map((t, k) => ({ t, k })).filter(({ t }) => Math.sign(t.p[0]![0]) === side)
      const ledges = own.filter(({ k }) => isLedge(k))
      const leaf = own.filter(({ k }) => !isLedge(k))
      const mean = (xs: typeof own) => xs.reduce((sum, { t }) => sum + mid(t), 0) / xs.length
      expect(ledges.length).toBe(24)
      expect(mean(ledges)).toBeGreaterThan(mean(leaf))
    }
  })

  it('lays a slope in courses: each butt stands proud of the slope, every top looks up, pieces in a running bond', () => {
    // A 45-degree slope a unit wide, rising 0.1 over 0.1 toward -z.
    const slope: RoofSlope = { eave: [[0, 0, 0], [1, 0, 0]], ridge: [[0, 0.1, -0.1], [1, 0.1, -0.1]] }
    const strips = built((s) => roofCourses(s, slope, tile.rgb, { course: 0.02, butt: 0.003 }))
    // 7 courses (0.141 over 0.02), one strip each: a top, a butt and an end at each verge.
    expect(strips.triangles).toBe(7 * 6)
    const pieces = built((s) => roofCourses(s, slope, tile.rgb, { course: 0.02, butt: 0.003, piece: 0.25, ragged: true, seed: 4 }))
    // Four pieces a course, every other course five with its joints half a piece over.
    expect(pieces.triangles).toBe(4 * 4 * 4 + 3 * 5 * 4 + 7 * 2)
    const all = triangles(pieces.geometry())
    expect(all.every(agrees)).toBe(true)
    // Every point on or over the slope's plane (y + z = 0 through the eave), none more than a butt and a quarter over it.
    const over = (p: V3) => (p[1] + p[2]) / Math.SQRT2
    expect(all.every((t) => t.p.every((p) => over(p) > -1e-6 && over(p) < 0.003 * 1.25 + 1e-6))).toBe(true)
    // The same seed lays the same roof.
    const again = built((s) => roofCourses(s, slope, tile.rgb, { course: 0.02, butt: 0.003, piece: 0.25, ragged: true, seed: 4 }))
    expect(Array.from(again.geometry().getAttribute('position').array)).toEqual(Array.from(pieces.geometry().getAttribute('position').array))
  })
})
