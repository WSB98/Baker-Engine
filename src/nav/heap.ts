/**
 * A binary min-heap of integer ids (grid cells, node indices) by a number key, for A* over grids too
 * large for `findPath`'s linear open list (tens of thousands of cells). Stale entries are skipped by
 * the search's own cost check, so there is no decrease-key. Arrays are kept between `clear`s, so a
 * search run many times allocates nothing once warm.
 *
 * Keep a search's costs in a `Float64Array`, not 32-bit: a cost rounded on storing can sit just above
 * the same cost recomputed in full precision, and the search then reopens that cell for ever.
 */
export class Heap {
  private cells: number[] = []
  private keys: number[] = []

  get size(): number {
    return this.cells.length
  }

  clear(): void {
    this.cells.length = 0
    this.keys.length = 0
  }

  push(cell: number, key: number): void {
    const { cells, keys } = this
    let i = cells.length
    cells.push(cell)
    keys.push(key)
    while (i > 0) {
      const up = (i - 1) >> 1
      if (keys[up]! <= key) break
      cells[i] = cells[up]!
      keys[i] = keys[up]!
      i = up
    }
    cells[i] = cell
    keys[i] = key
  }

  /** The id with the least key, removed. Call only while `size` is above 0. */
  pop(): number {
    const { cells, keys } = this
    const top = cells[0]!
    const cell = cells.pop()!
    const key = keys.pop()!
    const size = cells.length
    if (size) {
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        if (l >= size) break
        const r = l + 1
        const m = r < size && keys[r]! < keys[l]! ? r : l
        if (keys[m]! >= key) break
        cells[i] = cells[m]!
        keys[i] = keys[m]!
        i = m
      }
      cells[i] = cell
      keys[i] = key
    }
    return top
  }
}
