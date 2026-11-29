import { useState } from 'react'
import type { Book } from '@shared/types'
import { coverUrl } from '../lib/cover'

const SPINES = ['#6e1a1f', '#2f4a35', '#2c3a55', '#5a3a22', '#4d2a45', '#7a4a1e', '#3b4d4a', '#58201f']

function initials(author: string | undefined): string {
  const words = String(author || 'B').split(/[;,]/)[0].split(/\s+/).filter(Boolean)
  return words.map((w) => Array.from(w)[0]).filter((_, i, all) => i === 0 || i === all.length - 1).join('')
}

/** A cloth-bound "book" with the author's initials; the real cover sits on top when available. */
export function BookArt({ book, size = 'md' }: { book: Partial<Book>; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const [failed, setFailed] = useState<string>('')
  const src = coverUrl(book, size === 'sm' ? 'S' : size === 'xl' ? 'L' : 'M')
  const seed = Array.from(String(book.title || '')).reduce((s, c) => (s + c.codePointAt(0)!) % 1597, 0)
  const showImage = src && failed !== src
  return (
    <span className={`bookart bookart-${size}`} style={{ '--cover': SPINES[seed % SPINES.length] } as React.CSSProperties} aria-hidden="true">
      <span className="bookart-title">{book.title}</span>
      <i>{initials(book.author)}</i>
      {showImage && <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(src)} />}
    </span>
  )
}
