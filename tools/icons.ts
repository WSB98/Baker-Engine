/**
 * Baker's icon set: rebuild it from a download, check it, search it, and extract a game's icons.
 *
 *   node tools/icons.ts pack <folder>       rebuild src/icons/game-icons.pack.gz from a game-icons.net download
 *   node tools/icons.ts verify <folder>     prove the pack holds every downloaded path byte for byte
 *   node tools/icons.ts find <words...>     ids matching every word, with what each costs
 *   node tools/icons.ts extract <files...> --out <file.ts> [--check]
 *                                           write the icons quoted in <files> as a game's own module
 *
 * <folder> is the download's `icons/ffffff/transparent/1x1/` (one folder per author, one SVG per icon).
 * A game runs extract from its own folder through `node node_modules/baker-engine/tools/icons.ts`.
 * See docs/modules/icons.md.
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import { ICON_AUTHORS, ICON_SOURCE, LEFT_OUT, LICENSE_URLS, creditsOf } from '../src/icons/authors.ts'
import type { IconId } from '../src/icons/icon.ts'
import { findIcons, idsIn, packIcons, pathOfSvg, unpackIcons } from '../src/icons/pack.ts'

const PACK = resolve(import.meta.dirname, '../src/icons/game-icons.pack.gz')

const readPack = (): Map<IconId, string> => unpackIcons(gunzipSync(readFileSync(PACK)).toString('utf8'))

const gzipBytes = (text: string): number => gzipSync(text, { level: 9 }).length

/** Every icon in a download folder, by id, with the folders the set leaves out counted apart. */
function readDownload(folder: string): { icons: Map<string, string>; leftOut: number } {
  if (!existsSync(folder)) throw new Error(`no folder at ${folder}`)
  const icons = new Map<string, string>()
  let leftOut = 0
  for (const author of readdirSync(folder).sort()) {
    const dir = join(folder, author)
    if (!statSync(dir).isDirectory()) continue
    const files = readdirSync(dir).filter((f) => f.endsWith('.svg'))
    if (author in LEFT_OUT) {
      leftOut += files.length
      continue
    }
    if (!ICON_AUTHORS[author]) throw new Error(`author '${author}' has no license on record: read the download's license.txt and add them to src/icons/authors.ts (or LEFT_OUT)`)
    for (const file of files) {
      const id = `${author}/${file.slice(0, -4)}`
      try {
        icons.set(id, pathOfSvg(readFileSync(join(dir, file), 'utf8')))
      } catch (e) {
        throw new Error(`${id}: ${(e as Error).message}`)
      }
    }
  }
  return { icons, leftOut }
}

function pack(folder: string): void {
  const { icons, leftOut } = readDownload(folder)
  const text = packIcons(icons)
  const gz = gzipSync(text, { level: 9 })
  writeFileSync(PACK, gz)
  // Read back what was written: the pack is only good if it unpacks to exactly the download.
  const back = readPack()
  for (const [id, d] of icons) if (back.get(id as IconId) !== d) throw new Error(`${id}: changed in the pack`)
  console.log(`packed ${icons.size} icons (${leftOut} left out: ${Object.keys(LEFT_OUT).join(', ')}) to ${relative(process.cwd(), PACK)}`)
  console.log(`  ${text.length.toLocaleString()} bytes of text, ${gz.length.toLocaleString()} gzipped`)
}

function verify(folder: string): void {
  const { icons } = readDownload(folder)
  const packed = readPack()
  const differ = [...icons].filter(([id, d]) => packed.get(id as IconId) !== d).map(([id]) => id)
  const extra = [...packed.keys()].filter((id) => !icons.has(id))
  console.log(`${icons.size} icons in the download, ${packed.size} in the pack: ${differ.length} differ or are missing, ${extra.length} extra`)
  for (const id of [...differ, ...extra].slice(0, 20)) console.log(`  ${id}`)
  if (differ.length || extra.length) process.exitCode = 1
}

