/**
 * Book metadata lookups: Open Library first, Google Books as a fallback.
 * Results (including "not found") are cached in SQLite so rescans and
 * offline sessions stay fast. Runs in the main process — no CORS, and the
 * renderer never talks to the network except for cover images via the
 * cached cover protocol.
 */
import type { AuthorSearchResult } from '@shared/api'
import { isbn13To10, toIsbn13 } from '@shared/isbn'
import { interleave, type Suggestion } from '@shared/recommend'
import type { Book, LookupBook, LookupResult } from '@shared/types'

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
}>

export interface LookupCache {
  getCached<T>(key: string): { data: T; fetchedAt: number } | null
  setCached(key: string, data: unknown, fetchedAt?: number): void
}

export interface LookupOptions {
  fetch: FetchLike
  cache: LookupCache
  now?: () => number
  /** Minimum spacing between Open Library requests. */
  spacingMs?: number
  timeoutMs?: number
  /** Optional canned answers (tests / demo): ISBN → book or null. */
  fixtures?: Record<string, LookupBook | null>
  offline?: boolean
}

const OL = 'https://openlibrary.org'
const GOOGLE = 'https://www.googleapis.com/books/v1/volumes'
const FOUND_TTL = 60 * 24 * 3600_000
const MISSING_TTL = 3 * 24 * 3600_000
const SEARCH_TTL = 7 * 24 * 3600_000
const USER_AGENT = 'Bookroom/2.0 (personal library desktop app)'
const RESULT_FIELDS = 'key,title,author_name,author_key,cover_i,first_publish_year,subject'

export class NetworkError extends Error {
  constructor(
    message: string,
    readonly offline: boolean,
    readonly status = 0
  ) {
    super(message)
  }
}

interface OlDoc {
  key?: string
  title?: string
  author_name?: string[]
  cover_i?: number
  first_publish_year?: number
  subject?: string[]
  isbn?: string[]
}

const textKey = (value: unknown) =>
  String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const titleKey = (value: unknown) =>
  textKey(String(value || '').replace(/\s*[:(]\s*(?:a novel|a memoir|large print(?: edition)?)\)?\s*$/i, ''))

