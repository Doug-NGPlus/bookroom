/**
 * Catalog record logic ported from the legacy single-file app: text keys,
 * duplicate detection across editions, field merging and shelf placement.
 * Everything here is pure so it can run in the main process and in tests.
 */
import { toIsbn13 } from './isbn'
import type { Book, MergeResult, PlaceChoice, ReadStatus, ShelfPoint, Status } from './types'
import { STATUSES } from './types'

/** Remove a leading byte-order mark (Excel and Notepad add one). */
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

export function norm(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘ʼ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Reading status, falling back to the legacy combined status field. */
export function readStatusOf(book: Partial<Book>): ReadStatus {
  if (book.readStatus === 'read' || book.readStatus === 'reading' || book.readStatus === 'unread') return book.readStatus
  return book.status === 'read' ? 'read' : book.status === 'reading' ? 'reading' : 'unread'
}

const READ_RANK: Record<string, number> = { unread: 0, reading: 1, read: 2 }

/** Goodreads dates look like 2021/03/14; keep ISO YYYY-MM-DD. */
export function isoDate(value: string): string {
  const m = String(value || '').trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/)
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''
}

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

/* ------------------------------------------------------------------ locations */

const cleanLabel = (label: string): string => label.normalize('NFC').trim().replace(/\s+/g, ' ')

export function normalizeLocation(point: unknown): ShelfPoint | null {
  if (!point || typeof point !== 'object') return null
  const { section, shelf } = point as Record<string, unknown>
  if (typeof section !== 'string' || typeof shelf !== 'string') return null
  const s = cleanLabel(section)
  const h = cleanLabel(shelf)
  return s && h ? { section: s, shelf: h } : null
}

export function locationKey(point: ShelfPoint): string {
  return JSON.stringify([point.section.toLowerCase(), point.shelf.toLowerCase()])
}

export function sameLocation(a: unknown, b: unknown): boolean {
  const first = normalizeLocation(a)
  const second = normalizeLocation(b)
  return Boolean(first && second && locationKey(first) === locationKey(second))
}

export function uniqueLocations(points: Iterable<unknown>): ShelfPoint[] {
  const result: ShelfPoint[] = []
  const seen = new Set<string>()
  for (const value of points) {
    const point = normalizeLocation(value)
    if (!point) continue
    const key = locationKey(point)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(point)
  }
  return result
}

export function listLocations(book: Partial<Book> | null | undefined): ShelfPoint[] {
  return uniqueLocations(Array.isArray(book?.locations) ? book.locations : [])
}

export const displayLocation = (point: ShelfPoint): string => `${point.section} · ${point.shelf}`

/** Natural sort ("Shelf 2" before "Shelf 10"). */
export const compareNames = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/** "Shelf 3" → "Shelf 4"; returns "" when the name has no trailing number. */
export function incrementName(name: string): string {
  const match = /^(.*?)(\d+)$/u.exec(name)
  if (!match) return ''
  const n = Number(match[2])
  if (!Number.isSafeInteger(n + 1)) return ''
  return match[1] + String(n + 1).padStart(match[2].length, '0')
}

/** Suggest the next shelf/section name after `current` among `names`. */
export function nextName(current: string, names: string[], prefix: string): string {
  const numbered = incrementName(current)
  if (numbered) return numbered
  const folded = (v: string) => cleanLabel(v).toLowerCase()
  const index = names.findIndex((n) => folded(n) === folded(current))
  if (index >= 0 && index < names.length - 1) return names[index + 1]
  const taken = new Set(names.map(folded))
  let count = names.length + 1
  while (taken.has(folded(`${prefix} ${count}`))) count++
  return `${prefix} ${count}`
}

/* -------------------------------------------------------------- identity keys */

export function workKey(book: Partial<Book>): string {
  return String(book.workKey || '').trim().replace(/\/$/, '').split('/').pop()!.toLowerCase()
}

export function titleKey(title: unknown): string {
  return norm(String(title || '').replace(/\s*(?::\s*a novel|\(a novel\))\s*$/i, ''))
}

export function authorKey(name: unknown): string {
  return norm(String(name || '').replace(/^([^,]+),\s*([^,]+)$/, '$2 $1'))
}

function textKey(book: Partial<Book>): string {
  const title = titleKey(book.title)
  const author = authorKey(book.author)
  return title && author ? title + '\u001f' + author : ''
}