function find(words: string[]): void {
  const packed = readPack()
  const hits = findIcons(packed.keys(), words.join(' '))
  for (const id of hits.slice(0, 200)) {
    const d = packed.get(id)!
    console.log(`${id.padEnd(48)} ${String(d.length).padStart(6)} bytes, ${String(gzipBytes(d)).padStart(5)} gzipped`)
  }
  console.log(hits.length > 200 ? `${hits.length} matches, first 200 shown` : `${hits.length} matches`)
}

function extract(sources: string[], out: string, check: boolean): void {
  const packed = readPack()
  const authors = new Set(Object.keys(ICON_AUTHORS))
  const ids = [...new Set(sources.flatMap((file) => idsIn(readFileSync(file, 'utf8'), authors)))].sort()
  const missing = ids.filter((id) => !packed.has(id))
  if (missing.length) throw new Error(`not in the set: ${missing.join(', ')} (search with: node tools/icons.ts find <words>)`)
  if (ids.length === 0) throw new Error(`no icon ids quoted in ${sources.join(', ')}`)

  const credits = creditsOf(ids)
  const licenses = [...new Set(credits.map((c) => c.license))].sort()
  const rows = ids.map((id) => {
    const d = packed.get(id)!
    return `  /** ${d.length.toLocaleString('en-US')} bytes, ${gzipBytes(d)} gzipped alone */\n  '${id}': '${d}',`
  })
  const from = sources.map((s) => relative(process.cwd(), s).replaceAll('\\', '/')).join(', ')
  const text = `/**
 * Icons from ${ICON_SOURCE}, extracted from Baker Engine's set (baker-engine/icons) by its
 * tools/icons.ts, from the ids quoted in ${from}. Don't edit by hand: run the extract again.
 * Licenses: ${licenses.map((l) => `${l} (${LICENSE_URLS[l]})`).join(', ')}. Credit every author below.
 */

import type { IconSet } from 'baker-engine/icons'

export const ICONS = {
${rows.join('\n')}
} as const satisfies IconSet

export type IconName = keyof typeof ICONS

/** Every author of these icons, as the credits must name them (CC BY 3.0). */
export const ICON_CREDITS = [
${credits.map((c) => `  { name: '${c.name}', ${c.url ? `url: '${c.url}', ` : ''}license: '${c.license}' },`).join('\n')}
] as const
`
  const current = existsSync(out) ? readFileSync(out, 'utf8').replaceAll('\r\n', '\n') : ''
  const total = ids.reduce((sum, id) => sum + packed.get(id)!.length, 0)
  const summary = `${ids.length} icons, ${total.toLocaleString('en-US')} bytes of path data, ${gzipBytes(text).toLocaleString('en-US')} gzipped as one file; authors ${credits.map((c) => c.name).join(', ')}`
  if (check) {
    if (current !== text) {
      console.error(`${relative(process.cwd(), out)} is out of date with its sources: run the extract again`)
      process.exitCode = 1
    } else console.log(`${relative(process.cwd(), out)} is current: ${summary}`)
    return
  }
  writeFileSync(out, text)
  console.log(`wrote ${relative(process.cwd(), out)}: ${summary}`)
  for (const id of ids) {
    const d = packed.get(id)!
    console.log(`  ${id.padEnd(44)} ${String(d.length).padStart(6)} bytes, ${String(gzipBytes(d)).padStart(5)} gzipped alone`)
  }
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' }, check: { type: 'boolean', default: false } },
})
const [command, ...rest] = positionals
switch (command) {
  case 'pack':
  case 'verify':
    if (rest.length !== 1) throw new Error(`usage: node tools/icons.ts ${command} <folder>`)
    ;(command === 'pack' ? pack : verify)(resolve(rest[0]!))
    break
  case 'find':
    find(rest)
    break
  case 'extract':
    if (!values.out || rest.length === 0) throw new Error('usage: node tools/icons.ts extract <files...> --out <file.ts> [--check]')
    extract(rest.map((f) => resolve(f)), resolve(values.out), values.check)
    break
  default:
    console.log(readFileSync(import.meta.filename, 'utf8').split('*/')[0])
    if (command !== undefined) process.exitCode = 1
}
