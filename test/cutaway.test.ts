import { describe, expect, test } from 'vitest'
import { clearBoom, cutawayGlsl, cutawayHeight, isCutAway, type CutawayShape } from '../src/render/cutaway'

// A street-level view in metres: the lens 3 m up, 15 m back from a figure at the focus.
const SHAPE: CutawayShape = { width: 2, spread: 0.35, head: 1.8, margin: 0.5, storey: 3, floor: 0.9, kerb: 0.15 }
const eye = { x: 0, y: 3, z: 15 }
const focus = { x: 0, y: 0, z: 0 }
const height = (x: number, z: number, strength = 1) => cutawayHeight(SHAPE, eye, focus, strength, x, z)

describe('the cutaway (render/cutaway.ts)', () => {
  test('a wall between the lens and the focus is cut to under the line to the head', () => {
    // Half way: the line to a head 1.8 m tall is at 2.4 m, less the margin.
    expect(height(0, 7.5)).toBeCloseTo(1.9, 6)
    expect(isCutAway(SHAPE, eye, focus, 1, { x: 0, y: 2.5, z: 7.5 })).toBe(true)
    expect(isCutAway(SHAPE, eye, focus, 1, { x: 0, y: 1.5, z: 7.5 })).toBe(false)
  })

  test('near the focus a building keeps no more than the line allows; near the lens, only a kerb', () => {
    expect(height(0, 1.5)).toBeCloseTo(Math.min(3, 3 + (1.8 - 3) * 0.9 - 0.5), 6)
    expect(height(0, 14)).toBeCloseTo(0.9, 6)
  })

  test('the kerb reaches as far as the shape says, then eases up to the storey', () => {
    const far = { ...SHAPE, kerb: 0.6 }
    expect(cutawayHeight(far, eye, focus, 1, 0, 7.5)).toBeCloseTo(0.9, 6)
    expect(cutawayHeight(far, eye, focus, 1, 0, 1)).toBeCloseTo(Math.min(3, 3 + (1.8 - 3) * (14 / 15) - 0.5), 6)
  })

  test('nothing behind the focus, behind the lens or beside the wedge is cut', () => {
    expect(height(0, -1)).toBe(Infinity)
    expect(height(0, 16)).toBe(Infinity)
    expect(height(6, 7.5)).toBe(Infinity)
  })

  test('toward the wedge side the height rises smoothly, and with the strength', () => {
    const middle = height(0, 7.5)
    const toward = height(3, 7.5)
    expect(toward).toBeGreaterThan(middle)
    expect(height(0, 7.5, 0.5)).toBeGreaterThan(middle)
    expect(height(0, 7.5, 0)).toBe(Infinity)
  })

  test('the GLSL carries the shape as numbers and declares the uniform', () => {
    const glsl = cutawayGlsl(SHAPE)
    expect(glsl.head).toContain('uniform vec4 uCut')
    expect(glsl.head).toContain('0.35')
    expect(glsl.body).toContain('discard')
    // GLSL ES reserves these: a shader using them fails to compile.
    expect(glsl.head).not.toMatch(/\b(long|half|short)\b/)
  })
})

describe('the camera boom (render/cutaway.ts clearBoom)', () => {
  // A house 4 m to 6 m back from the focus along +z, 5 m tall.
  const house = (x: number, y: number, z: number) => Math.abs(x) < 3 && z > 4 && z < 6 && y < 5

  test('a boom through a house stops short of it', () => {
    const t = clearBoom(focus, eye, house)
    expect(t * 15).toBeLessThanOrEqual(4)
    expect(t).toBeGreaterThan(0)
  })

  test('a clear boom is whole, and one starting inside a house leaves it first', () => {
    expect(clearBoom(focus, eye, () => false)).toBe(1)
    const own = (_x: number, y: number, z: number) => z < 2 && y < 5
    expect(clearBoom(focus, eye, own)).toBe(1)
  })
})
