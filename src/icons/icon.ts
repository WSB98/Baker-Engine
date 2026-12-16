/**
 * Icons as SVG path data. Every icon in Baker's set (game-icons.net, see `authors.ts`) is one filled
 * path on a 512-unit square, so an icon is just its path string: recolored by CSS through
 * `currentColor`, crisp at any size, no image requests. A game keeps only the icons it uses, extracted
 * by `tools/icons.ts` into an `IconSet` of its own; the full set never ships.
 */

/** Every icon is drawn on this square grid. */
export const ICON_GRID = 512
export const ICON_VIEWBOX = `0 0 ${ICON_GRID} ${ICON_GRID}`

/** An icon's name: its author's folder and its file name, as on game-icons.net (`lorc/crown`). */
export type IconId = `${string}/${string}`

/** Icons by id, each its path data. A game's extract is one; the unpacked full set is another. */
export type IconSet<Id extends IconId = IconId> = Readonly<Record<Id, string>>

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/
// Commands, digits, exponents, signs, separators: nothing that could close an attribute or open a tag.
const PATH = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\- ]+$/

export const isIconId = (s: string): s is IconId => ID.test(s)
export const isPathData = (d: string): boolean => PATH.test(d)

/** The path data for `id`. A missing icon is a build mistake (an id not extracted), so it throws. */
export function iconPath<Id extends IconId>(set: IconSet<Id>, id: Id): string {
  const d = set[id] as string | undefined
  if (d === undefined) throw new Error(`icons: '${id}' is not in this set (extract it with tools/icons.ts)`)
  return d
}

export interface IconOptions {
  /** Width and height, any CSS length. Default `1em`, so an icon sizes with the text beside it. */
  readonly size?: string
  /** The accessible name. Without one the icon is decoration and hidden from screen readers. */
  readonly label?: string
  readonly className?: string
}

const escapeAttribute = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * An icon as an SVG element's markup. The path itself carries `fill="currentColor"` and
 * `stroke="none"`, so a page's own rules for its `svg` elements (a stroked icon family's
 * `fill: none`) can't blank or outline it: recolor it with CSS `color`. Throws on anything but path data.
 */
export function iconSvg(d: string, options: IconOptions = {}): string {
  if (!isPathData(d)) throw new Error('icons: not SVG path data')
  const size = escapeAttribute(options.size ?? '1em')
  const a11y = options.label === undefined ? ' aria-hidden="true"' : ` role="img" aria-label="${escapeAttribute(options.label)}"`
  const className = options.className === undefined ? '' : ` class="${escapeAttribute(options.className)}"`
  const attributes = ` viewBox="${ICON_VIEWBOX}" width="${size}" height="${size}"${a11y}${className}`
  return `<svg xmlns="http://www.w3.org/2000/svg"${attributes}><path fill="currentColor" stroke="none" d="${d}"/></svg>`
}
