/** The typed bridge between renderer and main process (exposed as `window.bookroom`). */
import type { Suggestion } from './recommend'
import type { Candidate, ChecklistCounts, Recommendation } from './recs'
import type {
  AppInfo,
  Book,
  CommitResult,
  KnownShelf,
  LibrarySnapshot,
  LookupBook,
  LookupResult,
  PlaceChoice,
  PlaceResult,
  SavedBook,
  ShelfPoint
} from './types'

/** A book's cover record, kept in an undo token so Undo can bring the cover back. */
export interface CoverRowSnapshot {
  status: 'ok' | 'missing'
  source: string
  coverKey: string
  width: number
  height: number
  version: number
  checkedAt: string
}

/** Enough information to reverse one save. `before: null` means the record was new. */
export interface UndoToken {
  entries: { id: string; before: SavedBook | null; cover?: CoverRowSnapshot }[]
}

export interface AuthorSearchResult {
  books: LookupBook[]
  total: number
}

export interface SourceStatus {
  id: string
  label: string
  description: string
  requiresKey?: 'nyt' | 'anthropic'
  hasKey: boolean
  enabled: boolean
  lastCount?: number
  lastError?: string
  lastRun?: string
}

export interface HiddenRecInfo {
  key: string
  title: string
  author: string
  hiddenAt: string
}

export interface RecsState {
  refreshing: boolean
  updatedAt: string | null
  offline: boolean
  items: Recommendation[]
  sources: SourceStatus[]
  hidden: HiddenRecInfo[]
  message: string
  librarySize: number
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

export type AppEvent =
  | { type: 'recs-updated' }
  | { type: 'covers-progress'; progress: CoverProgress }
  | { type: 'checklists-updated'; progress: { running: boolean; done: number; total: number } }

export interface OpenedFile {
  name: string
  text: string
}

export interface BookroomApi {
  library: {
    snapshot(): Promise<LibrarySnapshot>
    commit(books: Partial<Book>[], locations?: ShelfPoint[]): Promise<CommitResult & { undo: UndoToken; newShelves: number }>
    place(book: Partial<Book>, point: ShelfPoint, choice?: PlaceChoice | null): Promise<PlaceResult & { undo?: UndoToken }>
    update(id: string, patch: Partial<Book>): Promise<SavedBook>
    remove(id: string): Promise<UndoToken>
    undo(token: UndoToken): Promise<void>
  }
  shelves: {
    add(point: ShelfPoint): Promise<KnownShelf[]>
    renameSection(from: string, to: string): Promise<void>
    renameShelf(point: ShelfPoint, to: string): Promise<void>
    moveSection(section: string, delta: -1 | 1): Promise<void>
    moveShelf(point: ShelfPoint, delta: -1 | 1): Promise<void>
    remove(point: ShelfPoint): Promise<number>
  }
  lookup: {
    isbn(isbn13: string): Promise<LookupResult>
    author(name: string, page: number): Promise<AuthorSearchResult>
    recommend(books: Partial<Book>[]): Promise<Suggestion[]>
  }
  recs: {
    state(): Promise<RecsState>
    /** Start a background refresh; resolves immediately. */
    refresh(): Promise<void>
    hide(rec: { key: string; title: string; author: string }): Promise<void>
    unhide(key: string): Promise<void>
    setSourceEnabled(id: string, on: boolean): Promise<void>
    /** Store (or clear, with null) an API key. Keys are encrypted and never returned. */
    setKey(name: 'nyt' | 'anthropic', value: string | null): Promise<void>
    bibliography(author: string): Promise<{ items: Candidate[]; offline: boolean; error?: string }>
    /** Owned/wish list/missing counts per author from cached bibliographies (missing null = unknown). */
    checklistSummaries(authors: string[]): Promise<Record<string, ChecklistCounts>>
    /** Start downloading bibliographies for these authors in the background. */
    prefetchChecklists(authors: string[]): Promise<void>
  }
  covers: {
    status(): Promise<CoverProgress>
    /** Start the background "find missing covers" job. */
    findMissing(): Promise<void>
    choices(bookId: string): Promise<CoverChoice[]>
    useUrl(bookId: string, url: string): Promise<void>
    /** Pick a photo file for the book's cover. Resolves false if cancelled. */
    usePhoto(bookId: string): Promise<boolean>
    reset(bookId: string): Promise<void>
  }
  files: {
    exportBackup(): Promise<{ saved: boolean; path?: string; count?: number }>
    open(kind: 'goodreads' | 'backup'): Promise<OpenedFile | null>
  }
  settings: {
    get<T>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
  }
  app: {
    info(): Promise<AppInfo>
    openDataFolder(): Promise<void>
    openExternal(url: string): Promise<void>
    /** Toggle kiosk-style full screen; resolves to the new state. */
    toggleFullScreen(): Promise<boolean>
  }
}

/** IPC channel names, one per API method ("library.snapshot", …). */
export const API_SHAPE: { [K in keyof BookroomApi]: (keyof BookroomApi[K])[] } = {
  library: ['snapshot', 'commit', 'place', 'update', 'remove', 'undo'],
  shelves: ['add', 'renameSection', 'renameShelf', 'moveSection', 'moveShelf', 'remove'],
  lookup: ['isbn', 'author', 'recommend'],
  recs: ['state', 'refresh', 'hide', 'unhide', 'setSourceEnabled', 'setKey', 'bibliography', 'checklistSummaries', 'prefetchChecklists'],
  covers: ['status', 'findMissing', 'choices', 'useUrl', 'usePhoto', 'reset'],
  files: ['exportBackup', 'open'],
  settings: ['get', 'set'],
  app: ['info', 'openDataFolder', 'openExternal', 'toggleFullScreen']
}

export const EVENT_CHANNEL = 'bookroom:event'

export const channel = (group: string, method: string): string => `bookroom:${group}.${method}`
