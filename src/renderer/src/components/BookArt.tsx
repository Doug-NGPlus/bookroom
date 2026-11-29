import { useState } from 'react'
import { localCoverUrl } from '@shared/covers'
import type { Book } from '@shared/types'
import { coverUrl } from '../lib/cover'
import { useApp } from '../store'

const SPINES = ['#6e1a1f', '#2f4a35', '#2c3a55', '#5a3a22', '#4d2a45', '#7a4a1e', '#3b4d4a', '#58201f']

function initials(author: string | undefined): string {
  const words = String(author || 'B').split(/[;,]/)[0].split(/\s+/).filter(Boolean)
  return words.map((w) => Array.from(w)[0]).filter((_, i, all) => i === 0 || i === all.length - 1).join('')
}

export type ArtSize = 'sm' | 'md' | 'lg' | 'xl' | 'wall'

/** The best image source for a book: the cached library cover, else the catalog cover. */
export function useCoverSrc(book: Partial<Book>, large: boolean): { src: string; ratio?: number } {
  const { covers } = useApp()
  const local = book.id ? covers[book.id as string] : undefined
  if (local) return { src: localCoverUrl(book.id as string, large ? 'large' : 'thumb', local.v), ratio: local.h / local.w }
  return { src: coverUrl(book, large ? 'L' : 'M') }
}

/**
 * A book cover. Without a real cover image it shows a generated cloth binding
 * with the title and author in gold, so the cover wall never has holes.
 */
export function BookArt({ book, size = 'md', className }: { book: Partial<Book>; size?: ArtSize; className?: string }) {
  const [failed, setFailed] = useState<string>('')
  const { src } = useCoverSrc(book, size === 'xl')
  const seed = Array.from(String(book.title || '')).reduce((s, c) => (s + c.codePointAt(0)!) % 1597, 0)
  const showImage = src && failed !== src
  const titled = size !== 'sm'
  return (
    <span className={`bookart bookart-${size}${showImage ? ' has-image' : ''}${className ? ' ' + className : ''}`} style={{ '--cover': SPINES[seed % SPINES.length] } as React.CSSProperties} aria-hidden="true">
      {titled ? (
        <span className="bookart-generated">
          <span className="bookart-title">{book.title}</span>
          <span className="bookart-rule" />
          <span className="bookart-author">{String(book.author || '').split(';')[0]}</span>
        </span>
      ) : (
        <i>{initials(book.author)}</i>
      )}
      {showImage && <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} />}
    </span>
  )
}