export function authorName(value: unknown): string {
  const name = String(value || '').split(';')[0].trim()
  const parts = name.split(/,\s*/)
  return parts.length === 2 && !/^(?:jr\.?|sr\.?|ii|iii|iv)$/i.test(parts[1]) ? `${parts[1]} ${parts[0]}` : name
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor', 'of', 'on', 'or', 'the', 'to', 'up', 'via', 'with', 'from', 'into'])

/**
 * Tidy catalog titles: drop "a novel" tags, fix " :" spacing, and title-case
 * Open Library's sentence-case titles ("The apartment" → "The Apartment").
 */
export function cleanTitle(raw: string): string {
  let title = String(raw || '')
    .replace(/\s+:/g, ':')
    .replace(/\s*[:(]\s*(?:a novel|a memoir|a thriller|large print(?: edition)?)\)?\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  // SHOUTED TITLES from some catalogs read better in title case.
  const letters = title.replace(/[^\p{L}]/gu, '')
  if (letters.length > 3 && letters === letters.toUpperCase()) title = title.toLowerCase().replace(/^(\p{L})/u, (c) => c.toUpperCase())
  const words = title.split(' ')
  const later = words.slice(1).filter((w) => /^\p{L}{3,}/u.test(w))
  if (later.length && later.every((w) => w === w.toLowerCase())) {
    title = words
      .map((w, i) => {
        const after = i > 0 && /[:—-]$/.test(words[i - 1])
        if (i > 0 && !after && SMALL_WORDS.has(w.toLowerCase())) return w.toLowerCase()
        return w.replace(/^(\p{Ll})/u, (c) => c.toUpperCase())
      })
      .join(' ')
  }
  return title
}

const yearOf = (value: unknown) => (String(value || '').match(/\b(?:1[0-9]{3}|20[0-9]{2})\b/) || [''])[0]

export function subjectList(values: unknown[] | undefined): string[] {
  const banned =
    /^(?:fiction|literature|novels?|bestsellers?|books?|fiction general|general|english|english fiction|american fiction|american literature|translations?\b.*|large (?:type|print).*|new york times bestseller.*|open library.*|accessible book.*|protected daisy.*|in library|internet archive.*|reading level.*|nyt.*|collection.*|lending library)$/
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values || []) {
    const key = textKey(value)
    if (!key || key.length < 4 || key.length > 72 || banned.test(key) || /\d{3}|[\\|<>]/.test(String(value)) || seen.has(key)) continue
    seen.add(key)
    result.push(String(value).trim())
  }
  return result
}

function mapDoc(doc: OlDoc | undefined): LookupBook | null {
  if (!doc || typeof doc.title !== 'string' || !doc.title.trim()) return null
  const names = Array.isArray(doc.author_name) ? doc.author_name.filter((v) => typeof v === 'string') : []
  const work = String(doc.key || '').match(/(?:^|\/)(OL\d+W)$/)
  return {
    title: cleanTitle(doc.title),
    author: names.join('; '),
    workKey: work ? `/works/${work[1]}` : '',
    subjects: subjectList(Array.isArray(doc.subject) ? doc.subject.slice(0, 40) : []).slice(0, 24),
    coverId: Number(doc.cover_i) > 0 ? Number(doc.cover_i) : null,
    year: doc.first_publish_year || ''
  }
}

export class LookupService {
  private nextStart = 0
  private retryAfter = 0
  private queue: Promise<void> = Promise.resolve()
  private pending = new Map<string, Promise<LookupResult>>()
  private now: () => number

  constructor(private opts: LookupOptions) {
    this.now = opts.now ?? Date.now
  }

  private async getJson(url: string, throttle: boolean): Promise<unknown> {
    if (this.opts.offline) throw new NetworkError('You appear to be offline.', true)
    if (throttle) {
      const slot = this.queue.then(async () => {
        const wait = Math.max(0, this.nextStart - this.now())
        if (wait) await new Promise((r) => setTimeout(r, wait))
        this.nextStart = this.now() + (this.opts.spacingMs ?? 1000)
      })
      this.queue = slot.catch(() => {})
      await slot
      if (this.now() < this.retryAfter) {
        throw new NetworkError('Open Library is limiting requests right now. Try again in a minute.', false, 429)
      }
    }
    let response
    try {
      response = await this.opts.fetch(url, {
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
      })
    } catch (error) {
      const name = (error as Error)?.name
      if (name === 'TimeoutError' || name === 'AbortError') throw new NetworkError('The book service took too long to respond.', false)
      throw new NetworkError('Bookroom couldn’t reach the internet. Check your connection.', true)
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'))
      this.retryAfter = this.now() + Math.max(60, Number.isFinite(seconds) ? seconds : 0) * 1000
      throw new NetworkError('Open Library is limiting requests right now. Try again in a minute.', false, 429)
    }
    if (response.status === 404) return null
    if (!response.ok) throw new NetworkError(`The book service returned an error (${response.status}).`, false, response.status)
    return response.json()
  }

  private async cachedJson(url: string, ttl: number): Promise<unknown> {
    const key = `url:${url}`
    const hit = this.opts.cache.getCached<unknown>(key)
    if (hit && this.now() - hit.fetchedAt < ttl) return hit.data
    try {
      const data = await this.getJson(url, url.startsWith(OL))
      this.opts.cache.setCached(key, data, this.now())
      return data
    } catch (error) {
      if (hit) return hit.data
      throw error
    }
  }

  /** Look up one edition by ISBN. Never throws. */
  isbn(value: string): Promise<LookupResult> {
    const isbn = toIsbn13(value)
    if (!isbn) return Promise.resolve({ status: 'error', message: 'That isn’t a valid ISBN.' })
    const inflight = this.pending.get(isbn)
    if (inflight) return inflight
    const run = this.lookupIsbn(isbn).finally(() => this.pending.delete(isbn))
    this.pending.set(isbn, run)
    return run
  }

  private async lookupIsbn(isbn: string): Promise<LookupResult> {
    if (this.opts.fixtures && isbn in this.opts.fixtures) {
      const book = this.opts.fixtures[isbn]
      return book ? { status: 'found', book: { ...book, isbn }, source: 'openlibrary' } : { status: 'not-found' }
    }
    const key = `isbn:${isbn}`
    const hit = this.opts.cache.getCached<LookupBook | null>(key)
    if (hit && this.now() - hit.fetchedAt < (hit.data ? FOUND_TTL : MISSING_TTL)) {
      return hit.data ? { status: 'found', book: hit.data, source: 'cache' } : { status: 'not-found' }
    }

    let failure: NetworkError | null = null
    let book: LookupBook | null = null
    let source: 'openlibrary' | 'google' = 'openlibrary'
    try {
      book = await this.openLibraryIsbn(isbn)
    } catch (error) {
      failure = error as NetworkError
    }
    if (!book && !failure?.offline) {
      try {
        book = await this.googleIsbn(isbn)
        if (book) source = 'google'
      } catch (error) {
        failure = failure ?? (error as NetworkError)
      }
    } else if (book && !book.coverId && !book.coverUrl) {
      // Open Library knows the edition but has no cover; Google often does.
      try {
        const google = await this.googleIsbn(isbn)
        if (google?.coverUrl) book.coverUrl = google.coverUrl
        if (google && !book.subjects?.length && google.subjects?.length) book.subjects = google.subjects
      } catch {
        /* cover is optional */
      }
    }

    if (book) {
      this.opts.cache.setCached(key, book, this.now())
      return { status: 'found', book, source }
    }
    if (hit?.data) return { status: 'found', book: hit.data, source: 'cache' }
    if (failure) {
      if (failure.offline) return { status: 'offline', message: failure.message }
      return failure.status === 429
        ? { status: 'error', message: failure.message, retryAfterMs: Math.max(5_000, this.retryAfter - this.now()) }
        : { status: 'error', message: failure.message }
    }
    this.opts.cache.setCached(key, null, this.now())
    return { status: 'not-found' }
  }

  private async openLibraryIsbn(isbn: string): Promise<LookupBook | null> {
    const label = `ISBN:${isbn}`
    const params = new URLSearchParams({ bibkeys: label, format: 'json', jscmd: 'data' })
    const records = (await this.getJson(`${OL}/api/books?${params}`, true)) as Record<string, OlEdition> | null
    const row = records?.[label]
    if (row && typeof row.title === 'string') {
      const names = (row.authors || []).map((a) => a.name).filter(Boolean)
      const cover = String(row.cover?.medium || row.cover?.large || row.cover?.small || '').match(/\/b\/id\/(\d+)/i)
      const work = String(row.works?.[0]?.key || '').match(/(?:^|\/)(OL\d+W)$/)
      const title = row.subtitle && !/large print/i.test(row.subtitle) ? `${row.title}: ${row.subtitle}` : row.title
      return {
        title: cleanTitle(title),
        author: names.join('; '),
        isbn,
        subjects: subjectList((row.subjects || []).map((s) => s.name)).slice(0, 24),
        coverId: cover ? Number(cover[1]) : null,
        year: yearOf(row.publish_date),
        workKey: work ? `/works/${work[1]}` : '',
        publisher: row.publishers?.[0]?.name || '',
        pages: Number(row.number_of_pages) || undefined
      }
    }
    // The search index sometimes knows editions the books API doesn't.
    const search = new URLSearchParams({ q: `isbn:${isbn}`, fields: `${RESULT_FIELDS},isbn`, limit: '3' })
    const result = (await this.getJson(`${OL}/search.json?${search}`, true)) as { docs?: OlDoc[] } | null
    const isbn10 = isbn13To10(isbn)
    const exact = result?.docs?.find((doc) => (doc.isbn || []).some((v) => v === isbn || v === isbn10))
    const mapped = mapDoc(exact)
    // A work-level cover and date might describe a different binding.
    return mapped ? { ...mapped, isbn, coverId: null, year: '' } : null
  }

  private async googleIsbn(isbn: string): Promise<LookupBook | null> {
    const data = (await this.getJson(`${GOOGLE}?q=isbn:${isbn}&maxResults=3`, false)) as { items?: GoogleItem[] } | null
    const isbn10 = isbn13To10(isbn)
    const item = data?.items?.find((it) =>
      (it.volumeInfo?.industryIdentifiers || []).some((id) => id.identifier === isbn || id.identifier === isbn10)
    )
    const info = item?.volumeInfo
    if (!info?.title) return null
    const image = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || ''
    return {
      title: cleanTitle(info.subtitle ? `${info.title}: ${info.subtitle}` : info.title),
      author: (info.authors || []).join('; '),
      isbn,
      subjects: subjectList(info.categories).slice(0, 12),
      year: yearOf(info.publishedDate),
      coverId: null,
      coverUrl: image ? image.replace(/^http:/, 'https:').replace(/&edge=curl/, '') : '',
      publisher: info.publisher || '',
      pages: Number(info.pageCount) || undefined
    }
  }

  private async findWorks(params: Record<string, string>): Promise<AuthorSearchResult> {
    const query = new URLSearchParams({ fields: RESULT_FIELDS, ...params })
    const resp = (await this.cachedJson(`${OL}/search.json?${query}`, SEARCH_TTL)) as { docs?: OlDoc[]; numFound?: number } | null
    if (!resp || !Array.isArray(resp.docs)) throw new NetworkError('Open Library did not return a book list.', false)
    return { books: resp.docs.map(mapDoc).filter((b): b is LookupBook => Boolean(b)), total: Number(resp.numFound) || 0 }
  }

  async author(name: string, page = 1): Promise<AuthorSearchResult> {
    const author = authorName(name)
    if (!author) return { books: [], total: 0 }
    return this.findWorks({ author, page: String(Math.max(1, Math.floor(page) || 1)), limit: '24', lang: 'en' })
  }

  private async enrich(seed: Partial<Book>): Promise<string[]> {
    const subjects = subjectList(seed.subjects)
    if (subjects.length || !seed.title) return subjects
    const params: Record<string, string> = { title: seed.title, limit: '3' }
    if (seed.author) params.author = authorName(seed.author)
    const result = await this.findWorks(params)
    const hit = result.books.find(
      (b) =>
        titleKey(b.title) === titleKey(seed.title) && (!seed.author || textKey(authorName(b.author)) === textKey(authorName(seed.author)))
    )
    return subjectList(hit?.subjects)
  }

  /** Online suggestions: more by up to two favourite authors, plus books sharing their subjects. */
  async recommend(books: Partial<Book>[]): Promise<Suggestion[]> {
    const entries = books.filter((b) => b && typeof b.title === 'string')
    const positives = entries
      .filter((b) => b.status !== 'wishlist' && (!Number(b.rating) || Number(b.rating) >= 3))
      .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0))
    const seeds: Partial<Book>[] = []
    for (const book of positives) {
      const name = authorName(book.author)
      if (!name || seeds.some((o) => textKey(authorName(o.author)) === textKey(name))) continue
      seeds.push(book)
      if (seeds.length === 2) break
    }
    if (!seeds.length) return []
    const seenTitles = new Set(entries.map((b) => titleKey(b.title)))
    const seenKeys = new Set(entries.map((b) => String(b.workKey || '').split('/').pop()).filter(Boolean))
    const knownAuthors = new Set(
      entries.flatMap((b) => String(b.author || '').split(';').map((n) => textKey(authorName(n)))).filter(Boolean)
    )
    const same: Suggestion[] = []
    const adjacent: Suggestion[] = []
    let failure: unknown = null
    let success = false
    const add = (bucket: Suggestion[], book: LookupBook, reason: string) => {
      const title = titleKey(book.title)
      const key = String(book.workKey || '').split('/').pop()
      if (!title || seenTitles.has(title) || (key && seenKeys.has(key))) return false
      seenTitles.add(title)
      if (key) seenKeys.add(key)
      bucket.push({ ...book, reason })
      return true
    }
    for (const seed of seeds) {
      const name = authorName(seed.author)
      try {
        const { books: suggested } = await this.author(name)
        success = true
        let count = 0
        for (const book of suggested) {
          if (!book.author.split(';').some((a) => textKey(authorName(a)) === textKey(name))) continue
          if (add(same, book, `Another book by ${name}, author of ${seed.title}.`) && ++count === 3) break
        }
        const subjects = await this.enrich(seed)
        if (!subjects.length) continue
        const subject = subjects[0]
        const related = await this.findWorks({ q: `subject:"${textKey(subject)}" AND language:eng`, limit: '24', lang: 'en' })
        let otherCount = 0
        for (const book of related.books) {
          if (!book.author || book.author.split(';').every((a) => knownAuthors.has(textKey(authorName(a))))) continue
          if (add(adjacent, book, `Shares the subject “${subject}” with ${seed.title}.`) && ++otherCount === 3) break
        }
      } catch (error) {
        failure = error
        if (error instanceof NetworkError && (error.status === 429 || error.offline)) break
      }
    }
    if (!success && failure) throw failure
    return interleave(same, adjacent)
  }
}

interface OlEdition {
  title?: string
  subtitle?: string
  authors?: { name: string }[]
  subjects?: { name: string }[]
  cover?: { small?: string; medium?: string; large?: string }
  publish_date?: string
  works?: { key: string }[]
  publishers?: { name: string }[]
  number_of_pages?: number
}

interface GoogleItem {
  volumeInfo?: {
    title?: string
    subtitle?: string
    authors?: string[]
    publishedDate?: string
    categories?: string[]
    publisher?: string
    pageCount?: number
    imageLinks?: { thumbnail?: string; smallThumbnail?: string }
    industryIdentifiers?: { type: string; identifier: string }[]
  }
}
