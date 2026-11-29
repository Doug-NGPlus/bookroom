/**
 * Library cover images: find the best available cover for every book,
 * resize it, and keep it on disk so the cover wall works offline.
 *
 * The job is resumable — its state is the `book_covers` table — and polite:
 * one download at a time, per-host spacing, and Retry-After back-off.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { coverCandidates, coverKey, COVER_WIDTH, isAllowedCoverUrl, isPlaceholderImage, upgradeGoogleCover, type CoverSize } from '@shared/covers'
import { authorKey } from '@shared/records'
import type { SavedBook } from '@shared/types'
import type { LibraryDb } from './db'

export interface DecodedImage {
  width: number
  height: number
  /** JPEG bytes, resized to at most `width` pixels wide. */
  jpeg(width: number, quality: number): Buffer
}

export interface CoverDeps {
  db: LibraryDb
  dir: string
  fetch: (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>
  decode: (bytes: Buffer) => DecodedImage | null
  emit: (progress: CoverProgress) => void
  isOnline?: () => boolean
}

export interface CoverProgress {
  running: boolean
  total: number
  done: number
  found: number
  missing: number
  message: string
}

export interface CoverChoice {
  url: string
  label: string
}

const SPACING: Record<string, number> = { 'covers.openlibrary.org': 350, 'openlibrary.org': 1000 }
const RECHECK_MISSING = 14 * 24 * 3600_000
const USER_AGENT = 'Bookroom/2.0 (personal library desktop app)'

export class CoverService {
  private running = false
  private stopRequested = false
  private nextStart = new Map<string, number>()
  private blockedUntil = new Map<string, number>()
  private progress: CoverProgress = { running: false, total: 0, done: 0, found: 0, missing: 0, message: '' }
  private kickTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private deps: CoverDeps) {
    mkdirSync(this.trashDir, { recursive: true })
    this.purgeTrash()
  }

  /** Covers of removed books wait here so Undo can bring them back. */
  private get trashDir(): string {
    return join(this.deps.dir, 'removed')
  }

  private trashFile(bookId: string, size: CoverSize): string {
    return join(this.trashDir, this.file(bookId, size).split(/[\\/]/).pop()!)
  }

  /** A book was removed: move its cover files aside (Undo may restore them). */
  discard(bookId: string): void {
    for (const size of ['thumb', 'large'] as const) {
      const from = this.file(bookId, size)
      if (existsSync(from)) renameSync(from, this.trashFile(bookId, size))
    }
  }

  /** Undo of a removal: bring the files back. Returns false when they are gone. */
  restore(bookId: string): boolean {
    const sizes = ['thumb', 'large'] as const
    if (!sizes.every((size) => existsSync(this.trashFile(bookId, size)))) return false
    for (const size of sizes) renameSync(this.trashFile(bookId, size), this.file(bookId, size))
    return true
  }

  /** Delete covers of removed books after a couple of days. */
  purgeTrash(maxAgeMs = 2 * 24 * 3600_000, now = Date.now()): void {
    try {
      for (const name of readdirSync(this.trashDir)) {
        const path = join(this.trashDir, name)
        if (now - statSync(path).mtimeMs > maxAgeMs) rmSync(path, { force: true })
      }
    } catch {
      /* nothing to purge */
    }
  }

  /* ------------------------------------------------------------ files */

  private file(bookId: string, size: CoverSize): string {
    const safe = createHash('sha1').update(bookId).digest('hex')
    return join(this.deps.dir, `${safe}.${size}.jpg`)
  }

  readFile(bookId: string, size: CoverSize): Buffer | null {
    try {
      return readFileSync(this.file(bookId, size))
    } catch {
      return null
    }
  }

  private store(book: SavedBook, image: DecodedImage, source: string, key: string): void {
    writeFileSync(this.file(book.id, 'thumb'), image.jpeg(COVER_WIDTH.thumb, 82))
    writeFileSync(this.file(book.id, 'large'), image.jpeg(COVER_WIDTH.large, 88))
    this.deps.db.setCoverRow({ bookId: book.id, status: 'ok', source, coverKey: key, width: image.width, height: image.height })
  }

  /* ---------------------------------------------------------- network */

