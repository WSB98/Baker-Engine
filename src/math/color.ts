/**
 * Colors are authored in OKLCH (perceptually even: equal steps in lightness look equal) and
 * converted once at the edge: to linear RGB for Three's shaders, to a CSS string for the UI.
 * One palette object can feed both, so the canvas and the HTML never drift apart.
 */
export type Oklch = readonly [l: number, c: number, h: number]

/** OKLCH -> linear sRGB (Björn Ottosson's OKLab matrices), clamped into gamut. */
export function oklchToLinear([l, c, h]: Oklch): [number, number, number] {
  const rad = (h * Math.PI) / 180
  const a = c * Math.cos(rad)
  const b = c * Math.sin(rad)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return [
    clamp(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    clamp(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    clamp(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ]
}

export const oklchCss = ([l, c, h]: Oklch): string => `oklch(${l} ${c} ${h})`

/** A palette's CSS custom properties: `navy700` becomes `--navy-700`. Apply them with `style.setProperty`. */
export function cssTokens(palette: Readonly<Record<string, Oklch>>): [name: string, value: string][] {
  return Object.entries(palette).map(([name, value]) => [`--${name.replace(/[A-Z0-9]+/g, (m) => `-${m.toLowerCase()}`)}`, oklchCss(value)])
}
