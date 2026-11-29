/**
 * Recommendation sources. Each one gathers raw candidates; ranking and the
 * reasons shown to the reader are computed centrally in @shared/recs so
 * every source is judged by the same library-based signals.
 *
 * Keyless sources (on by default): Open Library authors + subjects, Google
 * Books (author fallback), Wikidata series, the bundled reading lists.
 * Optional, key-based: New York Times bestseller lists.
 */
import { toIsbn13 } from '@shared/isbn'
import { authorKey } from '@shared/records'
import { LibraryIndex, matchTitle, type Candidate, type Profile } from '@shared/recs'
import { STARTER_CHECKED, STARTER_DISCOVER, STARTER_WANTED } from '@shared/starter'
import type { SavedBook } from '@shared/types'
import type { CachedHttp } from '../http'
import { cleanTitle, subjectList } from '../lookup'


export type KeyName = 'nyt' | 'anthropic'

export interface SourceContext {
  books: SavedBook[]
  profile: Profile
  http: CachedHttp
  key(name: KeyName): string | null
  /** Open Library work ids discovered for library books that lacked one (bookId → OLxxxW). */
  workKeys: Map<string, string>
}

export interface RecommendationSource {
  id: string
  label: string
  description: string
  requiresKey?: KeyName
  defaultEnabled: boolean
  collect(ctx: SourceContext): Promise<Candidate[]>
}

const DAY = 24 * 3600_000
const OL = 'https://openlibrary.org'
const workId = (key: unknown) => String(key || '').replace(/\/$/, '').split('/').pop()!.toUpperCase()

/* ------------------------------------------------ author bibliographies */

interface OlSearchDoc {
  key?: string
  title?: string
  author_name?: string[]
  cover_i?: number
  first_publish_year?: number
  subject?: string[]
  edition_count?: number
  ratings_count?: number
  language?: string[]
  isbn?: string[]
}

function popularity(editions = 0, ratings = 0): number {
  return Math.min(1, Math.log10(1 + editions) / 2.2 * 0.6 + Math.log10(1 + ratings) / 3 * 0.4)
}

/** One author's books from Open Library, falling back to Google Books. */
export async function authorBibliography(http: CachedHttp, name: string, limit = 80, cacheOnly = false): Promise<Candidate[]> {
  const target = authorKey(name)
  try {
    const params = new URLSearchParams({
      author: name,
      sort: 'editions',
      limit: String(limit),
      fields: 'key,title,author_name,cover_i,first_publish_year,subject,edition_count,ratings_count,language'
    })
    const { data } = await http.json<{ docs?: OlSearchDoc[] }>(`${OL}/search.json?${params}`, { ttlMs: 7 * DAY, cacheOnly })
    const docs = (data?.docs ?? []).filter((d) => d.title && (d.author_name ?? []).some((a) => authorKey(a) === target))
    if (docs.length) {
      return docs
        // Works only published in other languages are translations, not new books.
        .filter((d) => !d.language?.length || d.language.includes('eng'))
        .map((d) => ({
          title: cleanTitle(d.title!),
          author: (d.author_name ?? [name]).join('; '),
          workKey: d.key ? `/works/${workId(d.key)}` : undefined,
          coverId: Number(d.cover_i) > 0 ? Number(d.cover_i) : null,
          year: d.first_publish_year || '',
          subjects: subjectList(d.subject?.slice(0, 40)).slice(0, 16),
          popularity: popularity(d.edition_count, d.ratings_count),
          sources: ['openlibrary-authors']
        }))
    }
  } catch (error) {
    if ((error as { offline?: boolean; notCached?: boolean }).offline || (error as { notCached?: boolean }).notCached) throw error
  }
  return googleAuthor(http, name, cacheOnly)
}

interface GoogleVolume {
  volumeInfo?: {
    title?: string
    subtitle?: string
    authors?: string[]
    publishedDate?: string
    categories?: string[]
    imageLinks?: { thumbnail?: string }
    industryIdentifiers?: { type: string; identifier: string }[]
    ratingsCount?: number
    language?: string
  }
}

async function googleAuthor(http: CachedHttp, name: string, cacheOnly = false): Promise<Candidate[]> {
  const q = encodeURIComponent(`inauthor:"${name}"`)
  const { data } = await http.json<{ items?: GoogleVolume[] }>(
    `https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=40&printType=books&langRestrict=en&orderBy=relevance`,
    { ttlMs: 7 * DAY, cacheOnly }
  )
  const target = authorKey(name)
  return (data?.items ?? [])
    .map((i) => i.volumeInfo)
    .filter((v): v is NonNullable<GoogleVolume['volumeInfo']> => Boolean(v?.title && (v.authors ?? []).some((a) => authorKey(a) === target)))
    .map((v) => ({
      title: cleanTitle(v.title!),
      author: (v.authors ?? [name]).join('; '),
      isbn: toIsbn13(v.industryIdentifiers?.find((x) => x.type === 'ISBN_13')?.identifier) || undefined,
      coverUrl: v.imageLinks?.thumbnail?.replace(/^http:/, 'https:').replace(/&edge=curl/, ''),
      year: (v.publishedDate || '').slice(0, 4),
      subjects: subjectList(v.categories),
      popularity: Math.min(1, Math.log10(1 + (v.ratingsCount ?? 0)) / 3),
      sources: ['google-authors']
    }))
}

