/**
 * Hex grid math in axial coordinates (q, r), pointy-top, integers only, so every runtime agrees.
 * Conventions follow Red Blob Games' hex guide. World positions (floats, for drawing) are the game's.
 *
 * A rectangular map is stored row by row in "odd-r" offset order: `index = row * width + col`.
 * From Ensonya RTS's `src/sim/hex.ts` (2026-12-14), the same arithmetic.
 */

export interface Hex {
  readonly q: number
  readonly r: number
}

/** The six neighbour offsets, clockwise from east. Index d is "direction d". */
export const HEX_DIRECTIONS: readonly Hex[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
]

export const hexOf = (q: number, r: number): Hex => ({ q, r })

export const hexAdd = (a: Hex, b: Hex): Hex => ({ q: a.q + b.q, r: a.r + b.r })

export const hexEquals = (a: Hex, b: Hex): boolean => a.q === b.q && a.r === b.r

const neighbor = (h: Hex, direction: number): Hex => hexAdd(h, HEX_DIRECTIONS[((direction % 6) + 6) % 6]!)

export const hexNeighbors = (h: Hex): Hex[] => HEX_DIRECTIONS.map((d) => hexAdd(h, d))

/** Steps between two hexes. */
export function hexDistance(a: Hex, b: Hex): number {
  const dq = a.q - b.q
  const dr = a.r - b.r
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2
}

/** The hexes exactly `radius` steps from `center`, clockwise from the south-west corner. */
export function hexRing(center: Hex, radius: number): Hex[] {
  if (radius === 0) return [center]
  const out: Hex[] = []
  let h: Hex = { q: center.q + HEX_DIRECTIONS[4]!.q * radius, r: center.r + HEX_DIRECTIONS[4]!.r * radius }
  for (let side = 0; side < 6; side++) {
    for (let step = 0; step < radius; step++) {
      out.push(h)
      h = neighbor(h, side)
    }
  }
  return out
}

/** Every hex within `radius` steps of `center`, center first, then ring by ring. */
export function hexSpiral(center: Hex, radius: number): Hex[] {
  const out: Hex[] = []
  for (let k = 0; k <= radius; k++) out.push(...hexRing(center, k))
  return out
}

/** Odd-r offset (col, row) to axial. */
export const hexFromOffset = (col: number, row: number): Hex => ({ q: col - (row - (row & 1)) / 2, r: row })

/** Axial to odd-r offset. */
export const hexToOffset = (h: Hex): { col: number; row: number } => ({ col: h.q + (h.r - (h.r & 1)) / 2, row: h.r })

/** A rectangle of hexes stored row by row: index <-> hex, and bounds. */
export interface HexGrid {
  readonly width: number
  readonly height: number
}

/** The index of a hex in a grid, or -1 when it lies outside. */
export function hexIndexOf(grid: HexGrid, h: Hex): number {
  const { col, row } = hexToOffset(h)
  if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) return -1
  return row * grid.width + col
}

export const hexAt = (grid: HexGrid, index: number): Hex => hexFromOffset(index % grid.width, Math.floor(index / grid.width))

/** Indices of the in-bounds neighbours of the hex at `index`. */
export function hexNeighborIndices(grid: HexGrid, index: number): number[] {
  const out: number[] = []
  for (const n of hexNeighbors(hexAt(grid, index))) {
    const i = hexIndexOf(grid, n)
    if (i >= 0) out.push(i)
  }
  return out
}
