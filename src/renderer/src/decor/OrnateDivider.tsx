import type { ReactNode } from 'react'
import { FiligreeFlourish } from './FiligreeFlourish'
import type { DecorMotion } from './motion'
import { DecorUse } from './sprite'

export type DividerStyle = 'printers-dash' | 'scroll' | 'lion'

/**
 * Section dividers.
 *  - printers-dash: an American Type Founders 1923 catalogue dash (public domain)
 *  - scroll: procedural filigree (optionally draws itself in)
 *  - lion: hairline rules with an engraved lion passant at the centre
 */
export function OrnateDivider({ variant = 'scroll', motion = 'auto', className }: { variant?: DividerStyle; motion?: DecorMotion; className?: string }) {
  const cls = ['decor-divider', `decor-divider-${variant}`, className].filter(Boolean).join(' ')
  if (variant === 'printers-dash') {
    return (
      <div className={cls} role="separator">
        <DecorUse art="dash-atf" />
      </div>
    )
  }
  if (variant === 'lion') {
    return (
      <div className={cls} role="separator">
        <span className="decor-rule" />
        <DecorUse art="lion-passant-mono" className="decor-divider-lion" />
        <span className="decor-rule" />
      </div>
    )
  }
  return (
    <div className={cls} role="separator">
      <FiligreeFlourish width={420} height={56} curls={3} motion={motion} />
    </div>
  )
}

/** Page heading with a centred flourish beneath it — for big screen titles. */
export function OrnateHeading({
  children,
  kicker,
  divider = 'scroll',
  motion = 'auto',
  align = 'center'
}: {
  children: ReactNode
  kicker?: ReactNode
  divider?: DividerStyle
  motion?: DecorMotion
  align?: 'center' | 'start'
}) {
  return (
    <header className={`decor-heading decor-heading-${align}`}>
      {kicker && <p className="decor-kicker">{kicker}</p>}
      <h1>{children}</h1>
      <OrnateDivider variant={divider} motion={motion} />
    </header>
  )
}
