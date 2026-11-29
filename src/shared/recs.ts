/**
 * Library-based recommendations: matching/dedupe against the catalog, a
 * reader profile built from every book in the library (however it was
 * added), and transparent weighted scoring with a plain-English reason.
 *
 * Sources only gather raw candidates; every signal (author affinity,
 * subjects, series gaps, popularity) is computed here so all sources are
 * ranked the same way.
 */
import { toIsbn13 } from './isbn'
import { authorKey, readStatusOf } from './records'
import { STARTER_CHECKED, STARTER_WANTED } from './starter'
import type { Book } from './types'

/* ------------------------------------------------------------- types */

export interface Candidate {
  title: string
  author: string
  isbn?: string
  workKey?: string
  coverId?: number | null
  coverUrl?: string
  year?: string | number
  subjects?: string[]
  /** Series membership, when a source knows it (e.g. Wikidata). */
  series?: { name: string; position?: number; ownedPositions?: number[] }
  /** 0..1 popularity hint from the source (edition counts, bestseller rank…). */
  popularity?: number
  /** A bestseller list entry, from an optional source. */
  trending?: { list: string; rank: number }
  /** Source ids that produced this candidate. */
  sources: string[]
  source?: string
}

export type RecCategory = 'series' | 'author' | 'library' | 'trending'

export interface Recommendation extends Candidate {
  key: string
  score: number
  category: RecCategory
  reason: string
  /** Every reason that contributed, strongest first. */
  reasons: string[]
}

export interface Weights {
  author: number
  subject: number
  series: number
  popularity: number
  trending: number
  recency: number
}

export const DEFAULT_WEIGHTS: Weights = { author: 3, subject: 2, series: 5, popularity: 0.8, trending: 1.2, recency: 0.4 }

/* ---------------------------------------------------------- matching */

const ARTICLES = /^(?:the|a|an|le|la|les|el|der|die|das)\s+/
const EDITION_WORDS =
  /\b(?:a novel|a memoir|a thriller|large print|large type|unabridged|abridged|deluxe|illustrated|anniversary|collector'?s|special|movie tie[- ]in|tie[- ]in|reprint|paperback|hardcover|mass market|edition|ed\.)\b/g

function fold(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’‘ʼ]/g, '')
}

/** Normalise a title for matching editions: drop series tags, subtitles and edition words. */
export function matchTitle(title: unknown): string {
  let t = fold(title)
  t = t.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // "(Outlander, #1)", "[Large Print]"
  t = t.split(/\s[:;—–-]\s|:\s/)[0] // subtitle
  t = t.replace(EDITION_WORDS, ' ')
  t = t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  t = t.replace(ARTICLES, '')
  return t.trim()
}

/** Collections that duplicate books the reader may already have. */
export function isOmnibus(title: unknown): boolean {
  const t = fold(title)
  return (
    /\b(?:box(?:ed)? set|omnibus|boxset|collection set|complete (?:series|collection|novels)|trilogy set|bundle)\b/.test(t) ||
    /\b(?:books?|novels?|volumes?)\s+\d+\s*(?:-|–|to|&|and|through)\s*\d+\b/.test(t) ||
    /\b\d+\s+(?:books?|novels?)\s+in\s+(?:1|one)\b/.test(t) ||
    /\b(?:three|four|five|\d)[- ]book (?:set|collection)\b/.test(t)
  )
}

/** Titles mostly in a non-Latin script are usually translations of an owned original. */
export function isForeignScript(title: unknown): boolean {
  const letters = String(title ?? '').match(/\p{L}/gu) || []
  if (!letters.length) return true
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length
  return latin / letters.length < 0.6
}

const workId = (key: unknown) => String(key || '').replace(/\/$/, '').split('/').pop()!.toUpperCase()

function firstAuthor(author: unknown): string {
  return authorKey(String(author || '').split(/\s*;\s*/)[0])
}

