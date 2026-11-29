/**
 * Decor sprite: every ornament SVG is injected ONCE into a hidden <svg> as a
 * <symbol>, then drawn anywhere with <use href="#…">. This keeps the DOM light
 * (the Victorian corners are ~40 KB of path data each) and works under the
 * packaged app's file:// origin, where CSS mask-image and fetch() of local SVGs
 * are blocked.
 *
 * Colour: "mono" and "engrave" art paint with currentColor, so set CSS `color`.
 * "engrave" art fills its body with var(--decor-ground) (defaults to oxblood).
 */
import type { CSSProperties } from 'react'
import cornerAntique from '../assets/decor/corner-antique-mono.svg?raw'
import cornerRedmondA from '../assets/decor/corner-redmond-a-mono.svg?raw'
import cornerRedmondB from '../assets/decor/corner-redmond-b-mono.svg?raw'
import dashAtf from '../assets/decor/dash-atf-mono.svg?raw'
import lionPassantEngrave from '../assets/decor/lion-passant-engrave.svg?raw'
import lionPassantGilt from '../assets/decor/lion-passant-gilt.svg?raw'
import lionPassantMono from '../assets/decor/lion-passant-mono.svg?raw'
import lionRampantEngrave from '../assets/decor/lion-rampant-engrave.svg?raw'
import lionRampantGilt from '../assets/decor/lion-rampant-gilt.svg?raw'
import lionRampantMono from '../assets/decor/lion-rampant-mono.svg?raw'
import lionShadedGilt from '../assets/decor/lion-rampant-shaded-gilt.svg?raw'
import lionShadedMono from '../assets/decor/lion-rampant-shaded-mono.svg?raw'

export const DECOR_ART = {
  'corner-antique': cornerAntique,
  'corner-redmond-a': cornerRedmondA,
  'corner-redmond-b': cornerRedmondB,
  'dash-atf': dashAtf,
  'lion-passant-engrave': lionPassantEngrave,
  'lion-passant-gilt': lionPassantGilt,
  'lion-passant-mono': lionPassantMono,
  'lion-rampant-engrave': lionRampantEngrave,
  'lion-rampant-gilt': lionRampantGilt,
  'lion-rampant-mono': lionRampantMono,
  'lion-shaded-gilt': lionShadedGilt,
  'lion-shaded-mono': lionShadedMono
} as const

export type DecorArt = keyof typeof DECOR_ART

const SPRITE_ID = 'bookroom-decor-sprite'
const injected = new Set<DecorArt>()

function viewBoxOf(svg: string): string {
  return /viewBox="([^"]+)"/.exec(svg)?.[1] ?? '0 0 100 100'
}

/** Adds the symbol for `name` to the shared hidden sprite (idempotent). */
export function ensureSymbol(name: DecorArt): string {
  const id = `decor-${name}`
  if (typeof document === 'undefined' || injected.has(name)) return id
  let sprite: Element | null = document.getElementById(SPRITE_ID)
  if (!sprite) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.id = SPRITE_ID
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden')
    document.body.prepend(svg)
    sprite = svg
  }
  const svg = DECOR_ART[name]
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  // Assets are our own vetted, script-free files (see assets/decor/ATTRIBUTIONS.md).
  sprite.insertAdjacentHTML('beforeend', `<symbol id="${id}" viewBox="${viewBoxOf(svg)}">${inner}</symbol>`)
  injected.add(name)
  return id
}

/** Natural aspect ratio (width / height) of an asset. */
export function aspectOf(name: DecorArt): number {
  const [, , w, h] = viewBoxOf(DECOR_ART[name]).split(/[\s,]+/).map(Number)
  return w / h
}

export function DecorUse({
  art,
  className,
  style,
  title
}: {
  art: DecorArt
  className?: string
  style?: CSSProperties
  title?: string
}) {
  const id = ensureSymbol(art)
  return (
    <svg
      className={className ? `decor-use ${className}` : 'decor-use'}
      style={style}
      viewBox={viewBoxOf(DECOR_ART[art])}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <use href={`#${id}`} />
    </svg>
  )
}
