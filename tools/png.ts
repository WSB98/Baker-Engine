/**
 * PNG files read and written in Node with no dependency (its own `zlib`), and two images compared
 * pixel by pixel: what a visual regression check needs (a game's accepted screenshots against new
 * ones, `docs/modules/tools.md`).
 *
 * Reads what Chrome's screenshots and most tools write: 8 bits a channel, grey, grey and alpha, RGB or
 * RGBA, not interlaced. Writes RGBA. Anything else is refused with the reason, never misread.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib'

/** An image: RGBA, 8 bits a channel, rows top to bottom. */
export interface Image {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
/** Channels a pixel, by PNG colour type: grey, RGB, grey and alpha, RGBA. Palette (3) is refused. */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 }

export function readPng(bytes: Uint8Array): Image {
  if (bytes.length < 8 || SIGNATURE.some((b, i) => bytes[i] !== b)) throw new Error('not a PNG file')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let channels = 0
  const parts: Uint8Array[] = []
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const body = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      const [depth, colour, , , interlace] = body.subarray(8, 13)
      channels = CHANNELS[colour!] ?? 0
      if (depth !== 8 || !channels || interlace !== 0) throw new Error(`unsupported PNG: depth ${depth}, colour type ${colour}, interlace ${interlace}`)
    } else if (type === 'IDAT') parts.push(body)
    else if (type === 'IEND') break
    at += 12 + length
  }
  if (!width || !height) throw new Error('PNG has no header')
  const packed = inflateSync(Buffer.concat(parts))
  const stride = width * channels
  if (packed.length < height * (stride + 1)) throw new Error('PNG image data is short')
  // Undo each row's filter in place (the PNG spec, section 9), keeping the row above for the next.
  const rows = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)]!
    const from = y * (stride + 1) + 1
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const raw = packed[from + x]!
      const left = x >= channels ? rows[row + x - channels]! : 0
      const up = y > 0 ? rows[row - stride + x]! : 0
      const corner = x >= channels && y > 0 ? rows[row - stride + x - channels]! : 0
      rows[row + x] = (raw + predict(filter, left, up, corner)) & 255
    }
  }
  const data = new Uint8Array(width * height * 4)
  for (let p = 0; p < width * height; p++) {
    const s = p * channels
    const grey = channels < 3
    data[p * 4] = rows[s]!
    data[p * 4 + 1] = grey ? rows[s]! : rows[s + 1]!
    data[p * 4 + 2] = grey ? rows[s]! : rows[s + 2]!
    data[p * 4 + 3] = channels === 4 ? rows[s + 3]! : channels === 2 ? rows[s + 1]! : 255
  }
  return { width, height, data }
}

function predict(filter: number, left: number, up: number, corner: number): number {
  switch (filter) {
    case 0:
      return 0
    case 1:
      return left
    case 2:
      return up
    case 3:
      return (left + up) >> 1
    case 4: {
      // Paeth: whichever neighbour is nearest the gradient's guess.
      const guess = left + up - corner
      const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)]
      return a <= b && a <= c ? left : b <= c ? up : corner
    }
    default:
      throw new Error(`unknown PNG row filter ${filter}`)
  }
}

export function writePng(image: Image): Uint8Array {
  const { width, height, data } = image
  if (data.length !== width * height * 4) throw new Error(`image data is ${data.length} bytes, not ${width * height * 4}`)
  const stride = width * 4
  // Every row filtered by its left neighbour (filter 1): screenshots and diffs are mostly flat runs.
  const packed = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    packed[y * (stride + 1)] = 1
    for (let x = 0; x < stride; x++) packed[y * (stride + 1) + 1 + x] = (data[y * stride + x]! - (x >= 4 ? data[y * stride + x - 4]! : 0)) & 255
  }
  const header = new Uint8Array(13)
  const h = new DataView(header.buffer)
  h.setUint32(0, width)
  h.setUint32(4, height)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(packed)), chunk('IEND', new Uint8Array(0))])
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, body.length)
  out.set(Buffer.from(type, 'latin1'), 4)
  out.set(body, 8)
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)))
  return out
}

export interface Difference {
  /** Pixels whose largest channel difference is over the threshold, and their share of the image, 0 to 1. */
  readonly differing: number
  readonly share: number
  /** The largest channel difference anywhere, 0 to 255. */
  readonly worst: number
  /** The new image greyed and dimmed, with each differing pixel in red: where to look. */
  readonly diff: Image
}

/**
 * Compares two images of one size, pixel by pixel. A pixel differs when any channel is more than
 * `threshold` (0 to 255) apart: a little leeway for dithering and rounding between two drawings of
 * one scene.
 */
export function compareImages(before: Image, after: Image, threshold = 24): Difference {
  if (before.width !== after.width || before.height !== after.height) {
    throw new Error(`sizes differ: ${before.width}x${before.height} against ${after.width}x${after.height}`)
  }
  const pixels = after.width * after.height
  const diff = new Uint8Array(pixels * 4)
  let differing = 0
  let worst = 0
  for (let p = 0; p < pixels; p++) {
    const i = p * 4
    let most = 0
    for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(before.data[i + c]! - after.data[i + c]!))
    worst = Math.max(worst, most)
    if (most > threshold) {
      differing++
      diff.set([255, 0, 0, 255], i)
    } else {
      const grey = Math.round((0.2126 * after.data[i]! + 0.7152 * after.data[i + 1]! + 0.0722 * after.data[i + 2]!) * 0.35)
      diff.set([grey, grey, grey, 255], i)
    }
  }
  return { differing, share: differing / pixels, worst, diff: { width: after.width, height: after.height, data: diff } }
}