/** All identity keys of a book or candidate. */
export function identityKeys(b: { title?: unknown; author?: unknown; isbn?: unknown; workKey?: unknown }): string[] {
  const keys: string[] = []
  const isbn = toIsbn13(b.isbn)
  if (isbn) keys.push('i:' + isbn)
  const work = b.workKey ? workId(b.workKey) : ''
  if (work) keys.push('w:' + work)
  const title = matchTitle(b.title)
  const author = firstAuthor(b.author)
  if (title && author) keys.push(`t:${title}|${author}`)
  else if (title) keys.push(`t:${title}|`)
  return keys
}

/** The stable key used for "not interested" and dedupe. */
export function recKey(b: { title?: unknown; author?: unknown; isbn?: unknown; workKey?: unknown }): string {
  const title = matchTitle(b.title)
  const author = firstAuthor(b.author)
  return title ? `t:${title}|${author}` : identityKeys(b)[0] || ''
}

export class LibraryIndex {
  private keys = new Set<string>()
  private byTitle = new Map<string, Set<string>>()

  constructor(books: Iterable<{ title?: unknown; author?: unknown; isbn?: unknown; workKey?: unknown }>, hiddenKeys: Iterable<string> = []) {
    for (const b of books) this.add(b)
    for (const k of hiddenKeys) this.keys.add(k)
  }

  add(b: { title?: unknown; author?: unknown; isbn?: unknown; workKey?: unknown }): void {
    for (const k of identityKeys(b)) this.keys.add(k)
    const title = matchTitle(b.title)
    if (title) {
      if (!this.byTitle.has(title)) this.byTitle.set(title, new Set())
      this.byTitle.get(title)!.add(firstAuthor(b.author))
    }
  }

  /** True when the library (or hidden list) already holds this work in any edition. */
  has(b: { title?: unknown; author?: unknown; isbn?: unknown; workKey?: unknown }): boolean {
    if (identityKeys(b).some((k) => this.keys.has(k))) return true
    // Same title with an author written differently ("J.K. Rowling" vs "Joanne Rowling").
    const title = matchTitle(b.title)
    const authors = title ? this.byTitle.get(title) : undefined
    if (!authors) return false
    const surname = firstAuthor(b.author).split(' ').pop()
    return [...authors].some((a) => !a || !surname || a.split(' ').pop() === surname)
  }
}

/* ----------------------------------------------------------- profile */

export interface AuthorAffinity {
  name: string
  owned: number
  wished: number
  rated: number
  avgRating: number
  favorites: number
  read: number
  hidden: number
  affinity: number
}

export interface SubjectAffinity {
  label: string
  weight: number
  seedTitle: string
}

export interface Profile {
  authors: Map<string, AuthorAffinity>
  subjects: Map<string, SubjectAffinity>
  size: number
}

const subjectKey = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const BORING_SUBJECTS = /^(?:fiction|general|literature|novels?|english fiction|american fiction|fiction general|large type books|reading level.*|nyt.*|accessible book|protected daisy|in library|open library.*|lending library)$/

/**
 * Weigh every author and subject in the library. Owned books count fully,
 * wish-list books at 40%; ratings, favourites and finished books add
 * weight; low ratings and "not interested" choices subtract it.
 */
