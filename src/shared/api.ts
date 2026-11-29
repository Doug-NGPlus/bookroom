/** The typed bridge between renderer and main process (exposed as `window.bookroom`). */
import type { Suggestion } from './recommend'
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

/** Enough information to reverse one save. `before: null` means the record was new. */
export interface UndoToken {
  entries: { id: string; before: SavedBook | null }[]
}

export interface AuthorSearchResult {
  books: LookupBook[]
  total: number
}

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
  files: ['exportBackup', 'open'],
  settings: ['get', 'set'],
  app: ['info', 'openDataFolder', 'openExternal', 'toggleFullScreen']
}

export const channel = (group: string, method: string): string => `bookroom:${group}.${method}`
