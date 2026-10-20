import { describe, expect, test } from 'vitest'
import { encodeRows, geometry, indexed } from '../src/pixel'

describe('pixel format', () => {
  const rows = ['..12', '.3', 'Z']

  test('glyphs decode to palette indices, 0 transparent', () => {
    const image = indexed(4, rows)
    expect(image.width).toBe(4)
    expect(image.height).toBe(3)
    expect(Array.from(image.data)).toEqual([0, 0, 1, 2, 0, 3, 0, 0, 61, 0, 0, 0])
  })

  test('encodeRows is the inverse, trimming trailing transparency', () => {
    expect(encodeRows(indexed(4, rows))).toEqual(rows)
  })

  test('authoring mistakes throw instead of shipping missing pixels', () => {
    expect(() => indexed(2, ['123'])).toThrow(/row 0 is 3 wide/)
    expect(() => indexed(3, ['1#'])).toThrow(/unknown glyph '#'/)
  })

  test('geometry gives the palette-key form older renderers read', () => {
    expect(geometry(indexed(2, ['1.']))).toEqual([['x-1', null]])
  })
})
