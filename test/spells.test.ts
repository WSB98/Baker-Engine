import { describe, expect, test } from 'vitest'
import type { Mesh, Points } from 'three'
import { ELEMENTS, LOOKS, SHAPES, SpellEffects, type Spell } from '../src/fx'
import { moteFragment, PATTERN, SHEET_VERTEX, sheetFragment, STYLE } from '../src/fx/spells-glsl'

/** A stage stand-in: a clock the test sets, and the latest time it was asked to keep drawing until. */
function host(t = 0) {
  const h = { t, until: -Infinity, now: () => h.t, wake: (until = 0) => void (h.until = Math.max(h.until, until)), uniforms: { uTime: { value: 0 } } }
  return h
}

const ground = { x: 0, y: 0.2, z: 0 }
const spellOf = (over: Partial<Spell> = {}): Spell => ({ element: 'fire', shape: 'burst', from: { x: -1, y: 0.2, z: 0 }, to: ground, size: 0.3, seed: 7, ...over })
const arrays = (kit: SpellEffects) =>
  (kit.object.children as (Mesh | Points)[]).flatMap((m) => Object.entries(m.geometry.attributes).filter(([name]) => name !== 'position').map(([, a]) => Array.from(a.array as Float32Array)))

describe('spell effects', () => {
  test('every element in every shape casts, holds pieces while live, and ends after it starts', () => {
    const h = host(10)
    const kit = new SpellEffects(h, { metre: 0.055, lift: 0.06 })
    for (const element of ELEMENTS) {
      for (const shape of SHAPES) {
        const end = kit.cast(spellOf({ element, shape, seed: ELEMENTS.indexOf(element) * 10 + SHAPES.indexOf(shape) }))
        expect(end, `${element} ${shape}`).toBeGreaterThan(10.2)
        expect(end, `${element} ${shape}`).toBeLessThan(20)
      }
    }
    const live = kit.counts
    expect(live.casts).toBe(ELEMENTS.length * SHAPES.length)
    expect(live.sheets).toBeGreaterThan(live.casts)
    expect(live.motes).toBeGreaterThan(live.casts * 10)
    expect(live.sheets).toBeLessThanOrEqual(kit.capacity.sheets)
    // The stage is kept drawing until the last piece ends.
    expect(h.until).toBeGreaterThan(14)
  })

  test('the same seed draws the same effect, piece for piece; another seed another', () => {
    const a = new SpellEffects(host(), { metre: 0.055 })
    const b = new SpellEffects(host(), { metre: 0.055 })
    const c = new SpellEffects(host(), { metre: 0.055 })
    for (const shape of SHAPES) {
      a.cast(spellOf({ shape, seed: 3 }), 1)
      b.cast(spellOf({ shape, seed: 3 }), 1)
      c.cast(spellOf({ shape, seed: 4 }), 1)
    }
    expect(arrays(a)).toEqual(arrays(b))
    expect(arrays(a)).not.toEqual(arrays(c))
  })

  test('two draws for every live effect, none until something is cast', () => {
    const kit = new SpellEffects(host())
    expect(kit.object.children).toHaveLength(2)
    expect(kit.object.children.every((m) => !m.visible)).toBe(true)
    kit.cast(spellOf())
    expect(kit.object.children.every((m) => m.visible)).toBe(true)
  })

  test('a fireball is a bolt, then a burst where it lands, and its flash lights round it warm', () => {
    const h = host(0)
    const kit = new SpellEffects(h, { metre: 0.055, lift: 0.06 })
    const end = kit.cast(spellOf({ shape: 'bolt', from: { x: -1, y: 0.2, z: 0 }, to: ground, impact: 0.34 }), 0)
    // Nothing on the ground yet as it flies; then the burst throws its light.
    const flying = kit.flashes(0.1)
    const burst = kit.flashes(0.5)
    expect(burst.length).toBeGreaterThan(0)
    const brightest = burst[0]!
    expect(Math.hypot(brightest.x - ground.x, brightest.z - ground.z)).toBeLessThan(0.05)
    expect(brightest.r).toBeGreaterThan(brightest.b * 3)
    expect(brightest.reach).toBeGreaterThan(0.5)
    expect(brightest.r).toBeGreaterThan(Math.max(0, ...flying.map((f) => f.r)))
    // Gone by the end.
    expect(kit.flashes(end + 0.01)).toHaveLength(0)
  })

  test('flashes come strongest first, at most as many as asked', () => {
    const kit = new SpellEffects(host(), { metre: 0.055 })
    kit.cast(spellOf({ element: 'poison', seed: 1 }), 0)
    kit.cast(spellOf({ element: 'fire', seed: 2, to: { x: 3, y: 0.2, z: 0 } }), 0)
    kit.cast(spellOf({ element: 'radiant', seed: 3, to: { x: 6, y: 0.2, z: 0 } }), 0)
    const lights = kit.flashes(0.08, 2)
    expect(lights).toHaveLength(2)
    const strength = (f: { r: number; g: number; b: number }) => f.r + f.g + f.b
    expect(strength(lights[0]!)).toBeGreaterThanOrEqual(strength(lights[1]!))
  })

  test('the pools wrap: more casts than room overwrite the oldest, never throw', () => {
    const kit = new SpellEffects(host(), { sheets: 64, motes: 256 })
    for (let k = 0; k < 200; k++) kit.cast(spellOf({ shape: SHAPES[k % SHAPES.length]!, seed: k }), 0)
    expect(arrays(kit).every((a) => a.every(Number.isFinite))).toBe(true)
    expect(kit.counts.sheets).toBe(64)
    expect(kit.counts.motes).toBe(256)
  })

  test('a scene that is never idle forgets the casts that have ended', () => {
    const h = host(0)
    const kit = new SpellEffects(h)
    for (let k = 0; k < 500; k++) {
      h.t = k
      kit.cast(spellOf({ seed: k }))
    }
    // Only the casts still running are kept: a burst lasts a few seconds.
    expect((kit as unknown as { casts: unknown[] }).casts.length).toBeLessThan(10)
    expect(kit.counts.casts).toBeGreaterThan(0)
  })

  test('every element reads as itself: its own colours, and gentle ones throw no shockwave', () => {
    const cores = new Set(ELEMENTS.map((e) => `${LOOKS[e].core}${LOOKS[e].mid}${LOOKS[e].edge}`))
    expect(cores.size).toBe(ELEMENTS.length)
    expect(LOOKS.healing.gentle && LOOKS.healing.shock === 0 && LOOKS.ward.shock === 0).toBe(true)
    expect(LOOKS.fire.light[0]).toBeGreaterThan(LOOKS.fire.light[2])
    expect(LOOKS.cold.light[2]).toBeGreaterThan(LOOKS.cold.light[0])
  })

  test('the shaders draw every pattern and every style the kit names', () => {
    const sheet = sheetFragment(ELEMENTS.length)
    for (const n of Object.values(PATTERN).slice(0, -1)) expect(sheet).toContain(`pat == ${n}`)
    const mote = moteFragment(ELEMENTS.length)
    for (const n of Object.values(STYLE).slice(0, -1)) expect(mote).toContain(`${n}`)
    expect(SHEET_VERTEX).toContain('uFloor')
    expect(new Set(Object.values(PATTERN)).size).toBe(Object.keys(PATTERN).length)
  })
})
