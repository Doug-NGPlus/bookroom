/**
 * SQLite storage for the library, using Node's built-in `node:sqlite`
 * (no native module to rebuild for Electron). Books are stored as JSON
 * documents with indexed columns for the fields we query; the legacy merge
 * logic in @shared/records stays the single source of matching rules.
 */
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { UndoToken } from '@shared/api'
import {
  compareNames,
  listLocations,
  locationKey,
  makeBackup,
  merge,
  normalizeLocation,
  place,
  sameLocation,
  uniqueLocations,
  type BackupFile
} from '@shared/records'
import type {
  Book,
  CommitResult,
  KnownShelf,
  LibrarySnapshot,
  PlaceChoice,
  PlaceResult,
  SavedBook,
  ShelfPoint
} from '@shared/types'
import { isStatus } from '@shared/records'

const SCHEMA_VERSION = 3

const MIGRATIONS: Record<number, string> = {
  1: `
    CREATE TABLE books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      isbn TEXT,
      data TEXT NOT NULL,
      added_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX books_isbn ON books(isbn);
    CREATE INDEX books_status ON books(status);
    CREATE TABLE shelves (
      key TEXT PRIMARY KEY,
      section TEXT NOT NULL,
      shelf TEXT NOT NULL,
      section_order INTEGER NOT NULL,
      shelf_order INTEGER NOT NULL
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE lookup_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL);
    CREATE TABLE covers (url TEXT PRIMARY KEY, mime TEXT, bytes BLOB, fetched_at INTEGER NOT NULL);
  `,
  2: `
    CREATE TABLE hidden_recs (key TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', hidden_at TEXT NOT NULL);
    CREATE TABLE secrets (name TEXT PRIMARY KEY, value BLOB NOT NULL);
  `,
  3: `
    CREATE TABLE book_covers (
      book_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      cover_key TEXT NOT NULL DEFAULT '',
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL
    );
  `
}

export interface BookCoverRow {
  bookId: string
  /** ok = cached on disk; missing = no cover found yet. */
  status: 'ok' | 'missing'
  /** Remote URL it came from, or 'photo' / 'chosen:<url>' when the reader picked it. */
  source: string
  coverKey: string
  width: number
  height: number
  version: number
  checkedAt: string
}

export interface HiddenRec {
  key: string
  title: string
  author: string
  hiddenAt: string
}

interface BookRow {
  id: string
  data: string
  added_at: string
  updated_at: string
}

interface ShelfRow {
  key: string
  section: string
  shelf: string
  section_order: number
  shelf_order: number
}

export interface CachedEntry<T> {
  data: T
  fetchedAt: number
}

export interface CoverEntry {
  mime: string | null
  bytes: Uint8Array | null
  fetchedAt: number
}

const sectionKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

export class LibraryDb {
  readonly db: DatabaseSync