interface Ids {
  local: string
  isbn: string
  goodreads: string
  work: string
  text: string
}

const ID_KEYS: (keyof Ids)[] = ['local', 'isbn', 'goodreads', 'work', 'text']

function identifiers(book: Partial<Book>): Ids {
  return {
    local: String(book.id || '').trim(),
    isbn: toIsbn13(book.isbn),
    goodreads: String(book.goodreadsId || '').trim(),
    work: workKey(book),
    text: textKey(book)
  }
}

export function sameWork(a: Partial<Book>, b: Partial<Book>): boolean {
  const x = identifiers(a)
  const y = identifiers(b)
  return ID_KEYS.some((key) => x[key] && x[key] === y[key])
}

/** Same physical edition: matching id or ISBN, or the same work when ISBNs can't disagree. */
export function sameEdition(a: Partial<Book>, b: Partial<Book>): boolean {
  if (a.id && b.id && a.id === b.id) return true
  const ia = toIsbn13(a.isbn)
  const ib = toIsbn13(b.isbn)
  if (ia && ib) return ia === ib
  if (a.status === 'owned' && !ia && ib) return false
  return sameWork(a, b)
}

/* --------------------------------------------------------------------- merge */

const filled = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0)

const STATUS_RANK: Record<string, number> = { other: 0, wishlist: 1, reading: 2, read: 3, owned: 4 }

export function mergeFields(oldBook: Book, newBook: Partial<Book>): Book {
  const result: Book = { ...oldBook }
  for (const [key, value] of Object.entries(newBook)) {
    if (!filled(value)) continue
    if (key === 'subjects' || key === 'shelves' || key === 'upcs') {
      if (Array.isArray(value)) result[key] = [...new Set([...((result[key] as string[]) || []), ...value])]
    } else if (key === 'locations') {
      if (Array.isArray(value)) result.locations = uniqueLocations([...listLocations(result), ...value])
    } else if (key === 'status') {
      if ((STATUS_RANK[value as string] ?? -1) > (STATUS_RANK[result.status] ?? -1)) result.status = value as Status
    } else if (key === 'rating') {
      if (!Number(result.rating) && Number(value) > 0) result.rating = value as number
    } else if (key === 'readStatus') {
      if ((READ_RANK[value as string] ?? -1) > (READ_RANK[readStatusOf(result)] ?? -1)) result.readStatus = value as ReadStatus
    } else if (key === 'favorite') {
      if (value === true) result.favorite = true
    } else if (key === 'id' || key === 'addedAt' || key === 'updatedAt') {
      continue
    } else if (!filled(result[key])) {
      result[key] = value
    }
  }
  return result
}

/**
 * Merge incoming records into an existing catalog without creating duplicates.
 * Matching considers local id, ISBN, Goodreads id, Open Library work and
 * title+author, while refusing to collapse distinct editions.
 */
