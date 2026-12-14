import { describe, expect, test } from 'vitest'
import { SURFACE_CODES, SURFACE_GLSL, SURFACES, surfaceCode } from '../src/render'

describe('surfaces', () => {
  test('every surface has two codes of its own, above 0 and within the highest', () => {
    const codes = SURFACES.flatMap((s) => [surfaceCode(s), surfaceCode(s, true)])
    expect(new Set(codes).size).toBe(SURFACES.length * 2)
    for (const s of SURFACES) {
      expect(surfaceCode(s) % 2).toBe(0)
      expect(surfaceCode(s, true)).toBe(surfaceCode(s) + 1)
    }
    expect(Math.min(...codes)).toBeGreaterThan(0)
    expect(Math.max(...codes)).toBe(SURFACE_CODES)
  })

  test('the shader picks a pattern for every surface, in the order of the list', () => {
    // `surfacedWorn` (which `surfaced` calls) reads a code's surface as floor(code / 2), 1 for the
    // first: its ladder must have a branch for each, and each cell size the same count.
    const ladder = SURFACE_GLSL.slice(SURFACE_GLSL.indexOf('vec3 surfacedWorn('), SURFACE_GLSL.indexOf('vec3 surfaced('))
    expect(ladder.match(/col = sf\w+\(|col = base \*/g)?.length).toBe(SURFACES.length)
    const cells = SURFACE_GLSL.slice(SURFACE_GLSL.indexOf('float sfCell('), SURFACE_GLSL.indexOf('vec3 surfacedWorn('))
    expect(cells.match(/\d\.\d+(?=\s*:|;)/g)?.length).toBe(SURFACES.length)
  })
})
