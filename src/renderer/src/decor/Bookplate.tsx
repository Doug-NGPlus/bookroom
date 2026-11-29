import type { ReactNode } from 'react'
import { LionMedallion } from './LionMedallion'

/**
 * An ex-libris bookplate frame — the label once pasted inside a book's cover.
 * Use it around a book's cover/title in the detail view, or as a "card" style.
 */
export function Bookplate({
  owner,
  children,
  motto = 'Ex Libris',
  className,
  compact
}: {
  owner?: ReactNode
  children?: ReactNode
  motto?: ReactNode
  className?: string
  compact?: boolean
}) {
  return (
    <div className={['decor-bookplate', compact ? 'is-compact' : '', className].filter(Boolean).join(' ')}>
      <div className="decor-bookplate-inner">
        <div className="decor-bookplate-crest">
          <LionMedallion size={compact ? 54 : 78} tone="leather" />
        </div>
        <p className="decor-bookplate-motto">{motto}</p>
        {owner && <p className="decor-bookplate-owner">{owner}</p>}
        {children && <div className="decor-bookplate-body">{children}</div>}
      </div>
    </div>
  )
}
