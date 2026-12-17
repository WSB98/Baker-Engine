/**
 * A way the triangles alone don't give a walker (`walkgrid.ts`): a rope bridge's deck, too steep to
 * read as a floor and built in straight lengths that stand above the cells at each length's low end;
 * or a deck over dry land, where the grid's floor is the ground. The deck hangs `sag` below the
 * straight line at its middle, as a parabola.
 *
 * Its own module so a game that builds the deck (and draws it) at load needn't load the walking grid
 * with it: bundlers split by module.
 */
export interface Walkway {
  readonly from: readonly [x: number, y: number, z: number]
  readonly to: readonly [x: number, y: number, z: number]
  readonly sag: number
  /**
   * How wide the deck is to walk on, world units (added 2026-12-17). Unset, the walkway is its line,
   * one cell wide: a rope bridge's walkers go single file. Set, every cell whose middle lies within
   * half of it of the line is the walkway's too, at the deck's height square across from the line, so
   * walkers can pass each other on a wide deck. A cell open at its middle is walked to its edge, so a
   * deck between parapets wants its clear width less a cell.
   */
  readonly width?: number
}

/** How far a deck hanging `sag` at its middle lies below its straight line at `t`, 0 to 1 along it: a parabola. */
export const sagAt = (t: number, sag: number): number => sag * 4 * t * (1 - t)