  private async download(url: string): Promise<Buffer | null> {
    const host = new URL(url).hostname
    if ((this.blockedUntil.get(host) ?? 0) > Date.now()) throw Object.assign(new Error(`${host} asked us to slow down.`), { retry: true })
    const wait = Math.max(0, (this.nextStart.get(host) ?? 0) - Date.now())
    if (wait) await new Promise((r) => setTimeout(r, wait))
    this.nextStart.set(host, Date.now() + (SPACING[host] ?? 400))
    let response: Response
    try {
      response = await this.deps.fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': USER_AGENT } })
    } catch (error) {
      throw Object.assign(new Error('No internet connection.'), { offline: (error as Error)?.name !== 'TimeoutError' })
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'))
      this.blockedUntil.set(host, Date.now() + Math.max(60, Number.isFinite(seconds) ? seconds : 0) * 1000)
      throw Object.assign(new Error(`${host} asked us to slow down.`), { retry: true })
    }
    if (!response.ok) return null
    const type = response.headers.get('content-type') || ''
    if (!type.startsWith('image/')) return null
    const bytes = Buffer.from(await response.arrayBuffer())
    return bytes.byteLength > 12_000_000 ? null : bytes
  }

  /** Try each candidate URL, best first; returns true when a real cover was stored. */
  async fetchCover(book: SavedBook): Promise<boolean> {
    const key = coverKey(book)
    for (const url of coverCandidates(book)) {
      const bytes = await this.download(url)
      if (!bytes) continue
      const image = this.deps.decode(bytes)
      if (!image || isPlaceholderImage({ width: image.width, height: image.height, bytes: bytes.byteLength })) continue
      this.store(book, image, url, key)
      return true
    }
    this.deps.db.setCoverRow({ bookId: book.id, status: 'missing', source: '', coverKey: key, width: 0, height: 0 })
    return false
  }

  /* -------------------------------------------------------------- job */