export function merge(
  existing: Book[],
  incoming: Partial<Book>[],
  onRecord?: (index: number) => void
): MergeResult {
  const books = existing.slice()
  const maps = Object.fromEntries(ID_KEYS.map((k) => [k, new Map<string, Set<number>>()])) as Record<
    keyof Ids,
    Map<string, Set<number>>
  >
  const editions = { work: new Map<string, Set<string>>(), text: new Map<string, Set<string>>() }
  const cached: Ids[] = []

  // A work-level match cannot tell which of several known editions an
  // ISBN-less entry is. Consider the full incoming batch.
  function noteEdition(ids: Ids) {
    if (!ids.isbn) return
    for (const key of ['work', 'text'] as const) {
      if (!ids[key]) continue
      const byValue = editions[key]
      if (!byValue.has(ids[key])) byValue.set(ids[key], new Set())
      byValue.get(ids[key])!.add(ids.isbn)
    }
  }
  function index(i: number) {
    const ids = identifiers(books[i])
    noteEdition(ids)
    cached[i] = ids
    for (const key of ID_KEYS) {
      const value = ids[key]
      if (!value) continue
      if (!maps[key].has(value)) maps[key].set(value, new Set())
      maps[key].get(value)!.add(i)
    }
  }
  for (let i = 0; i < books.length; i++) index(i)
  const incomingIds = incoming.map(identifiers)
  incomingIds.forEach(noteEdition)

  let added = 0
  let updated = 0
  incoming.forEach((incomingBook, rowIndex) => {
    const ids = incomingIds[rowIndex]
    let match = -1
    for (const key of ID_KEYS) {
      const value = ids[key]
      if (!value) continue
      const matches = maps[key].get(value)
      if (!matches) continue
      for (const i of matches) {
        const old = cached[i]
        if (ids.isbn && old.isbn && ids.isbn !== old.isbn) continue
        // A desired edition does not identify the edition of an owned, unscanned copy.
        if (
          (!old.isbn && ids.isbn && books[i].status === 'owned' && incomingBook.status === 'wishlist') ||
          (!ids.isbn && old.isbn && incomingBook.status === 'owned' && books[i].status === 'wishlist')
        )
          continue
        if (key === 'work' || key === 'text') {
          if (ids.goodreads && old.goodreads && ids.goodreads !== old.goodreads) continue
          if (ids.work && old.work && ids.work !== old.work) continue
          if (Boolean(ids.isbn) !== Boolean(old.isbn) && (editions[key].get(value)?.size ?? 0) > 1) continue
        }
        match = i
        break
      }
      if (match >= 0) break
    }
    if (match < 0) {
      const record = { ...incomingBook } as Book
      if (ids.isbn) record.isbn = ids.isbn
      if (Object.hasOwn(record, 'locations')) record.locations = listLocations(record)
      match = books.length
      books.push(record)
      index(match)
      added++
    } else {
      const merged = mergeFields(books[match], incomingBook)
      if (ids.isbn && !cached[match].isbn) merged.isbn = ids.isbn
      if (JSON.stringify(merged) !== JSON.stringify(books[match])) {
        books[match] = merged
        index(match)
        updated++
      }
    }
    onRecord?.(match)
  })
  return { books, added, updated }
}

export type PlaceOutcome =
  | { needsChoice: false; books: Book[]; index: number; added: number; updated: number; sameShelf: boolean }
  | { needsChoice: true; conflicts: ShelfPoint[] }

/**
 * Record an owned copy on a physical shelf. When the edition already lives on
 * another shelf the caller must choose to move it or add another copy.
 */
export function place(
  books: Book[],
  incoming: Partial<Book>,
  location: ShelfPoint,
  choice?: PlaceChoice | null
): PlaceOutcome {
  const point = normalizeLocation(location)
  if (!point) throw new Error('Choose a section and a shelf before placing the book.')
  const scan: Partial<Book> = { ...incoming, status: 'owned' }
  delete scan.locations
  let index = -1
  const result = merge(books, [scan], (i) => {
    index = i
  })
  const book = result.books[index]
  const current = listLocations(book)
  const sameShelf = current.some((p) => sameLocation(p, point))
  if (sameShelf) return { needsChoice: false, ...result, index, sameShelf }
  let next = current
  if (current.length) {
    if (choice?.mode === 'move' && current.some((p) => sameLocation(p, choice.from))) {
      next = current.filter((p) => !sameLocation(p, choice.from))
    } else if (choice?.mode !== 'copy') {
      return { needsChoice: true, conflicts: current }
    }
  }
  result.books[index] = { ...book, locations: [...next, point] }
  return { needsChoice: false, books: result.books, index, added: result.added, updated: result.added ? 0 : 1, sameShelf }
}

/* ------------------------------------------------------------------- imports */

export function csvRows(text: string): string[][] {
  text = stripBom(String(text ?? ''))
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (quoted || field === '') quoted = !quoted
      else field += ch
    } else if (!quoted && ch === ',') {
      row.push(field)
      field = ''
    } else if (!quoted && (ch === '\r' || ch === '\n')) {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else field += ch
  }
  if (quoted) throw new Error('The CSV ends inside a quoted field. Try exporting the complete file again.')
  if (row.length || field) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

export interface ParsedImport {
  kind: 'goodreads' | 'backup' | 'legacy-storage' | 'legacy-array'
  books: Book[]
  locations: ShelfPoint[]
  skipped: number
  warnings: string[]
}

