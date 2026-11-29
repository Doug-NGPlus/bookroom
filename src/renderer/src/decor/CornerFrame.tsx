import type { ReactNode } from 'react'
import { DecorUse, type DecorArt } from './sprite'

export type CornerStyle = 'victorian' | 'victorian-star' | 'bracket'

/** Which corner each source drawing naturally occupies. */
const ART: Record<CornerStyle, { art: DecorArt; natural: 'tl' | 'bl' | 'br' }> = {
  victorian: { art: 'corner-redmond-a', natural: 'bl' },
  'victorian-star': { art: 'corner-redmond-b', natural: 'br' },
  bracket: { art: 'corner-antique', natural: 'tl' }
}

const POS = ['tl', 'tr', 'bl', 'br'] as const
type Pos = (typeof POS)[number]

function flip(from: Pos | 'tl' | 'bl' | 'br', to: Pos): string {
  const fx = from[1] !== to[1] ? -1 : 1
  const fy = from[0] !== to[0] ? -1 : 1
  return `scale(${fx}, ${fy})`
}

/**
 * A gilded panel frame: double gold rule with Victorian corner ornaments
 * (S. H. Redmond, public domain) or a simple antique bracket (CC0).
 * Static SVG — no runtime cost beyond one-time paint.
 */
export function CornerFrame({
  children,
  corner = 'victorian',
  cornerSize = 96,
  className,
  tone = 'parchment'
}: {
  children: ReactNode
  corner?: CornerStyle
  cornerSize?: number
  className?: string
  tone?: 'parchment' | 'leather'
}) {
  const { art, natural } = ART[corner]
  return (
    <div
      className={['decor-frame', `decor-frame-${tone}`, `decor-frame-${corner}`, className].filter(Boolean).join(' ')}
      style={{ ['--decor-corner' as string]: `${cornerSize}px` }}
    >
      {POS.map((p) => (
        <DecorUse key={p} art={art} className={`decor-frame-corner decor-frame-${p}`} style={{ transform: flip(natural, p) }} />
      ))}
      <div className="decor-frame-body">{children}</div>
    </div>
  )
}
