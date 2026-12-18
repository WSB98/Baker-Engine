import type { Rgb } from '../art'
import { oklchToLinear, type Oklch } from '../math'
import { surfaceCode, type Surface } from '../render'

/**
 * What a thing built in code is made of: a colour and the `render` surface drawn over it (planks'
 * grain, timber's, none). The building kits (`kits.ts`) take a `Paint`, a material made ready for a
 * vertex: its linear colour and its surface code.
 *
 * The colours are low in chroma, so they sit in a muted world; a game wanting its own keeps its own
 * table and paints from it. First written for Ensonya RTS's ships (2026-12-17), where they were
 * `kit/cog.ts`'s constants.
 */
export interface BuildMaterial {
  readonly colour: Oklch
  readonly surface?: Surface
  /** For timber and planks: lying level rather than standing (`surfaceCode`'s `across`). */
  readonly across?: boolean
}

/** A material ready for a vertex. */
export interface Paint {
  readonly rgb: Rgb
  readonly code: number
}

export const paint = (m: BuildMaterial): Paint => ({ rgb: oklchToLinear(m.colour), code: m.surface ? surfaceCode(m.surface, m.across) : 0 })

/** The same surface in another colour: a hull's strakes, a sail's cloth in a faction's colour. */
export const tinted = (m: BuildMaterial, colour: Oklch): BuildMaterial => ({ ...m, colour })

/**
 * Materials of wooden ships and what they carry. Every colour is a design choice: tarred planks below
 * the water, weathered strakes, a darker wale, the lighter top strake, a pale deck, spars, hemp,
 * blackened iron, a cask's staves, a crate, a lantern's glass.
 */
export const MATERIALS = {
  tar: { colour: [0.22, 0.02, 45], surface: 'planks', across: true },
  strakes: { colour: [0.37, 0.045, 58], surface: 'planks', across: true },
  wale: { colour: [0.25, 0.03, 50], surface: 'planks', across: true },
  topside: { colour: [0.45, 0.045, 64], surface: 'planks', across: true },
  deck: { colour: [0.56, 0.04, 72], surface: 'planks', across: true },
  spar: { colour: [0.42, 0.045, 62], surface: 'timber' },
  rope: { colour: [0.3, 0.025, 65] },
  iron: { colour: [0.3, 0.01, 250] },
  cask: { colour: [0.47, 0.06, 60], surface: 'timber' },
  crate: { colour: [0.55, 0.05, 72], surface: 'planks', across: true },
  glass: { colour: [0.8, 0.06, 80] },
} as const satisfies Readonly<Record<string, BuildMaterial>>
