import { BoxGeometry, type DataTexture } from 'three'
import { describe, expect, test } from 'vitest'
import { actor, Cast, FIGURE_FADE_GLSL } from '../src/art/cast'
import { toonLook } from '../src/art/toon'
import { LEVEL_FADE_GLSL } from '../src/render/blend'

// A box stands in for a baked figure: 24 vertices, 36 indices, 12 triangles.
const figure = () => new BoxGeometry()
const castOf = (fade?: number, street = 4) =>
  new Cast(toonLook(), { slots: { far: { count: 4, vertices: 24 }, street: { count: street, vertices: 24 } }, ...(fade === undefined ? {} : { fade }) })

/** Floats in a figure's row: ten texels of four. */
const ROW = 40

/** Each instance drawn, and the fade its row holds (the fifth texel of ten). */
function fadesOf(c: Cast): Map<number, number> {
  const rows = (c.material.uniforms['uRows']!.value as DataTexture).image.data as Float32Array
  const out = new Map<number, number>()
  infosOf(c).forEach((info, i) => {
    if (info.active) out.set(i, rows[i * ROW + 16]!)
  })
  return out
}

const infosOf = (c: Cast) => (c.mesh as unknown as { _instanceInfo: readonly { active: boolean; geometryIndex: number }[] })._instanceInfo

/** The same, keyed by instance and range: an instance reused for another range is another thing drawn. */
const shapesOf = (c: Cast): Map<string, number> => new Map([...fadesOf(c)].map(([i, f]) => [`${i}:${infosOf(c)[i]!.geometryIndex}`, f]))

const coverage = (c: Cast) => [...fadesOf(c).values()].reduce((sum, f) => sum + Math.abs(f), 0)

/**
 * Which of a 4 by 4 tile's pixels a fade keeps, as `levelHidden` does: the dither takes each of
 * k / 16 + 1 / 32 once a tile.
 */
const pixelsOf = (fade: number): string =>
  Array.from({ length: 16 }, (_, k) => {
    const d = k / 16 + 1 / 32
    return (fade >= 0 ? d < fade : d >= 1 + fade) ? 'x' : '.'
  }).join('')

/** Each range drawn (a level of a figure, whichever instance draws it), and the pixels it keeps. */
const rangesOf = (c: Cast): Map<number, string> => new Map([...fadesOf(c)].map(([i, f]) => [infosOf(c)[i]!.geometryIndex, pixelsOf(f)]))

