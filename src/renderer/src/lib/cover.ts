import { coverSource } from '@shared/records'
import type { Book } from '@shared/types'

/** Covers load through the main process so they are cached on disk for offline use. */
export function coverUrl(book: Partial<Book>, size: 'S' | 'M' | 'L' = 'M'): string {
  const remote = coverSource(book, size)
  return remote ? `bookroom-cover://cover/?u=${encodeURIComponent(remote)}` : ''
}
