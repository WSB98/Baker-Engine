import type { IconId } from './icon'

/**
 * The packed form of the whole set: one line per icon, `author/name`, a tab, its path data exactly as
 * the download has it, sorted by id, after a header line. `tools/icons.ts` gzips it to
 * `game-icons.pack.gz`; gzip is the compression because Node and every browser
 * (`DecompressionStream`) read it with nothing added. Pure, and only type imports, so the Node tool
 * loads this file directly.
 */

export const PACK_HEADER = 'baker-icons 1'

// Repeated from icon.ts rather than imported: this file must load in Node with no runtime imports.
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/
const PATH = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\- ]+$/

/** The packed text for `icons`. Throws on an id or path the unpacker would refuse, so a pack always reads back. */
export function packIcons(icons: Iterable<readonly [string, string]>): string {
  const rows = [...icons].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  for (const [id, d] of rows) {
    if (!ID.test(id)) throw new Error(`icons: bad id '${id}'`)
    if (!PATH.test(d)) throw new Error(`icons: '${id}' is not plain path data`)
  }
  return `${PACK_HEADER}\n${rows.map(([id, d]) => `${id}\t${d}`).join('\n')}\n`
}

/** The icons in packed text, by id. Validates every line: the text is a file on disk or fetched. */
export function unpackIcons(text: string): Map<IconId, string> {
  const lines = text.split('\n')
  if (lines[0] !== PACK_HEADER) throw new Error(`icons: not a pack (expected '${PACK_HEADER}')`)
  const icons = new Map<IconId, string>()
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!
    if (line === '') continue
    const tab = line.indexOf('\t')
    const id = line.slice(0, tab)
    const d = line.slice(tab + 1)
    if (tab < 0 || !ID.test(id) || !PATH.test(d)) throw new Error(`icons: bad pack line ${i + 1}`)
    if (icons.has(id as IconId)) throw new Error(`icons: '${id}' twice in the pack`)
    icons.set(id as IconId, d)
  }
  return icons
}

/**
 * The path data of one downloaded icon file. Every game-icons.net SVG is a 512 square holding one
 * path; anything else (a second path, a transform, another grid) would not survive being reduced to
 * a path string, so it throws rather than packing something that draws differently.
 */
export function pathOfSvg(svg: string): string {
  if (!/viewBox="0 0 512 512"/.test(svg)) throw new Error('icons: not on the 512 grid')
  const elements = [...svg.matchAll(/<([a-zA-Z][\w:-]*)/g)].map((m) => m[1])
  if (elements.some((e) => e !== 'svg' && e !== 'path')) throw new Error(`icons: holds more than paths (${elements.join(', ')})`)
  const paths = [...svg.matchAll(/<path\b([^>]*)>/g)]
  if (paths.length !== 1) throw new Error(`icons: ${paths.length} paths, expected 1`)
  const attributes = paths[0]![1]!
  if (/\btransform=/.test(attributes)) throw new Error('icons: a transformed path')
  const d = /\sd="([^"]+)"/.exec(attributes)?.[1]
  if (!d) throw new Error('icons: a path with no data')
  return d
}

/** Ids matching every word of `query` (in any order, anywhere in `author/name`), in the order given. */
export function findIcons(ids: Iterable<IconId>, query: string): IconId[] {
  const words = query.toLowerCase().split(/[\s/]+/).filter(Boolean)
  return [...ids].filter((id) => words.every((w) => id.includes(w)))
}

/**
 * Every quoted icon id in `text` (`'lorc/crown'` or `"lorc/crown"`) whose author is in `authors`, each
 * once, sorted. How `tools/icons.ts extract` reads a game's picks from its own table, with no import:
 * the table may then import the extract it is the source of.
 */
export function idsIn(text: string, authors: ReadonlySet<string>): IconId[] {
  const found = new Set<IconId>()
  for (const m of text.matchAll(/['"`]([a-z0-9-]+\/[a-z0-9-]+)['"`]/g)) {
    const id = m[1]!
    if (ID.test(id) && authors.has(id.slice(0, id.indexOf('/')))) found.add(id as IconId)
  }
  return [...found].sort()
}