describe('cast fades', () => {
  test('the dither is the render layer\'s, and the figures use it', () => {
    expect(FIGURE_FADE_GLSL).toBe(LEVEL_FADE_GLSL)
    const c = castOf(0.3)
    expect(c.material.fragmentShader).toContain('levelHidden(vFigureFade, gl_FragCoord.xy)')
    expect(c.material.vertexShader).toContain('vec4 more = texelFetch(uRows, ivec2(4, id), 0)')
    expect(c.material.vertexShader).toContain('vFigureFade = more.x')
  })

  test('without a fade nothing changes over time, as before', () => {
    const c = castOf()
    const a = actor()
    expect(c.add(a, figure(), 'street')).toBe(true)
    c.sync()
    expect([...fadesOf(c).values()]).toEqual([1])
    expect(c.replace(a, figure(), 'far')).toBe(true)
    c.sync(1 / 60)
    expect([...fadesOf(c).values()]).toEqual([1])
    expect(c.detailOf(a)).toBe('far')
    c.remove(a)
    c.sync(1 / 60)
    expect(fadesOf(c).size).toBe(0)
    expect(c.mesh.visible).toBe(false)
  })

  test('a figure added fades in over the fade, and stays in', () => {
    const c = castOf(0.3)
    c.add(actor(), figure(), 'street')
    c.sync(0)
    expect([...fadesOf(c).values()]).toEqual([0])
    c.sync(0.15)
    expect([...fadesOf(c).values()][0]).toBeCloseTo(0.5)
    c.sync(0.15)
    c.sync(1)
    expect([...fadesOf(c).values()]).toEqual([1])
  })

  test('a level change draws both levels, each where the other is not, then the new alone', () => {
    const c = castOf(0.3)
    const a = actor()
    c.add(a, figure(), 'street')
    c.sync()
    expect(c.replace(a, figure(), 'far')).toBe(true)
    expect(c.detailOf(a)).toBe('far')
    c.sync(0.1)
    const fades = [...fadesOf(c).values()].sort((p, q) => p - q)
    expect(fades[0]).toBeCloseTo(-2 / 3)
    expect(fades[1]).toBeCloseTo(1 / 3)
    expect(coverage(c)).toBeCloseTo(1)
    expect(c.triangles).toBe(24)
    c.sync(0.3)
    expect([...fadesOf(c).values()]).toEqual([1])
    expect(c.triangles).toBe(12)
    expect(c.count).toBe(1)
  })

  test('sent back mid-fade, the fade turns round where it stands: each level keeps its pixels', () => {
    const c = castOf(0.3)
    const a = actor()
    c.add(a, figure(), 'street')
    c.sync()
    c.replace(a, figure(), 'far')
    c.sync(0.1)
    const before = rangesOf(c)
    expect(c.replace(a, figure(), 'street')).toBe(true)
    expect(rangesOf(c)).toEqual(before)
    expect(c.detailOf(a)).toBe('street')
    // And on from there (two thirds back, so 0.05 s more is five sixths), the street level taking
    // the far level's pixels back, then all of them.
    c.sync(0.05)
    const [street, far] = [...rangesOf(c).values()].sort((p, q) => q.split('x').length - p.split('x').length)
    expect(street!.split('x').length - 1 + far!.split('x').length - 1).toBe(16)
    c.replace(a, figure(), 'far')
    c.sync(0)
    c.replace(a, figure(), 'street')
    c.sync(0.3)
    expect([...rangesOf(c).values()]).toEqual(['x'.repeat(16)])
  })

  test('a figure\'s row is written as it comes, not left to the next sync', () => {
    const c = castOf(0.3)
    // One standing by first, so the figure tested is not at instance 0.
    c.add(actor({ x: 7 }), figure(), 'street')
    const gone = actor({ x: 9 })
    c.add(gone, figure(), 'street')
    c.sync()
    c.remove(gone)
    c.sync()
    const a = actor({ x: 2 })
    c.add(a, figure(), 'street')
    const rows = (c.material.uniforms['uRows']!.value as DataTexture).image.data as Float32Array
    const [instance, fade] = [...fadesOf(c)].find(([i]) => rows[i * ROW] === 2)!
    expect(instance).toBeGreaterThan(0)
    expect(fade).toBe(0)
    expect(rows[instance * ROW + 1]).toBe(0)
  })

  test('a third level mid-fade takes over from the level showing less, so at most half changes', () => {
    const slots = { far: { count: 4, vertices: 24 }, local: { count: 4, vertices: 24 }, street: { count: 4, vertices: 24 } }
    // At 0.1 the street level takes the local level's 10%; at 0.8 the far level's 20% goes, and the
    // local level fades out from whole as the street level fades in from nothing.
    for (const [first, expected] of [
      [0.1, 0.1],
      [0.8, 0],
    ] as const) {
      const c = new Cast(toonLook(), { slots, fade: 0.3 })
      const a = actor()
      c.add(a, figure(), 'far')
      c.sync()
      c.replace(a, figure(), 'local')
      c.sync(first * 0.3)
      const before = shapesOf(c)
      c.replace(a, figure(), 'street')
      c.sync(0)
      const after = shapesOf(c)
      expect(c.detailOf(a)).toBe('street')
      // The shape let go showed the lesser share, at most half; a shape kept gains no more than that.
      let gone = 0
      for (const [k, f] of before) if (!after.has(k)) gone += Math.abs(f)
      expect(gone).toBeCloseTo(Math.min(first, 1 - first))
      for (const [k, f] of before) if (after.has(k)) expect(Math.abs(Math.abs(after.get(k)!) - Math.abs(f))).toBeLessThanOrEqual(gone + 1e-6)
      expect(coverage(c)).toBeCloseTo(1)
      // The newest level: the middle's share going on, or a fade from the start.
      expect(Math.max(...after.values())).toBeCloseTo(expected)
      expect(c.fadeOf(a)).toBe(1)
    }
  })

  test('a level change while fading in changes at most half its pixels at once', () => {
    for (const t of [0.1, 0.7]) {
      const c = castOf(0.3)
      const a = actor()
      c.add(a, figure(), 'far')
      c.sync(0)
      c.sync(t * 0.3)
      const before = rangesOf(c)
      c.replace(a, figure(), 'street')
      const after = rangesOf(c)
      // Pixels that change their level: shown by another range, or no longer shown.
      let changed = 0
      for (let k = 0; k < 16; k++) {
        const was = [...before].find(([, p]) => p[k] === 'x')?.[0]
        const now = [...after].find(([, p]) => p[k] === 'x')?.[0]
        if (was !== now) changed++
      }
      expect(changed / 16, `at ${t}`).toBeLessThanOrEqual(0.5)
      expect(c.detailOf(a)).toBe('street')
    }
  })

  test('a figure removed fades out where it last stood, though its actor moves on', () => {
    const c = castOf(0.3)
    // One standing by first, so the figure tested is not at instance 0.
    const other = actor({ x: 1, z: 1 })
    c.add(other, figure(), 'street')
    const a = actor({ x: 5, z: 6 })
    c.add(a, figure(), 'street')
    c.sync()
    c.remove(a)
    expect(c.count).toBe(1)
    a.x = 99
    c.sync(0.15)
    const rows = (c.material.uniforms['uRows']!.value as DataTexture).image.data as Float32Array
    const [instance, fade] = [...fadesOf(c)].find(([, f]) => f < 0)!
    expect(instance).toBeGreaterThan(0)
    expect(fade).toBeCloseTo(-0.5)
    expect(rows[instance * ROW]).toBe(5)
    expect(rows[instance * ROW + 2]).toBe(6)
    c.sync(0.2)
    // Faded out: only the one standing by is drawn.
    expect([...fadesOf(c).keys()]).not.toContain(instance)
    expect(fadesOf(c).size).toBe(1)
    c.remove(other)
    c.sync(Infinity)
    expect(c.mesh.visible).toBe(false)
  })

  test('a full level trades a figure through its spare, then waits for a fade to end, never cutting one short', () => {
    // Two at the street level, and a spare of one (an eighth, rounded up).
    const c = castOf(0.3, 2)
    const [a, b, d, e] = [actor(), actor(), actor(), actor()]
    c.add(a, figure(), 'street')
    c.add(b, figure(), 'street')
    c.sync()
    expect(c.room('street')).toBe(false)
    c.replace(a, figure(), 'far')
    c.sync(0.1)
    expect(c.room('street')).toBe(true)
    expect(c.add(d, figure(), 'street')).toBe(true)
    c.replace(b, figure(), 'far')
    c.sync(0)
    // Every street range drawn (a's and b's leaving, and d): no room though one figure fewer is there.
    expect(c.room('street')).toBe(false)
    expect(c.add(e, figure(), 'street')).toBe(false)
    const fades = [...fadesOf(c).values()]
    expect(fades.filter((f) => f < 0).length).toBe(2)
    // a's fade ends, and its range is e's.
    c.sync(0.2)
    expect(c.room('street')).toBe(true)
    expect(c.add(e, figure(), 'street')).toBe(true)
    c.sync(Infinity)
    expect([...fadesOf(c).values()]).toEqual([1, 1, 1, 1])
  })

  test('back to the level it is leaving needs no free range there', () => {
    const c = castOf(0.3, 1)
    const [a, b] = [actor(), actor()]
    c.add(a, figure(), 'street')
    c.sync()
    c.replace(a, figure(), 'far')
    c.add(b, figure(), 'street')
    c.sync(0.1)
    // The street level's one place is b's, so a can't go back; once b leaves it, a can.
    expect(c.replace(a, figure(), 'street')).toBe(false)
    c.remove(b)
    expect(c.room('street')).toBe(false)
    expect(c.replace(a, figure(), 'street')).toBe(true)
  })

  test('one put in the place of another crosses over: together they cover it once', () => {
    const c = castOf(0.3)
    const [a, b] = [actor(), actor()]
    c.add(a, figure(), 'street')
    c.sync()
    c.remove(a)
    c.add(b, figure(), 'street')
    for (const dt of [0, 0.1, 0.1]) {
      c.sync(dt)
      // Out at -c keeps the pixels at or past 1 - c; in at t = 1 - c keeps those under it.
      const [out, into] = [...fadesOf(c).values()].sort((p, q) => p - q).map(pixelsOf)
      for (let k = 0; k < 16; k++) expect(out![k] === 'x', `pixel ${k}`).not.toBe(into![k] === 'x')
    }
  })

  test('a frozen clock ends every fade', () => {
    const c = castOf(0.3)
    const [a, b] = [actor(), actor()]
    c.add(a, figure(), 'street')
    c.add(b, figure(), 'street')
    c.sync(0)
    c.replace(a, figure(), 'far')
    c.remove(b)
    c.sync(Infinity)
    expect([...fadesOf(c).values()]).toEqual([1])
    expect(c.detailOf(a)).toBe('far')
  })
})