export const openLibraryAuthors: RecommendationSource = {
  id: 'openlibrary-authors',
  label: 'More by authors in your library',
  description: 'Looks up the books of every author in your library on Open Library (Google Books if Open Library has none).',
  defaultEnabled: true,
  async collect(ctx) {
    const authors = [...ctx.profile.authors.values()].filter((a) => a.affinity > 0).sort((a, b) => b.affinity - a.affinity).slice(0, 25)
    const out: Candidate[] = []
    for (const a of authors) {
      const list = await authorBibliography(ctx.http, a.name)
      out.push(...list)
      // Remember Open Library work ids for library books, so series lookups can use them.
      const mine = ctx.books.filter((b) => !b.workKey && String(b.author).split(/\s*;\s*/).some((n) => authorKey(n) === authorKey(a.name)))
      for (const b of mine) {
        const match = list.find((c) => c.workKey && matchTitle(c.title) === matchTitle(b.title))
        if (match?.workKey) ctx.workKeys.set(b.id, workId(match.workKey))
      }
    }
    return out
  }
}

/* --------------------------------------------------------- subjects */

interface OlSubjectWork {
  key?: string
  title?: string
  authors?: { name: string }[]
  cover_id?: number
  first_publish_year?: number
  edition_count?: number
  subject?: string[]
}

export const openLibrarySubjects: RecommendationSource = {
  id: 'openlibrary-subjects',
  label: 'Books on the subjects in your library',
  description: 'Finds well-loved books about the topics that appear most in your library (Open Library subjects).',
  defaultEnabled: true,
  async collect(ctx) {
    const subjects = [...ctx.profile.subjects.values()].filter((s) => s.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, 6)
    const out: Candidate[] = []
    for (const s of subjects) {
      const slug = s.label.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')
      if (!slug) continue
      const { data } = await ctx.http.json<{ works?: OlSubjectWork[] }>(`${OL}/subjects/${encodeURIComponent(slug)}.json?limit=40`, { ttlMs: 7 * DAY })
      for (const w of data?.works ?? []) {
        if (!w.title || !w.authors?.length) continue
        out.push({
          title: cleanTitle(w.title),
          author: w.authors.map((a) => a.name).join('; '),
          workKey: w.key ? `/works/${workId(w.key)}` : undefined,
          coverId: Number(w.cover_id) > 0 ? Number(w.cover_id) : null,
          year: w.first_publish_year || '',
          // Tag each work with the subject it was found under so it matches the library.
          subjects: [s.label, ...subjectList(w.subject?.slice(0, 20))],
          popularity: popularity(w.edition_count),
          sources: ['openlibrary-subjects']
        })
      }
    }
    return out
  }
}

/* ----------------------------------------------------------- series */

interface SparqlBinding {
  [name: string]: { value: string } | undefined
}

export function seriesQuery(workIds: string[]): string {
  const values = workIds.map((id) => `"${id.replace(/[^A-Z0-9]/gi, '')}"`).join(' ')
  return `SELECT ?olid ?series ?seriesLabel ?member ?memberLabel ?ordinal ?memberOl ?authorLabel WHERE {
  VALUES ?olid { ${values} }
  ?work wdt:P648 ?olid ; wdt:P179 ?series .
  ?member wdt:P179 ?series .
  OPTIONAL { ?member p:P179 ?st . ?st ps:P179 ?series ; pq:P1545 ?ordinal . }
  OPTIONAL { ?member wdt:P648 ?memberOl . }
  OPTIONAL { ?member wdt:P50 ?author . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
} LIMIT 3000`
}

