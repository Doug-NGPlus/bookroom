import { DecorUse } from './sprite'

/**
 * A round gold-bezel medallion with an engraved heraldic lion.
 * Works at 36–220 px: inside buttons, as an empty-state seal, or as a badge.
 *  - 'leather': gold line-engraving on oxblood (best for buttons)
 *  - 'gilt': full-colour gilt lion on parchment (best for empty states)
 */
export function LionMedallion({
  size = 64,
  tone = 'leather',
  pose = 'rampant',
  className,
  title
}: {
  size?: number
  tone?: 'leather' | 'gilt'
  pose?: 'rampant' | 'passant'
  className?: string
  title?: string
}) {
  // Below ~72 px the fine engraved lines blur together, so small leather seals use the solid silhouette.
  const art =
    tone === 'gilt' ? (`lion-${pose}-gilt` as const) : size < 72 ? (`lion-${pose}-mono` as const) : (`lion-${pose}-engrave` as const)
  return (
    <span
      className={['decor-medallion', `decor-medallion-${tone}`, `decor-medallion-${pose}`, className].filter(Boolean).join(' ')}
      style={{ width: size, height: size, ['--decor-medal' as string]: `${size}px` }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <DecorUse art={art} className="decor-medallion-lion" />
    </span>
  )
}