export function parseGoodreadsCsv(text: string): ParsedImport {
  const rows = csvRows(text)
  const header = (rows.shift() || []).map(norm)
  if (!header.includes('title') || !header.includes('author')) {
    throw new Error('This CSV needs the Goodreads “Title” and “Author” column headers.')
  }
  const books: Book[] = []
  let skipped = 0
  for (const row of rows) {
    if (row.every((cell) => !cell.trim())) continue
    const get = (key: string) => (row[header.indexOf(key)] || '').trim()
    const title = get('title')
    const author = get('author')
    if (!title) {
      skipped++
      continue
    }
    const readShelf = get('exclusive shelf')
    const shelves = [...new Set([...get('bookshelves').split(','), readShelf].map((s) => s.trim()).filter(Boolean))]
    const shelfKeys = shelves.map(norm)
    let status: Status = 'other'
    if (Number(get('owned copies')) > 0 || shelfKeys.includes('owned')) status = 'owned'
    else if (norm(readShelf) === 'read') status = 'read'
    else if (norm(readShelf) === 'currently reading') status = 'reading'
    else if (shelfKeys.some((s) => ['wishlist', 'wish list', 'to buy', 'to read'].includes(s))) status = 'wishlist'
    const myRating = Number(get('my rating'))
    const pages = Number(get('number of pages'))
    const readKey = norm(readShelf)
    const readStatus: ReadStatus = readKey === 'read' ? 'read' : readKey === 'currently reading' ? 'reading' : 'unread'
    const dateRead = isoDate(get('date read'))
    const favorite = shelfKeys.some((s) => ['favorites', 'favourites', 'favorite', 'favourite'].includes(s))
    const book: Book = {
      title,
      author,
      isbn: toIsbn13(get('isbn13') || get('isbn 13')) || toIsbn13(get('isbn')),
      subjects: [],
      year: get('year published') || get('original publication year'),
      goodreadsId: get('book id'),
      status,
      rating: myRating >= 1 && myRating <= 5 ? myRating : 0,
      readShelf,
      shelves,
      readStatus
    }
    if (dateRead) book.dateRead = dateRead
    if (favorite) book.favorite = true
    const publisher = get('publisher')
    if (publisher) book.publisher = publisher
    if (pages > 0) book.pages = pages
    books.push(book)
  }
  return { kind: 'goodreads', books, locations: [], skipped, warnings: [] }
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Clean one record from a backup or legacy store. Returns null when the
 * record cannot be used (no title). Unknown scalar fields are preserved.
 */
export function sanitizeRecord(raw: unknown): Book | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  if (typeof input.title !== 'string' || !input.title.trim()) return null
  const book: Book = {
    title: input.title.trim(),
    author: typeof input.author === 'string' ? input.author.trim() : '',
    status: isStatus(input.status) ? input.status : 'other'
  }
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_KEYS.has(key) || key === 'title' || key === 'author' || key === 'status') continue
    if (key === 'locations') {
      const points = Array.isArray(value) ? uniqueLocations(value) : []
      if (points.length) book.locations = points
    } else if (key === 'shelves' || key === 'subjects' || key === 'upcs') {
      if (Array.isArray(value)) book[key] = value.filter((s): s is string => typeof s === 'string')
    } else if (key === 'isbn') {
      const isbn = toIsbn13(value)
      if (isbn) book.isbn = isbn
    } else if (key === 'rating') {
      const n = Number(value)
      if (Number.isInteger(n) && n >= 0 && n <= 5) book.rating = n
    } else if (key === 'source') {
      if (typeof value === 'string' && /^https?:\/\//i.test(value)) book.source = value
    } else if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      book[key] = value
    }
  }
  return book
}

function sanitizeAll(list: unknown[], warnings: string[]): { books: Book[]; skipped: number } {
  const books: Book[] = []
  let skipped = 0
  list.forEach((raw) => {
    const book = sanitizeRecord(raw)
    if (book) books.push(book)
    else skipped++
  })
  if (skipped) warnings.push(`${skipped} record${skipped === 1 ? '' : 's'} without a title could not be used.`)
  return { books, skipped }
}

const LEGACY_COLLECTION_KEY = 'bookroom.collection.v1'
const LEGACY_INVENTORY_KEY = 'bookroom.inventory.v1'

function maybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/**
 * Read any Bookroom data file:
 * - a backup from the old app or this one (`{app:"Bookroom", version:1|2, books, locations}`)
 * - a raw localStorage dump from the old app (`{"bookroom.collection.v1": "...", "bookroom.inventory.v1": "..."}`)
 * - the bare value of `bookroom.collection.v1` (an array of books)
 */