export function buildProfile(books: Partial<Book>[], hidden: { author?: string }[] = []): Profile {
  const authors = new Map<string, AuthorAffinity>()
  const subjects = new Map<string, SubjectAffinity>()
  for (const b of books) {
    if (!b.title) continue
    const owned = b.status !== 'wishlist'
    const rating = Number(b.rating) || 0
    const base = owned ? 1 : 0.4
    const ratingBoost = rating ? (rating - 3) * 0.8 : 0
    const weight = Math.max(-2, base + ratingBoost + (b.favorite ? 2 : 0) + (readStatusOf(b) === 'read' ? 0.3 : 0))
    for (const name of String(b.author || '').split(/\s*;\s*/).filter(Boolean)) {
      const k = authorKey(name)
      if (!k) continue
      const a = authors.get(k) ?? { name, owned: 0, wished: 0, rated: 0, avgRating: 0, favorites: 0, read: 0, hidden: 0, affinity: 0 }
      if (owned) a.owned++
      else a.wished++
      if (rating) {
        a.avgRating = (a.avgRating * a.rated + rating) / (a.rated + 1)
        a.rated++
      }
      if (b.favorite) a.favorites++
      if (readStatusOf(b) === 'read') a.read++
      a.affinity += weight
      authors.set(k, a)
    }
    for (const label of b.subjects || []) {
      const k = subjectKey(label)
      if (!k || k.length < 3 || BORING_SUBJECTS.test(k)) continue
      const s = subjects.get(k)
      if (!s) subjects.set(k, { label, weight, seedTitle: b.title })
      else {
        if (weight > 0 && (rating >= 4 || b.favorite) && !subjects.get(k)!.seedTitle) s.seedTitle = b.title
        s.weight += weight
      }
    }
  }
  for (const h of hidden) {
    const a = h.author ? authors.get(authorKey(String(h.author).split(';')[0])) : undefined
    if (a) {
      a.hidden++
      a.affinity -= 0.5
    }
  }
  return { authors, subjects, size: books.length }
}

/* ----------------------------------------------------------- scoring */

const squash = (x: number, k: number) => (x <= 0 ? x / k : x / (x + k))

function listPositions(positions: number[]): string {
  const sorted = [...new Set(positions)].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const ranges: string[] = []
  let start = sorted[0]
  let prev = start
  for (const n of [...sorted.slice(1), Infinity]) {
    if (n === prev + 1) {
      prev = n
      continue
    }
    ranges.push(start === prev ? `${start}` : `${start}–${prev}`)
    start = prev = n
  }
  return ranges.length > 1 ? `${ranges.slice(0, -1).join(', ')} and ${ranges[ranges.length - 1]}` : ranges[0]
}

const quote = (t: string) => `“${t}”`

/** Score one candidate against the reader profile. Returns null when it shouldn't be shown at all. */
export function scoreCandidate(c: Candidate, profile: Profile, weights: Weights = DEFAULT_WEIGHTS, now = new Date()): Recommendation | null {
  const parts: { score: number; reason: string; category: RecCategory }[] = []

  // Series continuation: the strongest signal.
  if (c.series?.name && c.series.ownedPositions?.length) {
    const owned = c.series.ownedPositions
    const pos = c.series.position
    const next = pos !== undefined && pos === Math.max(...owned) + 1
    const gap = pos !== undefined && pos < Math.max(...owned)
    const s = weights.series * (next ? 1 : gap ? 0.85 : 0.6)
    const have = `you have book${owned.length > 1 ? 's' : ''} ${listPositions(owned)}`
    parts.push({
      score: s,
      category: 'series',
      reason: next
        ? `Next in the ${c.series.name} series — ${have}.`
        : gap
          ? `Missing from your ${c.series.name} series — ${have}.`
          : `Part of the ${c.series.name} series — ${have}.`
    })
  }

  // Author affinity.
  const names = String(c.author || '').split(/\s*;\s*/).filter(Boolean)
  const known = names.map((n) => profile.authors.get(authorKey(n))).filter((a): a is AuthorAffinity => Boolean(a))
  const best = known.sort((a, b) => b.affinity - a.affinity)[0]
  if (best) {
    if (best.rated && best.avgRating < 2.5 && best.affinity <= 0) return null // the reader dislikes this author
    const s = weights.author * squash(best.affinity, 3)
    const books = best.owned + best.wished
    const rating = best.rated >= 2 && best.avgRating >= 4 ? ` You rate them ${best.avgRating.toFixed(1)}★ on average.` : ''
    parts.push({
      score: s,
      category: 'author',
      reason:
        books >= 2 ? `Because you have ${books} books by ${best.name} in your library.${rating}` : `Because ${best.name} is in your library.${rating}`
    })
  }

  // Subject affinity.
  const hits = (c.subjects || [])
    .map((label) => profile.subjects.get(subjectKey(label)))
    .filter((s): s is SubjectAffinity => Boolean(s && s.weight > 0))
    .sort((a, b) => b.weight - a.weight)
  if (hits.length) {
    const total = hits.slice(0, 3).reduce((sum, h) => sum + h.weight, 0)
    const top = hits[0]
    parts.push({
      score: weights.subject * squash(total, 4),
      category: 'library',
      reason: `Because it’s in your library: ${quote(top.seedTitle)} — both are about ${top.label.toLowerCase()}.`
    })
  }

  if (c.trending) {
    parts.push({
      score: weights.trending * (1 - Math.min(14, c.trending.rank - 1) / 20),
      category: 'trending',
      reason: `#${c.trending.rank} on the New York Times ${c.trending.list} list.`
    })
  }

  if (!parts.length) return null
  let score = parts.reduce((sum, p) => sum + p.score, 0)
  score += weights.popularity * Math.max(0, Math.min(1, c.popularity ?? 0))
  const year = Number(String(c.year ?? '').slice(0, 4))
  if (year && now.getFullYear() - year <= 3) score += weights.recency
  if (score <= 0) return null

  parts.sort((a, b) => b.score - a.score)
  // A pure bestseller with no tie to the library stays in "trending"; anything
  // connected to the library is filed by its strongest library reason.
  const category = parts.find((p) => p.category !== 'trending')?.category ?? 'trending'
  return {
    ...c,
    key: recKey(c),
    score: Math.round(score * 1000) / 1000,
    category,
    reason: parts[0].reason,
    reasons: parts.map((p) => p.reason)
  }
}

