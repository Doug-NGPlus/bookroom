import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CoverProgress } from '@shared/api'
import { DEFAULT_SCANNER_SETTINGS, type KnownShelf, type LibrarySnapshot, type SavedBook, type ScannerSettings, type ShelfPoint } from '@shared/types'
import { api, errorMessage } from './lib/api'
import { setSoundEnabled } from './lib/sound'

export type Page = 'owned' | 'covers' | 'shelves' | 'wishlist' | 'all' | 'discover' | 'scan' | 'transfer' | 'settings'

/** How the cover browser should open when another page sends the reader there. */
export interface CoversPreset {
  mode?: 'wall' | 'shelves' | 'carousel'
  collection?: 'owned' | 'wishlist' | 'all' | 'missing' | 'suggested'
  author?: string
}

export interface Toast {
  id: number
  message: string
  tone?: 'info' | 'error'
  action?: { label: string; run: () => void }
}

export interface ShelfFocus {
  section: string
  shelf?: string
  unplaced?: boolean
}

interface AppState {
  books: SavedBook[]
  shelves: KnownShelf[]
  covers: LibrarySnapshot['covers']
  coverProgress: CoverProgress | null
  coversPreset: CoversPreset | null
  showCovers(preset: CoversPreset): void
  loaded: boolean
  loadError: string
  refresh(): Promise<void>
  page: Page
  navigate(page: Page): void
  shelfFocus: ShelfFocus | null
  showShelf(point: ShelfFocus): void
  toasts: Toast[]
  toast(message: string, options?: Omit<Toast, 'id' | 'message'>): void
  dismissToast(id: number): void
  scanner: ScannerSettings
  updateScanner(patch: Partial<ScannerSettings>): void
  activeShelf: ShelfPoint | null
  setActiveShelf(point: ShelfPoint | null): void
  openBook(book: Partial<SavedBook> | null): void
  openedBook: Partial<SavedBook> | null
  addBookOpen: boolean
  setAddBookOpen(open: boolean): void
  /** Run an API mutation, refresh, and surface errors as a toast. */
  mutate<T>(work: () => Promise<T>, errorPrefix?: string): Promise<T | undefined>
}

const AppContext = createContext<AppState | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [books, setBooks] = useState<SavedBook[]>([])
  const [shelves, setShelves] = useState<KnownShelf[]>([])
  const [covers, setCovers] = useState<LibrarySnapshot['covers']>({})
  const [coverProgress, setCoverProgress] = useState<CoverProgress | null>(null)
  const [coversPreset, setCoversPreset] = useState<CoversPreset | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [page, setPage] = useState<Page>('owned')
  const [shelfFocus, setShelfFocus] = useState<ShelfFocus | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [scanner, setScanner] = useState<ScannerSettings>(DEFAULT_SCANNER_SETTINGS)
  const [activeShelf, setActive] = useState<ShelfPoint | null>(null)
  const [openedBook, setOpenedBook] = useState<Partial<SavedBook> | null>(null)
  const [addBookOpen, setAddBookOpen] = useState(false)
  const toastSerial = useRef(0)

  const refresh = useCallback(async () => {
    try {
      const snapshot = await api.library.snapshot()
      setBooks(snapshot.books)
      setShelves(snapshot.shelves)
      setCovers(snapshot.covers ?? {})
      setLoadError('')
    } catch (error) {
      setLoadError(errorMessage(error, 'Bookroom could not open your library database.'))
    } finally {
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    void refresh()
    void api.settings.get<Partial<ScannerSettings>>('scanner').then((saved) => {
      if (saved) setScanner({ ...DEFAULT_SCANNER_SETTINGS, ...saved })
    })
    void api.settings.get<ShelfPoint>('activeShelf').then((point) => setActive(point))
  }, [refresh])

  useEffect(() => setSoundEnabled(scanner.sound), [scanner.sound])

  // Pick up new covers as the background job finds them (at most every 1.5 s).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    void api.covers.status().then(setCoverProgress)
    const off = window.bookroom.events.on((e) => {
      if (e.type !== 'covers-progress') return
      setCoverProgress(e.progress)
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined
          void refresh()
        }, 1500)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [refresh])

  const dismissToast = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), [])

  const toast = useCallback(
    (message: string, options: Omit<Toast, 'id' | 'message'> = {}) => {
      const id = ++toastSerial.current
      setToasts((list) => [...list.slice(-2), { id, message, ...options }])
      setTimeout(() => dismissToast(id), options.action ? 8000 : 4500)
    },
    [dismissToast]
  )

  const navigate = useCallback((next: Page) => {
    setPage(next)
    document.querySelector('.main')?.scrollTo({ top: 0 })
  }, [])

  const showCovers = useCallback(
    (preset: CoversPreset) => {
      setCoversPreset(preset)
      navigate('covers')
    },
    [navigate]
  )

  const showShelf = useCallback(
    (point: ShelfFocus) => {
      setShelfFocus(point)
      navigate('shelves')
    },
    [navigate]
  )

  const updateScanner = useCallback((patch: Partial<ScannerSettings>) => {
    setScanner((current) => {
      const next = { ...current, ...patch }
      void api.settings.set('scanner', next)
      return next
    })
  }, [])

  const setActiveShelf = useCallback((point: ShelfPoint | null) => {
    setActive(point)
    void api.settings.set('activeShelf', point)
  }, [])

  const mutate = useCallback(
    async <T,>(work: () => Promise<T>, errorPrefix = ''): Promise<T | undefined> => {
      try {
        const result = await work()
        await refresh()
        return result
      } catch (error) {
        toast((errorPrefix ? errorPrefix + ' ' : '') + errorMessage(error), { tone: 'error' })
        await refresh()
        return undefined
      }
    },
    [refresh, toast]
  )

  const value = useMemo<AppState>(
    () => ({
      books,
      shelves,
      covers,
      coverProgress,
      coversPreset,
      showCovers,
      loaded,
      loadError,
      refresh,
      page,
      navigate,
      shelfFocus,
      showShelf,
      toasts,
      toast,
      dismissToast,
      scanner,
      updateScanner,
      activeShelf,
      setActiveShelf,
      openBook: setOpenedBook,
      openedBook,
      addBookOpen,
      setAddBookOpen,
      mutate
    }),
    [books, shelves, covers, coverProgress, coversPreset, showCovers, loaded, loadError, refresh, page, navigate, shelfFocus, showShelf, toasts, toast, dismissToast, scanner, updateScanner, activeShelf, setActiveShelf, openedBook, addBookOpen, mutate]
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
