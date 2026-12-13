import { LinearSRGBColorSpace, NeutralToneMapping, NoToneMapping, SRGBColorSpace } from 'three'
import { describe, expect, test } from 'vitest'
import { mergePost, POST_DEFAULTS, postSize } from '../src/render'
import { finishDefines } from '../src/render/post'

describe('finishDefines', () => {
  // The composite draws into a target, where three neither tone maps nor encodes; it does both itself
  // to match what the renderer would have done on the canvas.
  test('follows the renderer: its tone mapping function and sRGB output', () => {
    expect(finishDefines({ toneMapping: NeutralToneMapping, outputColorSpace: SRGBColorSpace })).toEqual({ POST_TONE_MAPPING: 'NeutralToneMapping', POST_SRGB: '' })
  })

  test('no tone mapping and linear output add nothing', () => {
    expect(finishDefines({ toneMapping: NoToneMapping, outputColorSpace: LinearSRGBColorSpace })).toEqual({})
  })
})

describe('postSize', () => {
  test('0 or no rows renders native', () => {
    expect(postSize(1400, 820, 0)).toEqual({ width: 1400, height: 820, scale: 1 })
    expect(postSize(1400, 820, Number.NaN)).toEqual({ width: 1400, height: 820, scale: 1 })
  })

  test('asking for more rows than the buffer has renders native, never upscaled past 1', () => {
    expect(postSize(640, 360, 720)).toEqual({ width: 640, height: 360, scale: 1 })
  })

  test('a whole scale: every pixel the same square, the width following the aspect', () => {
    expect(postSize(1920, 1080, 360)).toEqual({ width: 640, height: 360, scale: 3 })
    expect(postSize(2560, 1440, 360)).toEqual({ width: 640, height: 360, scale: 4 })
  })

  test('the nearest whole scale, rounding the target up so the canvas is covered', () => {
    // 820 / 360 is 2.28: scale 2, so 410 rows, and 1401 columns round up to 701.
    expect(postSize(1401, 820, 360)).toEqual({ width: 701, height: 410, scale: 2 })
    const { width, height, scale } = postSize(1366, 768, 300)
    expect(scale).toBe(3)
    expect(width * scale).toBeGreaterThanOrEqual(1366)
    expect(height * scale).toBeGreaterThanOrEqual(768)
    expect((width - 1) * scale).toBeLessThan(1366)
  })
})

describe('mergePost', () => {
  test('options laid over settings; the rest keep their values', () => {
    const a = mergePost(POST_DEFAULTS, { height: 360, posterize: 8 })
    expect(a).toEqual({ ...POST_DEFAULTS, height: 360, posterize: 8 })
    const b = mergePost(a, { dither: 0.5 })
    expect(b).toEqual({ ...a, dither: 0.5 })
  })

  test('null turns fog off; a field left out leaves it on', () => {
    const fog = { color: [0.6, 0.03, 240], near: 5, far: 60 } as const
    const on = mergePost(POST_DEFAULTS, { fog })
    expect(on.fog).toBe(fog)
    expect(mergePost(on, { grain: 0.2 }).fog).toBe(fog)
    expect(mergePost(on, { fog: null }).fog).toBeNull()
  })

  test('never mutates what it was given', () => {
    const before = { ...POST_DEFAULTS }
    mergePost(POST_DEFAULTS, { outline: 1 })
    expect(POST_DEFAULTS).toEqual(before)
  })
})