describe('a change of act eases in', () => {
  /** A cast on a clock of its own, one figure in it, and that figure's row. */
  const oneOf = () => {
    const time = { value: 40 }
    const c = new Cast(toonLook({ time }), { slots: { street: { count: 2, vertices: 24 } } })
    const a = actor({ act: 1, beat: 0.5 })
    c.add(a, figure(), 'street')
    const row = () => {
      const rows = (c.material.uniforms['uRows']!.value as DataTexture).image.data as Float32Array
      const [i] = [...fadesOf(c).keys()]
      return rows.subarray(i! * ROW, (i! + 1) * ROW)
    }
    return { c, a, time, row }
  }

  test('a figure that keeps its act writes no change: its fade is long over and the ninth texel unread', () => {
    const { c, a, row } = oneOf()
    for (let k = 0; k < 5; k++) c.sync(1 / 60)
    expect(row()[19]).toBe(-1e6)
    expect([...row().subarray(32, 36)]).toEqual([0, 0, 0, 0])
    expect(c.actFadeOf(a)).toBeNull()
  })

  test('a new act is written with the old one, its own beat, and when it changed', () => {
    const { c, a, time, row } = oneOf()
    c.sync(1 / 60)
    time.value = 41.5
    Object.assign(a, { act: 17, beat: -41.5 })
    c.sync(1 / 60)
    expect(row()[19]).toBe(41.5)
    expect([...row().subarray(32, 36)]).toEqual([1, 0.5, 0, 0])
    expect(c.actFadeOf(a)).toEqual({ act: 1, beat: 0.5, since: 41.5 })
    // Later frames keep the change where it was; a new beat alone (a second blow) starts none.
    time.value = 42
    a.beat = -42
    c.sync(1 / 60)
    expect(row()[19]).toBe(41.5)
    expect(c.actFadeOf(a)).toEqual({ act: 1, beat: 0.5, since: 41.5 })
  })

  test("wading rides in the ninth texel's z, 0 when the actor has none", () => {
    const { c, a, row } = oneOf()
    c.sync(1 / 60)
    expect(row()[34]).toBe(0)
    a.wade = 0.75
    c.sync(1 / 60)
    expect([...row().subarray(32, 36)]).toEqual([0, 0, 0.75, 0])
  })

  test("posed arms ride in the tenth texel (each elbow plus 1, then each turn in) and texel 2's raises; none posed is zeros and armR, armL", () => {
    const { c, a, row } = oneOf()
    a.armR = 0.3
    a.armL = -0.1
    c.sync(1 / 60)
    expect([...row().subarray(8, 10)]).toEqual([0.3, -0.1].map(Math.fround))
    expect([...row().subarray(36)]).toEqual([0, 0, 0, 0])
    a.posed = { right: [1.25, 0.5, 0.75] }
    c.sync(1 / 60)
    expect([...row().subarray(8, 10)]).toEqual([1.25, -0.1].map(Math.fround))
    expect([...row().subarray(36)]).toEqual([1.75, 0, 0.5, 0])
    a.posed = { right: [1.25, 0.5, 0.75], left: [0.5, 0.25, 0] }
    c.sync(1 / 60)
    expect([...row().subarray(8, 10)]).toEqual([1.25, 0.5])
    expect([...row().subarray(36)]).toEqual([1.75, 1, 0.5, 0.25])
    a.posed = null
    c.sync(1 / 60)
    expect([...row().subarray(36)]).toEqual([0, 0, 0, 0])
  })

  test('on a held clock a change snaps, as a fade could never finish', () => {
    const { c, a, time, row } = oneOf()
    c.sync(1 / 60)
    time.value = 41.5
    a.act = 16
    c.sync()
    expect(row()[19]).toBe(-1e6)
    expect(c.actFadeOf(a)).toBeNull()
  })
})