  constructor(path: string, private now: () => Date = () => new Date()) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
    this.migrate()
  }

  close(): void {
    this.db.close()
  }

  private migrate(): void {
    const current = Number((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
    for (let v = current + 1; v <= SCHEMA_VERSION; v++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[v])
        this.db.exec(`PRAGMA user_version = ${v}`)
      })
    }
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /* --------------------------------------------------------------- books */

  private rowToBook(row: BookRow): SavedBook {
    const data = JSON.parse(row.data) as Book
    return { ...data, id: row.id, addedAt: row.added_at, updatedAt: row.updated_at }
  }

  allBooks(): SavedBook[] {
    const rows = this.db.prepare('SELECT id, data, added_at, updated_at FROM books ORDER BY rowid').all() as unknown as BookRow[]
    return rows.map((r) => this.rowToBook(r))
  }

  getBook(id: string): SavedBook | null {
    const row = this.db.prepare('SELECT id, data, added_at, updated_at FROM books WHERE id = ?').get(id) as unknown as
      | BookRow
      | undefined
    return row ? this.rowToBook(row) : null
  }

  private writeBook(book: Book, existing: SavedBook | null): SavedBook {
    const stamp = this.now().toISOString()
    const id = existing?.id ?? (typeof book.id === 'string' && book.id && !this.getBook(book.id) ? book.id : randomUUID())
    const addedAt = existing?.addedAt ?? (typeof book.addedAt === 'string' ? book.addedAt : stamp)
    const data: Book = { ...book }
    delete data.id
    delete data.addedAt
    delete data.updatedAt
    delete data.reason
    if (!isStatus(data.status)) data.status = 'other'
    data.title = String(data.title || '').trim()
    data.author = String(data.author || '').trim()
    if (!data.title) throw new Error('A book needs a title.')
    if (data.locations) data.locations = uniqueLocations(data.locations)
    this.db
      .prepare(
        `INSERT INTO books (id, title, author, status, isbn, data, added_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, author = excluded.author, status = excluded.status,
           isbn = excluded.isbn, data = excluded.data, updated_at = excluded.updated_at`
      )
      .run(id, data.title, data.author, data.status, data.isbn || null, JSON.stringify(data), addedAt, stamp)
    this.registerShelves(listLocations(data))
    return { ...data, id, addedAt, updatedAt: stamp }
  }

  /** Persist the result of a pure merge, writing only records that changed. */
  private persistMerged(before: SavedBook[], after: Book[]): { ids: string[]; undo: UndoToken } {
    const ids: string[] = []
    const undo: UndoToken = { entries: [] }
    after.forEach((book, i) => {
      const old = before[i] ?? null
      if (old && JSON.stringify(old) === JSON.stringify(book)) {
        ids[i] = old.id
        return
      }
      const saved = this.writeBook(book, old)
      ids[i] = saved.id
      undo.entries.push({ id: saved.id, before: old })
    })
    return { ids, undo }
  }

  commit(incoming: Partial<Book>[], locations: ShelfPoint[] = []): CommitResult & { undo: UndoToken; newShelves: number } {
    return this.transaction(() => {
      const before = this.allBooks()
      const shelvesBefore = this.shelves().length
      const savedIndexes: number[] = []
      const result = merge(before, incoming, (i) => savedIndexes.push(i))
      const { ids, undo } = this.persistMerged(before, result.books)
      this.registerShelves(locations)
      const newShelves = this.shelves().length - shelvesBefore
      return {
        added: result.added,
        updated: result.updated,
        unchanged: Math.max(0, incoming.length - result.added - result.updated),
        ids: savedIndexes.map((i) => ids[i]),
        undo,
        newShelves
      }
    })
  }

  place(incoming: Partial<Book>, point: ShelfPoint, choice?: PlaceChoice | null): PlaceResult & { undo?: UndoToken } {
    return this.transaction(() => {
      const before = this.allBooks()
      const outcome = place(before, incoming, point, choice)
      if (outcome.needsChoice) return { ok: false, needsChoice: true, conflicts: outcome.conflicts }
      const { ids, undo } = this.persistMerged(before, outcome.books)
      this.registerShelves([point])
      return {
        ok: true,
        added: outcome.added,
        updated: outcome.sameShelf && !undo.entries.length ? 0 : outcome.updated,
        id: ids[outcome.index],
        sameShelf: outcome.sameShelf,
        before: before[outcome.index] ?? null,
        undo
      }
    })
  }

  update(id: string, patch: Partial<Book>): SavedBook {
    return this.transaction(() => {
      const existing = this.getBook(id)
      if (!existing) throw new Error('This record no longer exists. It may have been removed.')
      const next: Book = { ...existing, ...patch, id }
      for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key]
      return this.writeBook(next, existing)
    })
  }

  /** Remove a book and its cover record; the token carries both so Undo can restore them. */
  remove(id: string): UndoToken {
    return this.transaction(() => {
      const existing = this.getBook(id)
      if (!existing) return { entries: [] }
      const cover = this.coverRow(id)
      this.db.prepare('DELETE FROM books WHERE id = ?').run(id)
      this.deleteCoverRow(id)
      if (!cover) return { entries: [{ id, before: existing }] }
      const { bookId: _bookId, ...snapshot } = cover
      return { entries: [{ id, before: existing, cover: snapshot }] }
    })
  }

  /** Reverse a save: delete records that were new, restore the previous version of others. */
  undo(token: UndoToken): void {
    this.transaction(() => {
      for (const entry of [...token.entries].reverse()) {
        if (!entry.before) {
          this.db.prepare('DELETE FROM books WHERE id = ?').run(entry.id)
          this.deleteCoverRow(entry.id)
          continue
        }
        if (entry.cover) this.restoreCoverRow(entry.id, entry.cover)
        const { addedAt, updatedAt, ...data } = entry.before
        this.db
          .prepare(
            `INSERT INTO books (id, title, author, status, isbn, data, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, author = excluded.author, status = excluded.status,
               isbn = excluded.isbn, data = excluded.data, updated_at = excluded.updated_at`
          )
          .run(
            entry.id,
            data.title,
            data.author,
            data.status,
            data.isbn || null,
            JSON.stringify({ ...data, id: undefined }),
            addedAt ?? this.now().toISOString(),
            updatedAt ?? this.now().toISOString()
          )
      }
    })
  }

  /* ------------------------------------------------------------- shelves */

  shelves(): KnownShelf[] {
    const rows = this.db.prepare('SELECT * FROM shelves').all() as unknown as ShelfRow[]
    return rows
      .map((r) => ({ section: r.section, shelf: r.shelf, sectionOrder: r.section_order, shelfOrder: r.shelf_order }))
      .sort(
        (a, b) =>
          a.sectionOrder - b.sectionOrder ||
          compareNames(a.section, b.section) ||
          a.shelfOrder - b.shelfOrder ||
          compareNames(a.shelf, b.shelf)
      )
  }

  /** Add any unknown shelves, keeping natural order inside new sections. Returns how many were new. */
  registerShelves(points: unknown[]): number {
    const fresh = uniqueLocations(points)
    if (!fresh.length) return 0
    const known = this.shelves()
    const knownKeys = new Set(known.map(locationKey))
    const additions = fresh.filter((p) => !knownKeys.has(locationKey(p)))
    if (!additions.length) return 0
    additions.sort((a, b) => compareNames(a.section, b.section) || compareNames(a.shelf, b.shelf))
    const sectionOrder = new Map<string, number>()
    const shelfMax = new Map<string, number>()
    let maxSection = -1
    for (const s of known) {
      const k = sectionKey(s.section)
      sectionOrder.set(k, s.sectionOrder)
      shelfMax.set(k, Math.max(shelfMax.get(k) ?? -1, s.shelfOrder))
      maxSection = Math.max(maxSection, s.sectionOrder)
    }
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO shelves (key, section, shelf, section_order, shelf_order) VALUES (?, ?, ?, ?, ?)'
    )
    for (const p of additions) {
      const k = sectionKey(p.section)
      if (!sectionOrder.has(k)) sectionOrder.set(k, ++maxSection)
      const canonicalSection = known.find((s) => sectionKey(s.section) === k)?.section ?? p.section
      const order = (shelfMax.get(k) ?? -1) + 1
      shelfMax.set(k, order)
      insert.run(locationKey({ section: canonicalSection, shelf: p.shelf }), canonicalSection, p.shelf, sectionOrder.get(k)!, order)
    }
    return additions.length
  }

  addShelf(point: ShelfPoint): KnownShelf[] {
    const p = normalizeLocation(point)
    if (!p) throw new Error('Enter both a section and a shelf name.')
    this.transaction(() => this.registerShelves([p]))
    return this.shelves()
  }

  /** Rewrite every book location matching `test` with `rewrite`. */
  private rewriteLocations(test: (p: ShelfPoint) => boolean, rewrite: (p: ShelfPoint) => ShelfPoint | null): number {
    let changed = 0
    for (const book of this.allBooks()) {
      const points = listLocations(book)
      if (!points.some(test)) continue
      const next = uniqueLocations(points.map((p) => (test(p) ? rewrite(p) : p)).filter(Boolean))
      this.writeBook({ ...book, locations: next }, book)
      changed++
    }
    return changed
  }

  renameSection(from: string, to: string): void {
    const target = to.normalize('NFC').trim().replace(/\s+/g, ' ')
    if (!target) throw new Error('Enter a section name.')
    this.transaction(() => {
      const shelves = this.shelves()
      const fromKey = sectionKey(from)
      const existing = shelves.find((s) => sectionKey(s.section) === sectionKey(target) && sectionKey(s.section) !== fromKey)
      const order = existing?.sectionOrder ?? shelves.find((s) => sectionKey(s.section) === fromKey)?.sectionOrder ?? 0
      let shelfOrder = Math.max(-1, ...shelves.filter((s) => existing && sectionKey(s.section) === sectionKey(target)).map((s) => s.shelfOrder))
      const finalName = existing?.section ?? target
      for (const s of shelves.filter((s) => sectionKey(s.section) === fromKey)) {
        this.db.prepare('DELETE FROM shelves WHERE key = ?').run(locationKey(s))
        this.db
          .prepare('INSERT OR IGNORE INTO shelves (key, section, shelf, section_order, shelf_order) VALUES (?, ?, ?, ?, ?)')
          .run(locationKey({ section: finalName, shelf: s.shelf }), finalName, s.shelf, order, existing ? ++shelfOrder : s.shelfOrder)
      }
      this.rewriteLocations(
        (p) => sectionKey(p.section) === fromKey,
        (p) => ({ section: finalName, shelf: p.shelf })
      )
    })
  }

  renameShelf(point: ShelfPoint, to: string): void {
    const target = normalizeLocation({ section: point.section, shelf: to })
    if (!target) throw new Error('Enter a shelf name.')
    this.transaction(() => {
      const shelves = this.shelves()
      const current = shelves.find((s) => sameLocation(s, point))
      const clash = shelves.find((s) => sameLocation(s, target) && !sameLocation(s, point))
      this.db.prepare('DELETE FROM shelves WHERE key = ?').run(locationKey(current ?? point))
      if (!clash) {
        this.db
          .prepare('INSERT OR IGNORE INTO shelves (key, section, shelf, section_order, shelf_order) VALUES (?, ?, ?, ?, ?)')
          .run(
            locationKey({ section: current?.section ?? target.section, shelf: target.shelf }),
            current?.section ?? target.section,
            target.shelf,
            current?.sectionOrder ?? 0,
            current?.shelfOrder ?? 0
          )
      }
      const finalPoint = clash ?? { section: current?.section ?? target.section, shelf: target.shelf }
      this.rewriteLocations(
        (p) => sameLocation(p, point),
        () => ({ section: finalPoint.section, shelf: finalPoint.shelf })
      )
    })
  }

  moveSection(section: string, delta: -1 | 1): void {
    this.transaction(() => {
      const names: string[] = []
      for (const s of this.shelves()) if (!names.some((n) => sectionKey(n) === sectionKey(s.section))) names.push(s.section)
      const i = names.findIndex((n) => sectionKey(n) === sectionKey(section))
      const j = i + delta
      if (i < 0 || j < 0 || j >= names.length) return
      ;[names[i], names[j]] = [names[j], names[i]]
      const update = this.db.prepare('UPDATE shelves SET section_order = ? WHERE lower(section) = lower(?)')
      names.forEach((name, order) => update.run(order, name))
    })
  }

  moveShelf(point: ShelfPoint, delta: -1 | 1): void {
    this.transaction(() => {
      const list = this.shelves().filter((s) => sectionKey(s.section) === sectionKey(point.section))
      const i = list.findIndex((s) => sameLocation(s, point))
      const j = i + delta
      if (i < 0 || j < 0 || j >= list.length) return
      ;[list[i], list[j]] = [list[j], list[i]]
      const update = this.db.prepare('UPDATE shelves SET shelf_order = ? WHERE key = ?')
      list.forEach((s, order) => update.run(order, locationKey(s)))
    })
  }

  /** Forget a shelf. Books on it keep their records but lose that location. */
  removeShelf(point: ShelfPoint): number {
    return this.transaction(() => {
      this.db.prepare('DELETE FROM shelves WHERE key = ?').run(locationKey(normalizeLocation(point) ?? point))
      for (const s of this.shelves()) if (sameLocation(s, point)) this.db.prepare('DELETE FROM shelves WHERE key = ?').run(locationKey(s))
      return this.rewriteLocations(
        (p) => sameLocation(p, point),
        () => null
      )
    })
  }

  snapshot(): LibrarySnapshot {
    const covers: LibrarySnapshot['covers'] = {}
    for (const c of this.coverRows()) if (c.status === 'ok') covers[c.bookId] = { v: c.version, w: c.width, h: c.height }
    return { books: this.allBooks(), shelves: this.shelves(), covers }
  }

  /* ---------------------------------------------------------- covers */

  coverRows(): BookCoverRow[] {
    const rows = this.db.prepare('SELECT * FROM book_covers').all() as unknown as {
      book_id: string
      status: 'ok' | 'missing'
      source: string
      cover_key: string
      width: number
      height: number
      version: number
      checked_at: string
    }[]
    return rows.map((r) => ({
      bookId: r.book_id,
      status: r.status,
      source: r.source,
      coverKey: r.cover_key,
      width: Number(r.width),
      height: Number(r.height),
      version: Number(r.version),
      checkedAt: r.checked_at
    }))
  }

  coverRow(bookId: string): BookCoverRow | null {
    return this.coverRows().find((r) => r.bookId === bookId) ?? null
  }

  setCoverRow(row: Omit<BookCoverRow, 'version' | 'checkedAt'>): number {
    const version = (this.coverRow(row.bookId)?.version ?? 0) + 1
    this.db
      .prepare(
        `INSERT INTO book_covers (book_id, status, source, cover_key, width, height, version, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET status = excluded.status, source = excluded.source, cover_key = excluded.cover_key,
           width = excluded.width, height = excluded.height, version = excluded.version, checked_at = excluded.checked_at`
      )
      .run(row.bookId, row.status, row.source, row.coverKey, row.width, row.height, version, this.now().toISOString())
    return version
  }

  /** Put back a cover record exactly as it was (used by Undo). */
  restoreCoverRow(bookId: string, row: Omit<BookCoverRow, 'bookId'>): void {
    this.db
      .prepare(
        `INSERT INTO book_covers (book_id, status, source, cover_key, width, height, version, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET status = excluded.status, source = excluded.source, cover_key = excluded.cover_key,
           width = excluded.width, height = excluded.height, version = excluded.version, checked_at = excluded.checked_at`
      )
      .run(bookId, row.status, row.source, row.coverKey, row.width, row.height, row.version, row.checkedAt)
  }

  deleteCoverRow(bookId: string): void {
    this.db.prepare('DELETE FROM book_covers WHERE book_id = ?').run(bookId)
  }

  exportBackup(): BackupFile {
    return makeBackup(this.allBooks(), this.shelves().map(({ section, shelf }) => ({ section, shelf })), this.now())
  }

  /* ------------------------------------------------- settings and caches */

  getSetting<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    if (!row) return null
    try {
      return JSON.parse(row.value) as T
    } catch {
      return null
    }
  }

  setSetting(key: string, value: unknown): void {
    if (value === undefined || value === null) {
      this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
      return
    }
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }

  getCached<T>(key: string): CachedEntry<T> | null {
    const row = this.db.prepare('SELECT data, fetched_at FROM lookup_cache WHERE key = ?').get(key) as
      | { data: string; fetched_at: number }
      | undefined
    return row ? { data: JSON.parse(row.data) as T, fetchedAt: Number(row.fetched_at) } : null
  }

  setCached(key: string, data: unknown, fetchedAt = Date.now()): void {
    this.db
      .prepare(
        'INSERT INTO lookup_cache (key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at'
      )
      .run(key, JSON.stringify(data), fetchedAt)
  }

  /* ------------------------------------------------ recommendation state */

  hideRec(key: string, title: string, author: string): void {
    this.db
      .prepare('INSERT INTO hidden_recs (key, title, author, hidden_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO NOTHING')
      .run(key, title, author, this.now().toISOString())
  }

  unhideRec(key: string): void {
    this.db.prepare('DELETE FROM hidden_recs WHERE key = ?').run(key)
  }

  hiddenRecs(): HiddenRec[] {
    const rows = this.db.prepare('SELECT key, title, author, hidden_at FROM hidden_recs ORDER BY hidden_at DESC').all() as unknown as {
      key: string
      title: string
      author: string
      hidden_at: string
    }[]
    return rows.map((r) => ({ key: r.key, title: r.title, author: r.author, hiddenAt: r.hidden_at }))
  }

  /** Secrets are stored already encrypted by the caller (Electron safeStorage). */
  getSecret(name: string): Uint8Array | null {
    const row = this.db.prepare('SELECT value FROM secrets WHERE name = ?').get(name) as { value: Uint8Array } | undefined
    return row ? row.value : null
  }

  setSecret(name: string, value: Uint8Array | null): void {
    if (!value) this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name)
    else this.db.prepare('INSERT INTO secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, value)
  }

  getCover(url: string): CoverEntry | null {
    const row = this.db.prepare('SELECT mime, bytes, fetched_at FROM covers WHERE url = ?').get(url) as
      | { mime: string | null; bytes: Uint8Array | null; fetched_at: number }
      | undefined
    return row ? { mime: row.mime, bytes: row.bytes, fetchedAt: Number(row.fetched_at) } : null
  }

  setCover(url: string, mime: string | null, bytes: Uint8Array | null, fetchedAt = Date.now()): void {
    this.db
      .prepare(
        'INSERT INTO covers (url, mime, bytes, fetched_at) VALUES (?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, fetched_at = excluded.fetched_at'
      )
      .run(url, mime, bytes, fetchedAt)
  }
}