/** Merge candidates for the same work from different sources. */
export function mergeCandidates(list: Candidate[]): Candidate[] {
  const out: Candidate[] = []
  const index = new Map<string, Candidate>()
  for (const c of list) {
    if (!c.title || isOmnibus(c.title) || isForeignScript(c.title)) continue
    const keys = identityKeys(c)
    const existing = keys.map((k) => index.get(k)).find(Boolean)
    if (existing) {
      existing.sources = [...new Set([...existing.sources, ...c.sources])]
      existing.subjects = [...new Set([...(existing.subjects || []), ...(c.subjects || [])])].slice(0, 40)
      existing.isbn ||= c.isbn
      existing.workKey ||= c.workKey
      existing.coverId ||= c.coverId
      existing.coverUrl ||= c.coverUrl
      existing.year ||= c.year
      existing.series ||= c.series
      existing.trending ||= c.trending
      existing.popularity = Math.max(existing.popularity ?? 0, c.popularity ?? 0)
      for (const k of identityKeys(existing)) index.set(k, existing)
      continue
    }
    const copy = { ...c, sources: [...c.sources] }
    out.push(copy)
    for (const k of keys) index.set(k, copy)
  }
  return out
}

/**
 * Rank a candidate pool for this library: drop anything already owned,
 * wished for or hidden (any edition), score, and keep authors varied.
 */
export function rankRecommendations(
  pool: Candidate[],
  books: Partial<Book>[],
  hidden: { key: string; author?: string }[] = [],
  options: { weights?: Weights; perAuthor?: number; limit?: number; now?: Date } = {}
): Recommendation[] {
  const library = new LibraryIndex(books, hidden.map((h) => h.key))
  const profile = buildProfile(books, hidden)
  const scored: Recommendation[] = []
  for (const c of mergeCandidates(pool)) {
    if (library.has(c)) continue
    const rec = scoreCandidate(c, profile, options.weights, options.now)
    if (rec) scored.push(rec)
  }
  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
  // Variety: cap books per author except series continuations.
  const perAuthor = options.perAuthor ?? 6
  const counts = new Map<string, number>()
  const result: Recommendation[] = []
  for (const r of scored) {
    const a = firstAuthor(r.author)
    const n = counts.get(a) ?? 0
    if (r.category !== 'series' && n >= perAuthor) continue
    counts.set(a, n + 1)
    result.push(r)
    if (options.limit && result.length >= options.limit) break
  }
  return result
}

/* ----------------------------------------------------- author checklist */

