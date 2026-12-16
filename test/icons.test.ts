import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import {
  ICON_AUTHORS, LEFT_OUT, PACK_HEADER, creditLine, creditsOf, findIcons, iconPath, iconSvg, idsIn, packIcons, pathOfSvg, unpackIcons,
  type IconId,
} from '../src/icons'

const ROOT = resolve(import.meta.dirname, '..')
/** Byte copies of downloaded SVGs: a relative first move (`m`), a CC0 author, and a folder the set leaves out. */
const FIXTURES = join(ROOT, 'test/fixtures/icons')
const PACK = join(ROOT, 'src/icons/game-icons.pack.gz')

const fixtures = readdirSync(FIXTURES).flatMap((author) =>
  readdirSync(join(FIXTURES, author)).map((file) => ({ id: `${author}/${file.slice(0, -4)}` as IconId, svg: readFileSync(join(FIXTURES, author, file), 'utf8') })),
)
const packed = unpackIcons(gunzipSync(readFileSync(PACK)).toString('utf8'))

describe('the packed set', () => {
  test('round-trips the downloaded paths exactly', () => {
    const paths = fixtures.map(({ id, svg }) => [id, pathOfSvg(svg)] as const)
    expect([...unpackIcons(packIcons(paths))]).toEqual([...paths].sort(([a], [b]) => (a < b ? -1 : 1)))
  })

  test('the shipped pack holds each downloaded path byte for byte, and nothing from a left-out folder', () => {
    for (const { id, svg } of fixtures) {
      if (id.split('/')[0]! in LEFT_OUT) expect(packed.has(id)).toBe(false)
      else expect(packed.get(id)).toBe(pathOfSvg(svg))
    }
  })

  test('holds the whole download but the left-out folder, every author with a license on record', () => {
    expect(packed.size).toBe(4168)
    const authors = new Set([...packed.keys()].map((id) => id.split('/')[0]!))
    expect([...authors].filter((a) => !ICON_AUTHORS[a])).toEqual([])
    expect(authors.has('various-artists')).toBe(false)
  })

  test('refuses what it could not read back', () => {
    expect(() => packIcons([['Lorc/Crown', 'M0 0z']])).toThrow(/bad id/)
    expect(() => packIcons([['lorc/crown', 'M0 0z"/><script>']])).toThrow(/path data/)
    expect(() => unpackIcons('not a pack\n')).toThrow(/not a pack/)
    expect(() => unpackIcons(`${PACK_HEADER}\nlorc/crown M0 0z\n`)).toThrow(/line 2/)
    expect(() => unpackIcons(`${PACK_HEADER}\nlorc/a\tM0 0z\nlorc/a\tM1 1z\n`)).toThrow(/twice/)
  })

  test('reads only one-path icons on the 512 grid', () => {
    expect(() => pathOfSvg('<svg viewBox="0 0 24 24"><path d="M0 0z"/></svg>')).toThrow(/512/)
    expect(() => pathOfSvg('<svg viewBox="0 0 512 512"><path d="M0 0z"/><path d="M1 1z"/></svg>')).toThrow(/2 paths/)
    expect(() => pathOfSvg('<svg viewBox="0 0 512 512"><g><path d="M0 0z"/></g></svg>')).toThrow(/more than paths/)
  })
})

describe('using icons', () => {
  const set = { 'lorc/crown': packed.get('lorc/crown')! }

  test('by id, as path data or markup', () => {
    expect(iconPath(set, 'lorc/crown')).toBe(set['lorc/crown'])
    expect(() => iconPath<IconId>(set, 'lorc/moon')).toThrow(/not in this set/)
    const svg = iconSvg(set['lorc/crown'], { size: '24px', label: 'A "crown"' })
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 512 512" width="24px" height="24px" role="img" aria-label="A &quot;crown&quot;"><path fill="currentColor" stroke="none" d="m408/)
    expect(iconSvg('M0 0z')).toContain('aria-hidden="true"')
    expect(() => iconSvg('M0 0z"/><script>')).toThrow(/path data/)
  })

  test('search matches every word anywhere in the id', () => {
    expect(findIcons(packed.keys(), 'lorc crown')).toContain('lorc/crown')
    expect(findIcons(packed.keys(), 'crown lorc').every((id) => id.startsWith('lorc/') && id.includes('crown'))).toBe(true)
  })

  test('credits name each author once, with their license', () => {
    expect(creditsOf(['lorc/crown', 'lorc/moon', 'zeromancer/heart-plus']).map((a) => a.name)).toEqual(['Lorc', 'Zeromancer'])
    expect(creditLine(['delapouite/3d-hammer', 'lorc/crown', 'zeromancer/heart-plus'])).toBe(
      'Icons made by Delapouite, Lorc and Zeromancer, from https://game-icons.net, under CC BY 3.0 and CC0 1.0.',
    )
    expect(() => creditsOf(['nobody/thing'])).toThrow(/no license/)
  })

  test('a game picks icons by quoting their ids', () => {
    const authors = new Set(Object.keys(ICON_AUTHORS))
    const text = `const PICKS = { gold: 'lorc/crown', wood: "delapouite/3d-hammer" }\nimport x from 'baker-engine/icons'\n// lorc/unquoted`
    expect(idsIn(text, authors)).toEqual(['delapouite/3d-hammer', 'lorc/crown'])
  })
})

describe('tools/icons.ts extract', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [join(ROOT, 'tools/icons.ts'), ...args], { encoding: 'utf8' })

  test('writes only the quoted icons with their credits, and --check sees it current', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baker-icons-'))
    try {
      const picks = join(dir, 'picks.ts')
      const out = join(dir, 'icons.gen.ts')
      writeFileSync(picks, `export const PICKS = { crown: 'lorc/crown', heart: 'zeromancer/heart-minus' } as const\n`)
      const wrote = run('extract', picks, '--out', out)
      expect(wrote.status, wrote.stderr).toBe(0)
      const text = readFileSync(out, 'utf8')
      expect(text).toContain(`'lorc/crown': '${packed.get('lorc/crown')}'`)
      expect(text).toContain(`'zeromancer/heart-minus': '${packed.get('zeromancer/heart-minus')}'`)
      expect(text.match(/^ {2}'[a-z0-9-]+\/[a-z0-9-]+': /gm)).toHaveLength(2)
      expect(text).toContain(`{ name: 'Lorc', url: 'http://lorcblog.blogspot.com', license: 'CC BY 3.0' }`)
      expect(run('extract', picks, '--out', out, '--check').status).toBe(0)
      writeFileSync(picks, `export const PICKS = { crown: 'lorc/crown' } as const\n`)
      expect(run('extract', picks, '--out', out, '--check').status).toBe(1)
      writeFileSync(picks, `export const PICKS = { crown: 'lorc/no-such-icon' } as const\n`)
      expect(run('extract', picks, '--out', out).stderr).toMatch(/not in the set: lorc\/no-such-icon/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
