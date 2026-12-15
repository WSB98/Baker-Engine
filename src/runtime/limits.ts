/**
 * How tall a docked panel may grow: three sizes, each capped by what is docked above and below it, so
 * the screen around it stays in view. Pure arithmetic in CSS pixels; the game measures its content
 * and asks for a size, and the panel draws `panelHeight`.
 */

/** A panel's heights at each size, CSS pixels. */
export interface PanelLimits {
  /** Its head and action row only. */
  readonly peek: number
  /** Its usual size: its content, up to this. */
  readonly card: number
  /** As tall as the screen allows. */
  readonly tall: number
}

export type PanelSize = keyof PanelLimits

/** What the panel keeps clear of: the room taken above it and below it, and the gap it leaves, CSS pixels. */
export interface Docked {
  readonly above: number
  readonly below: number
  readonly gap: number
}

/** The game's own sizes: the peek's height and the most a card may take before it is asked to grow. */
export interface SizeOptions {
  readonly peek: number
  readonly card: number
}

/** The limits in a window `height` tall. A screen too short for more still gets the peek. */
export function panelLimits(height: number, docked: Docked, sizes: SizeOptions): PanelLimits {
  const tall = Math.max(sizes.peek, Math.floor(height - docked.above - docked.below - docked.gap))
  return { peek: sizes.peek, card: Math.max(sizes.peek, Math.min(sizes.card, tall)), tall }
}

/** The height a panel draws: its content's, between the peek and the size asked for. A peek is always its own height. */
export function panelHeight(size: PanelSize, content: number, limits: PanelLimits): number {
  if (size === 'peek') return limits.peek
  return Math.max(limits.peek, Math.min(Math.ceil(content), limits[size]))
}