export interface ChecklistEntry {
  title: string
  author: string
  year?: string | number
  isbn?: string
  workKey?: string
  coverId?: number | null
  coverUrl?: string
  /** Owned / wish list / not in the library. */
  state: 'owned' | 'wishlist' | 'missing'
  bookId?: string
}

export interface ChecklistCounts {
  owned: number
  wishlist: number
  /** null until the author's bibliography has been downloaded. */
  missing: number | null
}

/** Add the bundled photographed checklist when the author is Danielle Steel. */
export function withBundledChecklist<T extends { title: string; author: string; isbn?: string }>(author: string, bibliography: T[]): (T | { title: string; author: string; isbn?: string })[] {
  if (authorKey(author) !== 'danielle steel') return bibliography
  return [...[...STARTER_WANTED, ...STARTER_CHECKED].map((b) => ({ title: b.title, author: 'Danielle Steel', isbn: b.isbn })), ...bibliography]
}

/** Owned / wish list / missing counts for one author; `bibliography` null = not downloaded yet. */
export function checklistCounts(author: string, bibliography: Omit<ChecklistEntry, 'state' | 'bookId'>[] | null, books: (Partial<Book> & { id?: string })[]): ChecklistCounts {
  const known = bibliography === null && authorKey(author) !== 'danielle steel' ? null : withBundledChecklist(author, bibliography ?? [])
  const entries = authorChecklist(known ?? [], books, author)
  return {
    owned: entries.filter((e) => e.state === 'owned').length,
    wishlist: entries.filter((e) => e.state === 'wishlist').length,
    missing: known === null ? null : entries.filter((e) => e.state === 'missing').length
  }
}

export type AuthorSort = 'missing' | 'az' | 'owned'

/** Order the checklist author list. Unknown missing counts sort after known ones. */
export function sortChecklistAuthors<T extends { name: string; counts: ChecklistCounts }>(list: T[], sort: AuthorSort): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  const surname = (n: string) => n.trim().split(/\s+/).pop() || n
  return [...list].sort((a, b) => {
    if (sort === 'az') return surname(a.name).localeCompare(surname(b.name), undefined, { sensitivity: 'base' }) || byName(a, b)
    if (sort === 'owned') return b.counts.owned - a.counts.owned || byName(a, b)
    const am = a.counts.missing ?? -1
    const bm = b.counts.missing ?? -1
    return bm - am || b.counts.owned - a.counts.owned || byName(a, b)
  })
}

/** Compare an author's bibliography with the library. */
export function authorChecklist(
  bibliography: Omit<ChecklistEntry, 'state' | 'bookId'>[],
  books: (Partial<Book> & { id?: string })[],
  author: string
): ChecklistEntry[] {
  const target = authorKey(author)
  const mine = books.filter((b) => String(b.author || '').split(/\s*;\s*/).some((n) => authorKey(n) === target))
  const entries: ChecklistEntry[] = []
  const seen = new LibraryIndex([])
  for (const item of mergeCandidates(bibliography.map((b) => ({ ...b, sources: ['bibliography'] })))) {
    if (seen.has(item)) continue
    seen.add(item)
    const match = mine.find((b) => new LibraryIndex([b]).has(item))
    entries.push({
      title: item.title,
      author: item.author,
      year: item.year,
      isbn: item.isbn,
      workKey: item.workKey,
      coverId: item.coverId,
      coverUrl: item.coverUrl,
      state: match ? (match.status === 'wishlist' ? 'wishlist' : 'owned') : 'missing',
      bookId: match?.id
    })
  }
  // Books in the library that the bibliography didn't list still count.
  for (const b of mine) {
    if (!seen.has(b)) {
      seen.add(b)
      entries.push({ title: b.title || '', author: b.author || '', year: b.year, isbn: b.isbn, state: b.status === 'wishlist' ? 'wishlist' : 'owned', bookId: b.id })
    }
  }
  return entries.sort((a, b) => (Number(String(a.year).slice(0, 4)) || 9999) - (Number(String(b.year).slice(0, 4)) || 9999) || a.title.localeCompare(b.title))
}
