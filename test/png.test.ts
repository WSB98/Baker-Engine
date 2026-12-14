import { describe, expect, test } from 'vitest'
import { deflateSync } from 'node:zlib'
import { compareImages, readPng, writePng, type Image } from '../tools/png'

/** A small image with a gradient, a hard edge and some transparency: every row filter gets work. */
function sample(width = 13, height = 7): Image {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      data.set([(x * 19) & 255, (y * 37) & 255, x > 6 ? 250 : 3, 255 - y * 20], i)
    }
  return { width, height, data }
}

describe('png', () => {
  test('what it writes it reads back exactly', () => {
    const image = sample()
    const back = readPng(writePng(image))
    expect(back.width).toBe(image.width)
    expect(back.height).toBe(image.height)
    expect(back.data).toEqual(image.data)
  })

  test('reads RGB rows under every filter (up, average, Paeth), as other tools write them', () => {
    // Two pixels a row, three rows, RGB, filters 2, 3 and 4 by hand.
    const width = 2
    const rgb = [
      [10, 20, 30, 40, 50, 60],
      [11, 22, 33, 44, 55, 66],
      [200, 100, 0, 5, 250, 128],
    ]
    const stride = width * 3
    const raw = new Uint8Array(3 * (stride + 1))
    const filters = [2, 3, 4]
    for (let y = 0; y < 3; y++) {
      raw[y * (stride + 1)] = filters[y]!
      for (let x = 0; x < stride; x++) {
        const left = x >= 3 ? rgb[y]![x - 3]! : 0
        const up = y > 0 ? rgb[y - 1]![x]! : 0
        const corner = x >= 3 && y > 0 ? rgb[y - 1]![x - 3]! : 0
        const guess = left + up - corner
        const paeth = Math.abs(guess - left) <= Math.abs(guess - up) && Math.abs(guess - left) <= Math.abs(guess - corner) ? left : Math.abs(guess - up) <= Math.abs(guess - corner) ? up : corner
        const predicted = [up, (left + up) >> 1, paeth][y]!
        raw[y * (stride + 1) + 1 + x] = (rgb[y]![x]! - predicted) & 255
      }
    }
    // An RGBA file's signature and header (2 by 3) with its colour type set to 2, then the RGB rows. The
    // header's checksum is left stale: the reader trusts a file's checksums (Chrome's are sound).
    const header = Buffer.from(writePng({ width, height: 3, data: new Uint8Array(width * 3 * 4) })).subarray(0, 33)
    header[25] = 2
    const idat = deflateSync(raw)
    const chunk = (type: string, body: Uint8Array) => {
      const out = Buffer.alloc(12 + body.length)
      out.writeUInt32BE(body.length, 0)
      out.write(type, 4, 'latin1')
      Buffer.from(body).copy(out, 8)
      return out
    }
    const rebuilt = Buffer.concat([header, chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))])
    const image = readPng(rebuilt)
    expect(Array.from(image.data)).toEqual(rgb.flatMap((row) => [row[0], row[1], row[2], 255, row[3], row[4], row[5], 255]))
  })

  test('refuses what it cannot read, saying why', () => {
    expect(() => readPng(new Uint8Array([1, 2, 3]))).toThrow('not a PNG')
    const file = Buffer.from(writePng(sample()))
    file[24] = 16
    expect(() => readPng(file)).toThrow('depth 16')
  })

  test('compares: the same image differs nowhere, one changed pixel is one in the share', () => {
    const a = sample()
    expect(compareImages(a, a).differing).toBe(0)
    const changed = new Uint8Array(a.data)
    changed[4 * 10] = (changed[4 * 10]! + 128) & 255
    const b = { ...a, data: changed }
    const d = compareImages(a, b)
    expect(d.differing).toBe(1)
    expect(d.share).toBeCloseTo(1 / (a.width * a.height), 9)
    expect(d.worst).toBe(128)
    expect(Array.from(d.diff.data.subarray(40, 44))).toEqual([255, 0, 0, 255])
    // A difference under the threshold is leeway, not a change.
    expect(compareImages(a, b, 200).differing).toBe(0)
    expect(() => compareImages(a, sample(12, 7))).toThrow('sizes differ')
  })
})