/** Turn SPARQL rows into candidates for the unowned members of each series the reader has started. */
export function seriesCandidates(rows: SparqlBinding[], books: SavedBook[], ownedWorkIds: Set<string>): Candidate[] {
  const library = new LibraryIndex(books.filter((b) => b.status !== 'wishlist'))
  const series = new Map<string, { name: string; members: Map<string, { title: string; author: string; position?: number; ol?: string }> }>()
  for (const r of rows) {
    const sid = r.series?.value
    const mid = r.member?.value
    const title = r.memberLabel?.value
    if (!sid || !mid || !title || /^Q\d+$/.test(title)) continue
    const s = series.get(sid) ?? { name: r.seriesLabel?.value ?? '', members: new Map() }
    if (/^Q\d+$/.test(s.name)) s.name = ''
    series.set(sid, s)
    const m = s.members.get(mid) ?? { title, author: '' }
    if (r.authorLabel?.value && !/^Q\d+$/.test(r.authorLabel.value)) m.author = m.author || r.authorLabel.value
    const ord = parseFloat(r.ordinal?.value ?? '')
    if (Number.isFinite(ord)) m.position = ord
    if (r.memberOl?.value) m.ol = r.memberOl.value.toUpperCase()
    s.members.set(mid, m)
  }
  const out: Candidate[] = []
  for (const s of series.values()) {
    if (!s.name) continue
    const members = [...s.members.values()]
    const owned = members.filter((m) => (m.ol && ownedWorkIds.has(m.ol)) || library.has({ title: m.title, author: m.author }))
    const ownedPositions = owned.map((m) => m.position).filter((p): p is number => p !== undefined)
    if (!owned.length) continue
    for (const m of members) {
      if (owned.includes(m) || m.position === undefined) continue
      out.push({
        title: cleanTitle(m.title),
        author: m.author,
        workKey: m.ol ? `/works/${m.ol}` : undefined,
        series: { name: s.name.replace(/\s+series$/i, ''), position: m.position, ownedPositions },
        sources: ['wikidata-series']
      })
    }
  }
  return out
}

export const wikidataSeries: RecommendationSource = {
  id: 'wikidata-series',
  label: 'Next and missing books in your series',
  description: 'Uses Wikidata’s series and volume numbers to find the next book, or gaps, in series you’ve started.',
  defaultEnabled: true,
  async collect(ctx) {
    const ids = new Set<string>()
    for (const b of ctx.books) {
      if (b.status === 'wishlist') continue
      const id = b.workKey ? workId(b.workKey) : ctx.workKeys.get(b.id)
      if (id && /^OL\d+W$/.test(id)) ids.add(id)
    }
    const list = [...ids]
    const rows: SparqlBinding[] = []
    for (let i = 0; i < list.length && i < 400; i += 60) {
      const chunk = list.slice(i, i + 60).sort()
      const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(seriesQuery(chunk))}`
      const { data } = await ctx.http.json<{ results?: { bindings?: SparqlBinding[] } }>(url, {
        ttlMs: 14 * DAY,
        headers: { Accept: 'application/sparql-results+json' }
      })
      rows.push(...(data?.results?.bindings ?? []))
    }
    return seriesCandidates(rows, ctx.books, ids)
  }
}

/* ------------------------------------------------------ NYT (keyed) */

interface NytBook {
  title?: string
  author?: string
  primary_isbn13?: string
  book_image?: string
  rank?: number
}

const NYT_LISTS: [string, string][] = [
  ['combined-print-and-e-book-fiction', 'Fiction'],
  ['hardcover-fiction', 'Hardcover Fiction'],
  ['hardcover-nonfiction', 'Hardcover Nonfiction']
]

export const nytBestsellers: RecommendationSource = {
  id: 'nyt-bestsellers',
  label: 'New York Times bestsellers',
  description: 'Adds this week’s bestseller lists. Needs a free NYT Books API key.',
  requiresKey: 'nyt',
  // Key-based sources are off until the reader adds a key (which switches them on).
  defaultEnabled: false,
  async collect(ctx) {
    const key = ctx.key('nyt')
    if (!key) return []
    const out: Candidate[] = []
    for (const [list, label] of NYT_LISTS) {
      const { data } = await ctx.http.json<{ results?: { books?: NytBook[] } }>(
        `https://api.nytimes.com/svc/books/v3/lists/current/${list}.json?api-key=${encodeURIComponent(key)}`,
        { ttlMs: DAY, cacheKey: `nyt:${list}` }
      )
      for (const b of data?.results?.books ?? []) {
        if (!b.title) continue
        out.push({
          title: titleCase(b.title),
          author: (b.author || '').replace(/\s+and\s+/g, '; '),
          isbn: toIsbn13(b.primary_isbn13) || undefined,
          coverUrl: /^https:\/\//.test(b.book_image ?? '') ? b.book_image : undefined,
          trending: { list: label, rank: b.rank ?? 15 },
          popularity: 1 - Math.min(14, (b.rank ?? 15) - 1) / 15,
          sources: ['nyt-bestsellers']
        })
      }
    }
    return out
  }
}

const titleCase = (t: string) => cleanTitle(t.toLowerCase().replace(/(^|[\s:—-])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase()))

/* -------------------------------------------------- bundled lists */

export const bundledLists: RecommendationSource = {
  id: 'bundled-lists',
  label: 'Bookroom’s reading list',
  description: 'The included editorial picks and the Danielle Steel checklist. Works offline.',
  defaultEnabled: true,
  async collect() {
    return [...STARTER_DISCOVER, ...STARTER_WANTED, ...STARTER_CHECKED].map((b) => ({
      title: b.title,
      author: b.author,
      isbn: b.isbn,
      subjects: b.subjects,
      source: b.source,
      sources: ['bundled-lists']
    }))
  }
}

export const ALL_SOURCES: RecommendationSource[] = [openLibraryAuthors, wikidataSeries, openLibrarySubjects, nytBestsellers, bundledLists]
