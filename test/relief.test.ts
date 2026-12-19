import { describe, expect, test } from 'vitest'
import { RELIEF_GLSL, SURFACE_GLSL, SURFACES } from '../src/render'

/** The text of `fn`'s body in `glsl`, from its signature to the next function's. */
const body = (glsl: string, from: string, to: string): string => glsl.slice(glsl.indexOf(from), glsl.indexOf(to, glsl.indexOf(from)))

describe('relief', () => {
  test('picks a relief for every surface, in the order of the list', () => {
    const ladder = body(RELIEF_GLSL, 'vec3 surfaceRelief(', 'g *= 1.0')
    expect(ladder.match(/g = (rf\w+\(|vec2\(0\.0\))/g)?.length).toBe(SURFACES.length)
  })

  test("lays its courses on the colour's cells: the same size, joint, bond and wander, surface by surface", () => {
    // Each `rfCourses(uv, px, size, joint, shift, wander, ...)` must find the block the colour drew, or
    // a block's arris would fall across its face: its first four numbers are `sfCourses`' first four.
    // Brick, ashlar, setts and flags in the colour's ladder; moonstone in its own function.
    const cells = (s: string) => [...s.matchAll(/Courses\(\w+, uv, px, (vec2\([^)]+\)), ([\d.]+), ([\d.]+), ([\d.]+)/g)].map((m) => m.slice(1, 5).join(' '))
    const colour = [...cells(body(SURFACE_GLSL, 'vec3 surfacedWorn(', 'vec3 surfaced(')), ...cells(body(SURFACE_GLSL, 'vec3 sfMoonstone(', 'vec3 sfBark('))]
    const relief = cells(body(RELIEF_GLSL, 'vec3 surfaceRelief(', 'g *= 1.0').replace(/rfCourses\(uv/g, 'rfCourses(x, uv'))
    expect(relief.length).toBe(5)
    expect([...relief].sort()).toEqual([...colour].sort())
  })

  test("turns the face's axes as surfaceUV does", () => {
    const turn = 'floor(atan(N.z, N.x) / sfStep + 0.37) + 0.13) * sfStep'
    expect(SURFACE_GLSL).toContain(turn)
    expect(RELIEF_GLSL).toContain(turn)
  })
})
