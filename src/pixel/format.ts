/**
 * The authoring format for hand-made pixel art: a frame is rows of glyph strings, one character
 * per pixel. '.' is transparent and any other glyph (1-9, a-z, A-Z) is a palette slot, so a sprite
 * reads as a picture in source, diffs line by line, and needs no image files.
 *
 * Geometry stays palette-free on purpose: one grid can wear many palettes (recolored buildings,
 * team colors, a flash), and layered sprites compose against a shared palette.
 */

/** Every usable glyph in authoring order; an editor hands them out as new palette slots. */
export const GLYPHS = '123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
const TRANSPARENT = '.'

/** Rows of palette keys (`x-<glyph>`), null where transparent: the format Spellbox's renderer draws. */
export type Geometry = (string | null)[][]

/**
 * A frame as palette indices, the form a GPU draws: 0 is transparent and glyph `GLYPHS[i]` is
 * index `i + 1`. A palette is then a list of colors in glyph order.
 */
export interface IndexedImage {
  readonly width: number
  readonly height: number
  /** Row-major, `width * height` entries. */
  readonly data: Uint8Array
}

/** The palette index of one glyph, or -1 if it is not a glyph. */
const indexOf = (glyph: string): number => (glyph === TRANSPARENT ? 0 : GLYPHS.indexOf(glyph) + 1 || -1)

/**
 * Decodes glyph rows into palette indices, `width` cells wide. Rows may omit trailing
 * transparency. Throws on an unknown glyph or an overlong row: both are authoring mistakes that
 * would otherwise ship as silently missing pixels.
 */
export function indexed(width: number, rows: readonly string[]): IndexedImage {
  const data = new Uint8Array(width * rows.length)
  rows.forEach((row, r) => {
    if (row.length > width) throw new Error(`pixels: row ${r} is ${row.length} wide, max ${width}: '${row}'`)
    for (let c = 0; c < row.length; c++) {
      const index = indexOf(row[c]!)
      if (index < 0) throw new Error(`pixels: unknown glyph '${row[c]}' at row ${r} col ${c}`)
      data[r * width + c] = index
    }
  })
  return { width, height: rows.length, data }
}

/** Inverse of `indexed`, for an editor's export. Trailing transparency is trimmed, so an empty row encodes as ''. */
export function encodeRows(image: IndexedImage): string[] {
  const out: string[] = []
  for (let r = 0; r < image.height; r++) {
    let s = ''
    for (let c = 0; c < image.width; c++) {
      const index = image.data[r * image.width + c]!
      s += index === 0 ? TRANSPARENT : GLYPHS[index - 1]
    }
    out.push(s.replace(/\.+$/, ''))
  }
  return out
}

/** Spellbox's runtime geometry from the same rows: palette keys `x-<glyph>`, for code not yet on indices. */
export function geometry(image: IndexedImage): Geometry {
  return Array.from({ length: image.height }, (_, r) =>
    Array.from(image.data.subarray(r * image.width, (r + 1) * image.width), (index) => (index === 0 ? null : `x-${GLYPHS[index - 1]}`)),
  )
}
