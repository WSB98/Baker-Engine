import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { describe, expect, test } from 'vitest'

/**
 * Enforces the layer rules in docs/ARCHITECTURE.md: imports only flow down the stack, the pure
 * layers import no packages, and nothing pure reads ambient time or randomness. A new layer is a
 * row in these tables, decided in ARCHITECTURE.md first.
 */
const SRC = resolve(import.meta.dirname, '../src')
const LAYERS = ['kernel', 'math', 'pixel', 'runtime', 'render', 'audio', 'input', 'nav', 'physics', 'play', 'art', 'world', 'scenes', 'fx', 'terrain', 'icons'] as const
type Layer = (typeof LAYERS)[number]

/** Which layers each layer may import, itself included. */
const ALLOWED: Record<Layer, readonly Layer[]> = {
  kernel: ['kernel'],
  math: ['math'],
  pixel: ['pixel', 'math'],
  runtime: ['runtime', 'math'],
  render: ['render', 'runtime', 'math'],
  audio: ['audio', 'runtime', 'math'],
  input: ['input', 'runtime', 'math'],
  nav: ['nav', 'math'],
  physics: ['physics', 'math'],
  // Interaction between actors: reactions, effects, items, throws, strikes, spawners, events (2026-12-17).
  play: ['play', 'physics', 'nav', 'math'],
  art: ['art', 'nav', 'math'],
  world: ['world', 'art', 'nav', 'physics', 'render', 'runtime', 'math', 'kernel'],
  scenes: ['scenes', 'world', 'art', 'nav', 'physics', 'render', 'runtime', 'math', 'kernel'],
  fx: ['fx', 'render', 'runtime', 'math'],
  // Heightfield land: pure, its own noise and fields, so a game's land is the same in any host.
  terrain: ['terrain'],
  // Icons as path data: pure but for `lit.ts`, the Lit templates, its own subpath.
  icons: ['icons'],
}

/** Which packages each layer may import. Pure layers import none. */
const PACKAGES: Record<Layer, readonly string[]> = {
  kernel: [],
  math: [],
  pixel: [],
  runtime: ['lit'],
  render: ['three'],
  audio: [],
  input: [],
  nav: [],
  physics: [],
  play: [],
  art: ['three'],
  world: ['three'],
  scenes: ['three'],
  fx: ['three'],
  terrain: [],
  icons: ['lit'],
}

const PURE: readonly Layer[] = ['kernel', 'math', 'pixel', 'nav', 'physics', 'play', 'terrain', 'icons']

/** `import x from`, `export ... from`, dynamic `import()`, and side-effect `import 'x'`. */
const IMPORT = /^\s*(import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  )

const layerOf = (path: string): Layer | null => {
  const top = relative(SRC, path).split(sep)[0]
  return (LAYERS as readonly string[]).includes(top ?? '') ? (top as Layer) : null
}

const packageOf = (spec: string): string => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!)

describe('architecture', () => {
  const sources = files(SRC)

  test('every source file belongs to a layer', () => {
    expect(sources.filter((f) => !layerOf(f)).map((f) => relative(SRC, f))).toEqual([])
  })

  test('imports only flow down the layer stack', () => {
    const violations: string[] = []
    for (const file of sources) {
      const from = layerOf(file)!
      for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
        const spec = m[3] ?? m[4] ?? m[5]
        if (!spec) continue
        if (!spec.startsWith('.')) {
          if (!PACKAGES[from].includes(packageOf(spec))) violations.push(`${relative(SRC, file)} imports package '${spec}'`)
          continue
        }
        const to = layerOf(resolve(dirname(file), spec))
        if (!to) violations.push(`${relative(SRC, file)} imports outside src: '${spec}'`)
        else if (!ALLOWED[from].includes(to)) violations.push(`${relative(SRC, file)} -> ${to}`)
      }
    }
    expect(violations).toEqual([])
  })

  test('pure layers never read ambient randomness or time', () => {
    const banned = /\bMath\.random\b|\bDate\b|\bperformance\.|\bsetTimeout\b|\bsetInterval\b|\bcrypto\./
    const offenders = sources
      .filter((f) => PURE.includes(layerOf(f)!))
      .filter((f) => banned.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f))
    expect(offenders).toEqual([])
  })
})