export function parseBookroomFile(text: string): ParsedImport {
  let data: unknown
  try {
    data = JSON.parse(stripBom(String(text)))
  } catch {
    throw new Error('This file does not contain valid JSON. Choose a Bookroom backup file.')
  }
  const warnings: string[] = []

  if (Array.isArray(data)) {
    const { books, skipped } = sanitizeAll(data, warnings)
    if (!books.length && data.length) throw new Error('None of the records in this file have a title.')
    return { kind: 'legacy-array', books, locations: uniqueLocations(books.flatMap(listLocations)), skipped, warnings }
  }
  if (!data || typeof data !== 'object') throw new Error('Choose a Bookroom backup file.')
  const object = data as Record<string, unknown>

  if (object.app === 'Bookroom') {
    if (![1, 2, 3].includes(Number(object.version)) || !Array.isArray(object.books)) {
      throw new Error('This Bookroom backup is from an unsupported version or has no books list.')
    }
    const { books, skipped } = sanitizeAll(object.books, warnings)
    const locations = uniqueLocations([...(Array.isArray(object.locations) ? object.locations : []), ...books.flatMap(listLocations)])
    return { kind: 'backup', books, locations, skipped, warnings }
  }

  if (LEGACY_COLLECTION_KEY in object || LEGACY_INVENTORY_KEY in object) {
    const collection = maybeJson(object[LEGACY_COLLECTION_KEY])
    const inventory = maybeJson(object[LEGACY_INVENTORY_KEY]) as { locations?: unknown[]; active?: unknown } | undefined
    if (object[LEGACY_COLLECTION_KEY] !== undefined && !Array.isArray(collection)) {
      throw new Error('The old app’s saved collection in this file could not be read.')
    }
    const { books, skipped } = sanitizeAll(Array.isArray(collection) ? collection : [], warnings)
    const shelfList = Array.isArray(inventory?.locations) ? inventory!.locations : []
    const locations = uniqueLocations([...shelfList, inventory?.active, ...books.flatMap(listLocations)])
    return { kind: 'legacy-storage', books, locations, skipped, warnings }
  }

  throw new Error('This JSON file is not a Bookroom backup.')
}

export interface BackupFile {
  app: 'Bookroom'
  version: 2
  exportedAt: string
  books: Book[]
  locations: ShelfPoint[]
}

/** Version 2 is the legacy app's format, so old installs can restore it too. */
export function makeBackup(books: Book[], locations: ShelfPoint[], now = new Date()): BackupFile {
  return { app: 'Bookroom', version: 2, exportedAt: now.toISOString(), books, locations: uniqueLocations(locations) }
}

/* -------------------------------------------------------------------- misc */

export function storeLinks(book: Partial<Book>, asinFor?: (isbn: string) => string | undefined): Record<string, string> {
  const isbn = toIsbn13(book.isbn)
  const term = isbn || [book.title, book.author].filter(Boolean).join(' ')
  const encoded = encodeURIComponent(term)
  const id = String(book.goodreadsId || '').trim()
  const asin = String(book.asin || (isbn && asinFor?.(isbn)) || '')
  return {
    Amazon: /^[A-Z0-9]{10}$/.test(asin) ? `https://www.amazon.com/dp/${asin}` : `https://www.amazon.com/s?i=stripbooks&k=${encoded}`,
    Walmart: `https://www.walmart.com/search?q=${encoded}`,
    'Barnes & Noble': `https://www.barnesandnoble.com/s/${encoded}`,
    Goodreads: /^\d+$/.test(id) ? `https://www.goodreads.com/book/show/${id}` : `https://www.goodreads.com/search?q=${encoded}`,
    'Open Library': isbn ? `https://openlibrary.org/isbn/${isbn}` : `https://openlibrary.org/search?q=${encoded}`
  }
}

export function coverSource(book: Partial<Book>, size: 'S' | 'M' | 'L' = 'M'): string {
  if (/^[1-9]\d{0,10}$/.test(String(book.coverId ?? ''))) {
    return `https://covers.openlibrary.org/b/id/${book.coverId}-${size}.jpg?default=false`
  }
  if (typeof book.coverUrl === 'string' && /^https:\/\//.test(book.coverUrl)) return book.coverUrl
  return ''
}
