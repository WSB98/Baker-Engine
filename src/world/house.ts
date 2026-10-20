import type { AdSource, Creative } from './ads'

/**
 * The studio's own creatives, painted in code (no image files, nothing to license or fetch): the
 * fallback every ad surface ends on. Two sources, because game portals ban cross-promotion:
 * - `houseAds`: the studio's other games, labelled "Ad". For our own site and itch.
 * - `parkBrands`: invented in-world brands (a hot dog cart, a soda), unlabelled set dressing that
 *   promotes nothing real. The safe filler where house ads aren't allowed.
 */

type Paint = Creative['paint']

const round = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

/** A wordmark centered on x = 0, shrunk until it fits. */
function title(ctx: CanvasRenderingContext2D, text: string, y: number, max: number, size: number, weight = 800) {
  let s = size
  do ctx.font = `${weight} ${s}px system-ui, sans-serif`
  while (ctx.measureText(text).width > max && (s -= 2) > 10)
  ctx.textAlign = 'center'
  ctx.fillText(text, 0, y)
}

const centered = (paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): Paint => (ctx, w, h) => {
  ctx.save()
  paint(ctx, w, h)
  ctx.restore()
}

/** Spellbox: night-purple card, a ring of runes, the wordmark in gold. */
const spellbox: Paint = centered((ctx, w, h) => {
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#2a1d4f')
  g.addColorStop(1, '#120c26')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w * 0.2, h / 2)
  ctx.strokeStyle = '#f1cf7a'
  ctx.lineWidth = 4
  for (let ring = 0; ring < 2; ring++) {
    ctx.beginPath()
    ctx.arc(0, 0, 70 - ring * 22, 0, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    ctx.save()
    ctx.rotate(a)
    ctx.fillStyle = i % 2 ? '#9fe3ff' : '#f1cf7a'
    ctx.fillRect(-4, -66, 8, 16)
    ctx.restore()
  }
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(0, -24)
  ctx.lineTo(18, 14)
  ctx.lineTo(-18, 14)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
  ctx.translate(w * 0.62, 0)
  ctx.fillStyle = '#f1cf7a'
  title(ctx, 'SPELLBOX', h * 0.48, w * 0.55, 76)
  ctx.fillStyle = '#d9d2f5'
  title(ctx, 'Sling spells. Break boxes. Play free.', h * 0.68, w * 0.56, 24, 500)
})

/** Baker Games: a warm loaf on cream. */
const bakerGames: Paint = centered((ctx, w, h) => {
  ctx.fillStyle = '#fbf1df'
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w * 0.22, h * 0.56)
  ctx.fillStyle = '#b2591f'
  round(ctx, -70, -62, 140, 70, 34)
  ctx.fill()
  ctx.fillStyle = '#f3c784'
  round(ctx, -62, -10, 124, 62, 10)
  ctx.fill()
  ctx.fillStyle = '#2a140a'
  for (const s of [-1, 1]) {
    ctx.beginPath()
    ctx.ellipse(s * 26, 14, 9, 12, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
  ctx.translate(w * 0.64, 0)
  ctx.fillStyle = '#3b1d0e'
  title(ctx, 'Baker Games', h * 0.5, w * 0.6, 64)
  ctx.fillStyle = '#7e3a12'
  title(ctx, 'Small games, baked fresh.', h * 0.7, w * 0.6, 26, 500)
})

/** Churn itself, for surfaces seen from outside a match (menus, spectating). */
const churn: Paint = centered((ctx, w, h) => {
  ctx.fillStyle = '#18233f'
  ctx.fillRect(0, 0, w, h)
  const s = h / 6
  ctx.save()
  ctx.translate(w * 0.08, h * 0.5 - s * 2)
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#e9dcb7' : '#f8f4ec'
    ctx.fillRect(x * s, y * s, s, s)
  }
  ctx.restore()
  ctx.translate(w * 0.66, 0)
  ctx.fillStyle = '#f1cf7a'
  title(ctx, 'CHURN', h * 0.5, w * 0.5, 84)
  ctx.fillStyle = '#c9d3ea'
  title(ctx, 'Chess that fights back.', h * 0.7, w * 0.55, 26, 500)
})

const brand = (bg: string, fg: string, name: string, line: string): Paint =>
  centered((ctx, w, h) => {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, w, h)
    ctx.translate(w / 2, 0)
    ctx.fillStyle = fg
    title(ctx, name, h * 0.52, w * 0.85, 80)
    ctx.globalAlpha = 0.8
    title(ctx, line, h * 0.74, w * 0.8, 26, 500)
  })

export const HOUSE: readonly Creative[] = [
  { id: 'house:spellbox', label: 'Ad', paint: spellbox },
  { id: 'house:baker-games', label: 'Ad', paint: bakerGames },
  { id: 'house:churn', label: 'Ad', paint: churn },
]

export const BRANDS: readonly Creative[] = [
  { id: 'brand:pond-pop', label: null, paint: brand('#6fc3c9', '#ffffff', 'Pond Pop', 'Fizzy. Cold. Probably not pond water.') },
  { id: 'brand:hopscotch', label: null, paint: brand('#f6d9a8', '#5b3a1e', 'Hopscotch Coffee', 'Small cups for tall days.') },
  { id: 'brand:bun-box', label: null, paint: brand('#f25f4c', '#fff4dc', 'Bun Box', 'Happy little meals since today.') },
  { id: 'brand:quackers', label: null, paint: brand('#ffd65c', '#26324f', 'Quackers', 'The snack ducks talk about.') },
]

/** A source over a fixed list, cycling by surface index so neighbors differ. */
export function rotation(name: string, creatives: readonly Creative[], links: Readonly<Record<string, string>> = {}): AdSource {
  return {
    name,
    fill: (_slot, index) => {
      const c = creatives[index % creatives.length]
      if (!c) return null
      const href = links[c.id]
      return href ? { ...c, href } : c
    },
  }
}

/**
 * House ads for the studio's games; pass links (same-origin or the studio's own site) to make them
 * clickable, and `exclude` the game they're shown inside: a game doesn't advertise itself to the people
 * already playing it.
 */
export const houseAds = (links: Readonly<Record<string, string>> = {}, exclude: readonly string[] = []): AdSource =>
  rotation('house', HOUSE.filter((c) => !exclude.includes(c.id)), links)
export const parkBrands = (): AdSource => rotation('brands', BRANDS)
