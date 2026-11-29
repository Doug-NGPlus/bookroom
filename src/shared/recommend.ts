/** Offline suggestions from the user's own catalog, ported from the legacy Discover tab. */
import { norm } from './records'
import { STARTER_CHECKED, STARTER_DISCOVER, STARTER_WANTED } from './starter'
import type { Book } from './types'

export interface Suggestion extends Partial<Book> {
  title: string
  author: string
  reason: string
  score?: number
}

const RANK: Record<string, number> = { owned: 5, read: 4, reading: 3, wishlist: 2, other: 1 }

export const nameKey = (name: unknown): string => norm(String(name || '').replace(/^([^,]+),\s*([^,]+)$/, '$2 $1'))
export const authorKeys = (author: unknown): string[] =>
  String(author || '').split(/\s*;\s*/).map(nameKey).filter(Boolean)
const titleKey = (title: unknown) =>
  norm(String(title || '').replace(/\s*(?::\s*a novel|\(a novel\)|\([^)]*,\s*#\d+[^)]*\))\s*$/i, ''))

export function starterBooks(): Partial<Book>[] {
  return [...STARTER_WANTED, ...STARTER_CHECKED, ...STARTER_DISCOVER]
}

function keys(b: Partial<Book>): string[] {
  const title = titleKey(b.title)
  const lookup = authorKeys(b.author).map((a) => `t:${title}|${a}`)
  if (b.workKey) lookup.push('w:' + String(b.workKey).split('/').pop())
  if (b.isbn) lookup.push('i:' + String(b.isbn).replace(/[-\s]/g, '').toUpperCase())
  if (b.goodreadsId) lookup.push('g:' + b.goodreadsId)
  return lookup
}

export type BookIndex = Map<string, Partial<Book>>

export function indexBooks(books: Partial<Book>[]): BookIndex {
  const map: BookIndex = new Map()
  for (const b of books) {
    for (const k of keys(b)) {
      const previous = map.get(k)
      if (!previous || (RANK[b.status ?? ''] || 0) > (RANK[previous.status ?? ''] || 0)) map.set(k, b)
    }
  }
  return map
}

export function findIn(index: BookIndex, book: Partial<Book>): Partial<Book> | undefined {
  return keys(book)
    .map((k) => index.get(k))
    .filter((b): b is Partial<Book> => Boolean(b))
    .sort((a, b) => (RANK[b.status ?? ''] || 0) - (RANK[a.status ?? ''] || 0))[0]
}

export function uniqueBooks<T extends Partial<Book>>(books: T[]): T[] {
  const seen = new Set<string>()
  return books.filter((b) => {
    const ids = keys(b)
    if (ids.some((id) => seen.has(id))) return false
    ids.forEach((id) => seen.add(id))
    return true
  })
}

export function interleave<T>(first: T[], second: T[]): T[] {
  const mixed: T[] = []
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    if (first[i]) mixed.push(first[i])
    if (second[i]) mixed.push(second[i])
  }
  return mixed
}

/**
 * Score candidate books by shared authors and subjects with the catalog,
 * weighting highly rated books and penalising authors/topics rated low.
 */
export function localRecommendations(books: Partial<Book>[], candidates: Partial<Book>[] = starterBooks()): Suggestion[] {
  const owned = indexBooks(books)
  const sourceIndex = indexBooks(candidates)
  const topics = new Map<string, { weight: number; title: string }>()
  const authors = new Map<string, { weight: number; title: string }>()
  const avoided = new Map<string, number>()
  const avoidedTopics = new Map<string, number>()
  const knownAuthorKeys = new Set<string>()

  for (const b of books) {
    const rating = Number(b.rating) || 0
    const importance = rating === 5 ? 4 : rating === 4 ? 3 : rating === 3 ? 1.5 : 1
    const weight = b.status === 'wishlist' ? importance * 0.4 : importance
    const low = rating > 0 && rating < 3
    const genreList = [...new Set([...(b.subjects || []), ...(findIn(sourceIndex, b)?.subjects || [])].map(norm))]
    for (const key of authorKeys(b.author)) {
      knownAuthorKeys.add(key)
      if (low) {
        avoided.set(key, Math.max(avoided.get(key) || 0, 5 - rating))
        continue
      }
      const prior = authors.get(key)
      if (!prior || weight > prior.weight) authors.set(key, { weight, title: b.title || '' })
    }
    for (const topic of genreList) {
      if (!topic) continue
      if (low) {
        avoidedTopics.set(topic, Math.max(avoidedTopics.get(topic) || 0, (4 - rating) / 2))
        continue
      }
      const previous = topics.get(topic)
      if (!previous || weight > previous.weight) topics.set(topic, { weight, title: b.title || '' })
    }
  }

  const scored: Suggestion[] = []
  for (const b of candidates.filter((c) => !findIn(owned, c))) {
    const author = nameKey(b.author)
    const sameAuthor = authors.get(author)
    const hits = (b.subjects || [])
      .map((label) => ({ label, seed: topics.get(norm(label)) }))
      .filter((h): h is { label: string; seed: { weight: number; title: string } } => Boolean(h.seed))
      .sort((x, y) => y.seed.weight - x.seed.weight)
    const penalty =
      (avoided.get(author) || 0) + Math.max(0, ...(b.subjects || []).map((s) => avoidedTopics.get(norm(s)) || 0))
    const score =
      (sameAuthor ? 1.5 * sameAuthor.weight : 0) + hits.slice(0, 3).reduce((sum, hit) => sum + hit.seed.weight, 0) - penalty
    if ((!sameAuthor && !hits.length) || score <= 0) continue
    const reason = hits.length
      ? `Shares “${hits[0].label}” with ${hits[0].seed.title}.`
      : `Another book by ${b.author}, author of ${sameAuthor!.title}.`
    scored.push({ ...b, title: b.title || '', author: b.author || '', status: undefined, score, reason })
  }
  scored.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.title.localeCompare(b.title))
  const adjacent = scored.filter((b) => !knownAuthorKeys.has(nameKey(b.author)))
  const familiar = scored.filter((b) => knownAuthorKeys.has(nameKey(b.author)))
  return interleave(adjacent, familiar)
}

export function editorialPicks(books: Partial<Book>[]): Suggestion[] {
  const owned = indexBooks(books)
  return STARTER_DISCOVER.filter((b) => !findIn(owned, b)).map((b) => ({
    ...b,
    title: b.title,
    author: b.author,
    reason: (b.subjects || []).slice(0, 2).join(' · ')
  }))
}
