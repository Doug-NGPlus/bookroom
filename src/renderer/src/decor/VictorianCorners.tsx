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

function flip(from: 'tl' | 'bl' | 'br', to: Pos): string {
  const fx = from[1] !== to[1] ? -1 : 1
  const fy = from[0] !== to[0] ? -1 : 1
  return `scale(${fx}, ${fy})`
}

/**
 * Four gold Victorian corner ornaments, absolutely positioned over the nearest
 * `position: relative` box (S. H. Redmond, public domain). Drop it in as the first
 * child of a `.sheet` or a dialog; decor.css then gives the content room.
 */
export function VictorianCorners({ corner = 'victorian', size = 68 }: { corner?: CornerStyle; size?: number }) {
  const { art, natural } = ART[corner]
  return (
    <span className="decor-corners" style={{ ['--decor-corner' as string]: `${size}px` }} aria-hidden="true">
      {POS.map((p) => (
        <DecorUse key={p} art={art} className={`decor-frame-corner decor-frame-${p}`} style={{ transform: flip(natural, p) }} />
      ))}
    </span>
  )
}
