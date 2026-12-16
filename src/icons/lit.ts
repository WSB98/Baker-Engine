import { html, nothing, svg, type SVGTemplateResult, type TemplateResult } from 'lit'
import { ICON_VIEWBOX, isPathData, type IconOptions } from './icon'

/**
 * Icons as Lit templates (`baker-engine/icons/lit`), apart from the rest of the layer so the pure
 * parts and the Node tool never load Lit. The path is a bound attribute, never markup, so Lit escapes it.
 */

const checked = (d: string): string => {
  if (!isPathData(d)) throw new Error('icons: not SVG path data')
  return d
}

/** An icon as a whole `<svg>` element: the same markup as `iconSvg`. */
export function iconTemplate(d: string, options: IconOptions = {}): TemplateResult {
  const size = options.size ?? '1em'
  const label = options.label
  return html`<svg
    viewBox=${ICON_VIEWBOX}
    width=${size}
    height=${size}
    role=${label === undefined ? nothing : 'img'}
    aria-hidden=${label === undefined ? 'true' : nothing}
    aria-label=${label ?? nothing}
    class=${options.className ?? nothing}
  ><path fill="currentColor" stroke="none" d=${checked(d)}></path></svg>`
}

/** Just the icon's `<path>`, to place inside an `<svg>` of the game's own (a badge, a framed button) on the 512 grid. */
export function iconPathTemplate(d: string): SVGTemplateResult {
  return svg`<path fill="currentColor" stroke="none" d=${checked(d)}></path>`
}