  /** Books that need a cover looked up (new, changed, or long-missing). */
  pending(): SavedBook[] {
    const rows = new Map(this.deps.db.coverRows().map((r) => [r.bookId, r]))
    const now = Date.now()
    const fresh: SavedBook[] = []
    const retry: SavedBook[] = []
    for (const book of this.deps.db.allBooks()) {
      const row = rows.get(book.id)
      if (!coverCandidates(book).length) continue
      if (!row) fresh.push(book)
      else if (row.source === 'photo' || row.source.startsWith('chosen:')) continue
      else if (row.coverKey !== coverKey(book)) fresh.push(book)
      else if (row.status === 'missing' && now - Date.parse(row.checkedAt) > RECHECK_MISSING) retry.push(book)
    }
    // Newest books first, so a fresh scanning session gets covers quickly.
    fresh.sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)))
    return [...fresh, ...retry]
  }

  status(): CoverProgress {
    const rows = this.deps.db.coverRows()
    return {
      ...this.progress,
      running: this.running,
      found: rows.filter((r) => r.status === 'ok').length,
      missing: this.deps.db.allBooks().length - rows.filter((r) => r.status === 'ok').length
    }
  }

  private report(changes: Partial<CoverProgress>): void {
    this.progress = { ...this.progress, ...changes }
    this.deps.emit(this.status())
  }

  /** Start (or continue) finding covers in the background. */
  start(): void {
    if (this.running) return
    if (this.deps.isOnline && !this.deps.isOnline()) {
      this.report({ message: 'Offline — covers will download when you reconnect.' })
      return
    }
    this.running = true
    this.stopRequested = false
    void this.run().finally(() => {
      this.running = false
      this.report({ running: false })
    })
  }

  /** Debounced start after the library changes. */
  kick(delayMs = 3000): void {
    clearTimeout(this.kickTimer)
    this.kickTimer = setTimeout(() => this.start(), delayMs)
  }

  stop(): void {
    this.stopRequested = true
  }

  private async run(): Promise<void> {
    const queue = this.pending()
    this.report({ running: true, total: queue.length, done: 0, message: queue.length ? 'Finding covers…' : '' })
    let done = 0
    for (const book of queue) {
      if (this.stopRequested) break
      try {
        await this.fetchCover(book)
      } catch (error) {
        const e = error as { offline?: boolean; retry?: boolean; message?: string }
        if (e.offline || e.retry) {
          this.report({ message: e.offline ? 'Offline — covers will download when you reconnect.' : 'The cover service is busy; Bookroom will continue later.' })
          return
        }
      }
      done++
      this.report({ done })
      // Leave the UI breathing room on modest PCs.
      await new Promise((r) => setTimeout(r, 200))
    }
    this.report({ message: queue.length ? `Covers checked for ${done} books.` : '' })
  }

  /* ---------------------------------------------------- manual choice */

  /** Covers from other editions of the same work, for "Choose a different cover". */
  async choices(book: SavedBook): Promise<CoverChoice[]> {
    const out: CoverChoice[] = []
    const add = (url: string, label: string) => {
      if (isAllowedCoverUrl(url) && !out.some((c) => c.url === url)) out.push({ url, label })
    }
    for (const url of coverCandidates(book)) add(url.replace('-L.jpg', '-M.jpg'), 'Current catalog cover')
    try {
      let work = String(book.workKey || '').split('/').pop()
      const json = async <T>(url: string): Promise<T | null> => {
        const r = await this.deps.fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } })
        return r.ok ? ((await r.json()) as T) : null
      }
      if (!work) {
        const q = new URLSearchParams({ title: book.title, author: String(book.author || '').split(';')[0], fields: 'key,author_name', limit: '3' })
        const found = await json<{ docs?: { key?: string; author_name?: string[] }[] }>(`https://openlibrary.org/search.json?${q}`)
        const doc = found?.docs?.find((d) => (d.author_name ?? []).some((a) => authorKey(a) === authorKey(String(book.author).split(';')[0]))) ?? found?.docs?.[0]
        work = String(doc?.key || '').split('/').pop()
      }
      if (work && /^OL\d+W$/.test(work)) {
        const eds = await json<{ entries?: { covers?: number[]; publishers?: string[]; publish_date?: string; physical_format?: string }[] }>(`https://openlibrary.org/works/${work}/editions.json?limit=60`)
        for (const e of eds?.entries ?? []) {
          for (const id of (e.covers ?? []).filter((c) => c > 0).slice(0, 2)) {
            add(`https://covers.openlibrary.org/b/id/${id}-M.jpg?default=false`, [e.publishers?.[0], e.publish_date, e.physical_format].filter(Boolean).join(' · ') || 'Another edition')
          }
        }
      }
      const g = await json<{ items?: { volumeInfo?: { imageLinks?: { thumbnail?: string }; publisher?: string; publishedDate?: string } }[] }>(
        `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`intitle:"${book.title}" inauthor:"${String(book.author).split(';')[0]}"`)}&maxResults=20&printType=books`
      )
      for (const item of g?.items ?? []) {
        const thumb = item.volumeInfo?.imageLinks?.thumbnail
        if (thumb) add(upgradeGoogleCover(thumb, 1), [item.volumeInfo?.publisher, item.volumeInfo?.publishedDate].filter(Boolean).join(' · ') || 'Google Books edition')
      }
    } catch {
      /* offline: the current candidates are still offered */
    }
    return out.slice(0, 40)
  }

  /** Use a cover the reader picked. Prefers the large rendition of the same image. */
  async useUrl(book: SavedBook, url: string): Promise<void> {
    if (!isAllowedCoverUrl(url)) throw new Error('That picture isn’t from a known cover service.')
    const tries = [url.replace('-M.jpg', '-L.jpg'), url.includes('books.google') ? upgradeGoogleCover(url, 3) : '', url].filter(Boolean)
    for (const candidate of [...new Set(tries)]) {
      const bytes = await this.download(candidate)
      const image = bytes ? this.deps.decode(bytes) : null
      if (image && bytes && !isPlaceholderImage({ width: image.width, height: image.height, bytes: bytes.byteLength })) {
        this.store(book, image, `chosen:${candidate}`, coverKey(book))
        return
      }
    }
    throw new Error('That cover could not be downloaded. Try another one.')
  }

  /** Use the reader's own photo of the book. */
  usePhoto(book: SavedBook, path: string): void {
    if (statSync(path).size > 40_000_000) throw new Error('That picture is too large.')
    const image = this.deps.decode(readFileSync(path))
    if (!image || image.width < 50 || image.height < 50) throw new Error('That file isn’t a picture Bookroom can read.')
    this.store(book, image, 'photo', coverKey(book))
  }

  /** Forget the cover so the catalog cover is looked up again. */
  reset(bookId: string): void {
    for (const size of ['thumb', 'large'] as const) rmSync(this.file(bookId, size), { force: true })
    this.deps.db.deleteCoverRow(bookId)
  }
}
