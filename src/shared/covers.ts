/**
 * Choosing the best cover image for a book, and spotting the placeholder
 * images catalogs return when they have no real cover.
 */
import { toIsbn13 } from './isbn'

export interface CoverInput {
  isbn?: unknown
  coverId?: unknown
  coverUrl?: unknown
}

/** Hosts covers may be downloaded from (all already used by Bookroom's lookups). */
export const COVER_HOSTS = ['covers.openlibrary.org', 'books.google.com', 'books.googleusercontent.com', 'archive.org']

export function isAllowedCoverUrl(raw: unknown): boolean {
  try {
    const url = new URL(String(raw))
    return url.protocol === 'https:' && COVER_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))
  } catch {
    return false
  }
}

const validCoverId = (id: unknown) => /^[1-9]\d{0,10}$/.test(String(id ?? ''))
const isGoogle = (url: string) => /(^|\.)books\.google(usercontent)?\.com$/.test(new URL(url).hostname)

/** Ask Google Books for a bigger rendition: drop the page-curl effect and raise the zoom. */
export function upgradeGoogleCover(raw: string, zoom: number): string {
  const url = new URL(raw.replace(/^http:/, 'https:'))
  url.searchParams.delete('edge')
  url.searchParams.set('zoom', String(zoom))
  return url.toString()
}

/**
 * Cover URLs to try, best first: large Open Library covers (by cover id,
 * then ISBN, with `default=false` so a missing cover is a 404 rather than a
 * blank image), high-zoom Google Books, then the smaller originals.
 */
export function coverCandidates(book: CoverInput): string[] {
  const out: string[] = []
  const id = validCoverId(book.coverId) ? String(book.coverId) : ''
  const isbn = toIsbn13(book.isbn)
  const remote = typeof book.coverUrl === 'string' && isAllowedCoverUrl(book.coverUrl.replace(/^http:/, 'https:')) ? book.coverUrl.replace(/^http:/, 'https:') : ''
  if (id) out.push(`https://covers.openlibrary.org/b/id/${id}-L.jpg?default=false`)
  if (remote && isGoogle(remote)) out.push(upgradeGoogleCover(remote, 3), upgradeGoogleCover(remote, 2))
  if (isbn) out.push(`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`)
  if (id) out.push(`https://covers.openlibrary.org/b/id/${id}-M.jpg?default=false`)
  if (remote) out.push(isGoogle(remote) ? upgradeGoogleCover(remote, 1) : remote)
  return [...new Set(out)]
}

/** Changes when the inputs that decide the cover change, so the cover is fetched again. */
export function coverKey(book: CoverInput): string {
  return [validCoverId(book.coverId) ? String(book.coverId) : '', typeof book.coverUrl === 'string' ? book.coverUrl : '', toIsbn13(book.isbn)].join('|')
}

export interface ImageFacts {
  width: number
  height: number
  bytes: number
}

/**
 * True for images that aren't a real cover: Open Library's 1×1 pixel, tiny
 * GIFs, Google's "image not available" art at thumbnail size, and anything
 * too small or too oddly shaped to be a book cover.
 */
export function isPlaceholderImage({ width, height, bytes }: ImageFacts): boolean {
  if (!width || !height || width <= 1 || height <= 1) return true
  if (bytes < 1000) return true
  if (width < 40 || height < 50) return true
  const ratio = height / width
  return ratio < 0.85 || ratio > 2.4
}

export type CoverSize = 'thumb' | 'large'
export const COVER_WIDTH: Record<CoverSize, number> = { thumb: 360, large: 1000 }

/** The protocol URL the renderer uses for a cached library cover. */
export function localCoverUrl(bookId: string, size: CoverSize, version: number): string {
  return `bookroom-cover://book/${encodeURIComponent(bookId)}/${size}?v=${version}`
}
