export type Status = 'owned' | 'wishlist' | 'reading' | 'read' | 'other'

export const STATUSES: readonly Status[] = ['owned', 'wishlist', 'reading', 'read', 'other']

export const STATUS_LABELS: Record<Status, string> = {
  owned: 'Owned',
  wishlist: 'Wish list',
  reading: 'Currently reading',
  read: 'Read',
  other: 'Other'
}

export type ReadStatus = 'unread' | 'reading' | 'read'

export const READ_LABELS: Record<ReadStatus, string> = { unread: 'Not read yet', reading: 'Reading now', read: 'Read' }

export interface ShelfPoint {
  section: string
  shelf: string
}

/**
 * A catalog record. The shape intentionally mirrors the legacy single-file
 * app so backups round-trip without loss; unknown keys are preserved.
 */
export interface Book {
  id?: string
  title: string
  author: string
  status: Status
  isbn?: string
  upc?: string
  upcs?: string[]
  upcSupplement?: string
  rating?: number
  subjects?: string[]
  year?: string | number
  coverId?: number | null
  coverUrl?: string
  workKey?: string
  goodreadsId?: string
  readShelf?: string
  shelves?: string[]
  format?: string
  asin?: string
  source?: string
  publisher?: string
  pages?: number
  notes?: string
  /** Reading progress, independent of owning the book. */
  readStatus?: ReadStatus
  favorite?: boolean
  /** ISO date (YYYY-MM-DD) the book was finished. */
  dateRead?: string
  locations?: ShelfPoint[]
  addedAt?: string
  updatedAt?: string
  reason?: string
  [key: string]: unknown
}

export interface SavedBook extends Book {
  id: string
}

/** A physical shelf the user has named, with its display order. */
export interface KnownShelf extends ShelfPoint {
  sectionOrder: number
  shelfOrder: number
}

export interface LibrarySnapshot {
  books: SavedBook[]
  shelves: KnownShelf[]
  /** Covers cached on disk, by book id: version (for cache-busting) and pixel size. */
  covers: Record<string, { v: number; w: number; h: number }>
}

export interface MergeResult {
  books: Book[]
  added: number
  updated: number
}

export interface CommitResult {
  added: number
  updated: number
  unchanged: number
  /** Ids of the saved records, in the same order as the incoming list. */
  ids: string[]
}

export interface PlaceChoice {
  mode: 'move' | 'copy'
  from?: ShelfPoint
}

export type PlaceResult =
  | { ok: true; added: number; updated: number; id: string; sameShelf: boolean; before: SavedBook | null }
  | { ok: false; needsChoice: true; conflicts: ShelfPoint[] }

export type LookupBook = {
  title: string
  author: string
  isbn?: string
  subjects?: string[]
  year?: string | number
  coverId?: number | null
  coverUrl?: string
  workKey?: string
  publisher?: string
  pages?: number
}

export type LookupResult =
  | { status: 'found'; book: LookupBook; source: 'openlibrary' | 'google' | 'cache' }
  | { status: 'not-found' }
  | { status: 'offline'; message: string }
  | { status: 'error'; message: string; retryAfterMs?: number }

export type ScanSuffix = 'Enter' | 'Tab' | 'none'

export interface ScannerSettings {
  /** Listen for scanner bursts on every screen. */
  enabled: boolean
  /** Largest gap between two keystrokes that still counts as a scanner burst. */
  maxGapMs: number
  /** Shortest code accepted as a scan. */
  minLength: number
  /** Key the scanner sends after the code. */
  suffix: ScanSuffix
  /** With no suffix key, a burst ends after this much silence. */
  idleMs: number
  sound: boolean
  /** Status chosen for newly scanned books. */
  defaultStatus: 'owned' | 'wishlist'
  cameraId?: string
  /** Set once the reader has scanned successfully in the test panel. */
  scannerTested?: boolean
}

export const DEFAULT_SCANNER_SETTINGS: ScannerSettings = {
  enabled: true,
  maxGapMs: 50,
  minLength: 8,
  suffix: 'Enter',
  idleMs: 120,
  sound: true,
  defaultStatus: 'owned'
}

export interface AppInfo {
  version: string
  dataPath: string
  dbPath: string
  platform: string
}
