import type { ReactNode } from 'react'
import { VictorianCorners, type CornerStyle } from './VictorianCorners'

export type { CornerStyle }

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
  return (
    <div
      className={['decor-frame', `decor-frame-${tone}`, `decor-frame-${corner}`, className].filter(Boolean).join(' ')}
      style={{ ['--decor-corner' as string]: `${cornerSize}px` }}
    >
      <VictorianCorners corner={corner} size={cornerSize} />
      <div className="decor-frame-body">{children}</div>
    </div>
  )
}
