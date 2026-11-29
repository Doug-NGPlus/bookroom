import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { UndoToken } from '@shared/api'
import { describePriceAddOn, parseBarcode, toIsbn13 } from '@shared/isbn'
import { displayLocation, listLocations, sameLocation } from '@shared/records'
import type { Book, LookupResult, PlaceChoice, SavedBook, ShelfPoint } from '@shared/types'
import { api, errorMessage } from '../lib/api'
import { playCue } from '../lib/sound'
import { useApp } from '../store'

export type ScanState =
  | 'looking'
  | 'saved'
  | 'already'
  | 'conflict'
  | 'needs-details'
  | 'offline'
  | 'retail'
  | 'error'
  | 'undone'

export interface ScanItem {
  id: number
  created: number
  raw: string
  isbn?: string
  isbn10?: string | null
  upc?: string
  addOn?: string
  price?: string
  state: ScanState
  message: string
  book?: Partial<Book>
  savedId?: string
  undo?: UndoToken
  status: 'owned' | 'wishlist'
  location: ShelfPoint | null
  conflicts?: ShelfPoint[]
  source?: string
  /** Bumped when the same ISBN is scanned again, to flash the row. */
  flash?: number
}

export interface Rejection {
  message: string
  code: string
  at: number
}

interface ScanQueueState {
  items: ScanItem[]
  enqueue(raw: string): void
  rejection: Rejection | null
  lastItemId: number | null
  pairId: number | null
  setPairId(id: number | null): void
  changeStatus(id: number, status: 'owned' | 'wishlist'): Promise<void>
  changeLocation(id: number, location: ShelfPoint | null): Promise<void>
  resolveConflict(id: number, choice: PlaceChoice): Promise<void>
  saveDetails(id: number, book: Partial<Book>): Promise<void>
  matchExisting(id: number, book: SavedBook): Promise<void>
  undo(id: number): Promise<void>
  undoLast(): Promise<void>
  retry(id: number): void
  remove(id: number): void
  clearFinished(): void
}

const Ctx = createContext<ScanQueueState | null>(null)
const STORAGE_KEY = 'scanQueue'
const FINISHED: ScanState[] = ['saved', 'already', 'undone']

const where = (point: ShelfPoint | null) => (point ? displayLocation(point) : '')

export function ScanQueueProvider({ children }: { children: ReactNode }) {
  const app = useApp()
  const [items, setItems] = useState<ScanItem[]>([])
  const [rejection, setRejection] = useState<Rejection | null>(null)
  const [lastItemId, setLastItemId] = useState<number | null>(null)
  const [pairId, setPairId] = useState<number | null>(null)
  const ref = useRef<ScanItem[]>([])
  const serial = useRef(0)
  const restored = useRef(false)
  const lookupRef = useRef<((id: number) => Promise<void>) | null>(null)
  const appRef = useRef(app)
  useEffect(() => {
    appRef.current = app
  }, [app])

  const commitItems = useCallback((next: ScanItem[]) => {
    ref.current = next
    setItems(next)
  }, [])
  const get = (id: number) => ref.current.find((i) => i.id === id)
  const patch = useCallback(
    (id: number, changes: Partial<ScanItem>) => {
      commitItems(ref.current.map((i) => (i.id === id ? { ...i, ...changes } : i)))
    },
    [commitItems]
  )

  /* ---------------------------------------------------------- saving */

  const save = useCallback(
    async (id: number, choice?: PlaceChoice) => {
      const item = get(id)
      if (!item?.book?.title) return
      const { refresh } = appRef.current
      const data: Partial<Book> = { ...item.book, status: item.status }
      if (item.isbn) data.isbn = item.isbn
      if (item.upc) {
        data.upc = (item.book.upc as string) || item.upc
        data.upcs = [...new Set([...((item.book.upcs as string[]) || []), item.upc])]
        if (item.addOn) data.upcSupplement = item.addOn
      }
      delete data.id
      delete data.locations
      try {
        const shelved = item.status === 'owned' && item.location
        if (shelved) {
          const result = await api.library.place(data, item.location!, choice)
          if (!result.ok) {
            patch(id, {
              state: 'conflict',
              conflicts: result.conflicts,
              message: 'You already have this edition on another shelf. Did you move it, or is this another copy?'
            })
            playCue('review')
            return
          }
          const already = result.sameShelf && !result.undo?.entries.length
          patch(id, {
            state: already ? 'already' : 'saved',
            savedId: result.id,
            undo: result.undo?.entries.length ? result.undo : undefined,
            conflicts: undefined,
            message: already
              ? `Already on ${where(item.location)}.`
              : result.added
                ? `Added to ${where(item.location)}.`
                : result.before?.status === 'wishlist'
                  ? `Moved from your wish list to ${where(item.location)}.`
                  : `Now on ${where(item.location)}.`
          })
          playCue(already ? 'duplicate' : 'saved')
        } else {
          const result = await api.library.commit([data])
          const before = result.undo.entries[0]?.before
          const already = !result.added && !result.updated
          const existing = appRef.current.books.find((b) => b.id === result.ids[0])
          const ownedAlready = item.status === 'wishlist' && existing?.status === 'owned'
          patch(id, {
            state: already || ownedAlready ? 'already' : 'saved',
            savedId: result.ids[0],
            undo: result.undo.entries.length ? result.undo : undefined,
            message: ownedAlready
              ? 'You already own this book.'
              : already
                ? `Already ${item.status === 'owned' ? 'in your library' : 'on your wish list'}.`
                : result.added
                  ? item.status === 'owned'
                    ? 'Added to your library.'
                    : 'Added to your wish list.'
                  : before?.status === 'wishlist' && item.status === 'owned'
                    ? 'Moved from your wish list to your library.'
                    : 'Updated in your library.'
          })
          playCue(already || ownedAlready ? 'duplicate' : 'saved')
        }
      } catch (error) {
        patch(id, { state: 'error', message: errorMessage(error, 'This book could not be saved.') })
        playCue('invalid')
      } finally {
        await refresh()
      }
    },
    [patch]
  )

  /* --------------------------------------------------------- lookups */

  const lookup = useCallback(
    async (id: number) => {
      const item = get(id)
      if (!item?.isbn) return
      patch(id, { state: 'looking', message: 'Looking up this edition…' })
      // Books already in the library need no network.
      const local = appRef.current.books.find((b) => toIsbn13(b.isbn) === item.isbn)
      if (local) {
        patch(id, { book: local, source: 'library' })
        return save(id)
      }
      let result: LookupResult
      try {
        result = await api.lookup.isbn(item.isbn)
      } catch (error) {
        result = { status: 'error', message: errorMessage(error) }
      }
      if (!get(id) || get(id)!.state !== 'looking') return // removed or edited meanwhile
      if (result.status === 'found') {
        patch(id, { book: result.book, source: result.source })
        await save(id)
      } else if (result.status === 'not-found') {
        patch(id, { state: 'needs-details', message: 'No online record for this ISBN. Add the title and author to save it.' })
        playCue('review')
      } else if (result.status === 'offline') {
        patch(id, { state: 'offline', message: 'You’re offline. Bookroom will look this up when you reconnect — or enter it now.' })
        playCue('review')
      } else if (result.retryAfterMs) {
        // Book services are rate-limiting: wait, then try again automatically.
        patch(id, { state: 'offline', message: 'The book catalogs are busy. Bookroom will try again shortly — or enter the details now.' })
        setTimeout(() => {
          if (get(id)?.state === 'offline') void lookupRef.current?.(id)
        }, result.retryAfterMs + 1000)
      } else {
        patch(id, { state: 'needs-details', message: `${result.message} You can enter the details yourself.` })
        playCue('review')
      }
    },
    [patch, save]
  )

  useEffect(() => {
    lookupRef.current = lookup
  }, [lookup])

  /* ------------------------------------------------------- scanning */

  const reject = (message: string, code: string) => {
    setRejection({ message, code, at: Date.now() })
    playCue('invalid')
  }

  const enqueue = useCallback(
    (raw: string) => {
      const { scanner, activeShelf, books } = appRef.current
      const parsed = parseBarcode(raw)
      if (parsed.kind === 'invalid' || parsed.kind === 'not-book') {
        reject(parsed.message, parsed.kind === 'invalid' ? parsed.input.trim() : parsed.code)
        return
      }
      setRejection(null)

      if (pairId !== null && get(pairId)) {
        if (parsed.kind !== 'isbn') {
          reject('That’s another retail code. Scan the ISBN printed inside the book (978… or 979…).', parsed.code)
          return
        }
        const target = pairId
        setPairId(null)
        patch(target, { isbn: parsed.isbn13, isbn10: parsed.isbn10, state: 'looking' })
        setLastItemId(target)
        void lookup(target)
        return
      }

      if (parsed.kind === 'isbn') {
        const twin = ref.current.find((i) => i.isbn === parsed.isbn13 && i.state !== 'undone')
        if (twin) {
          const flashed = { ...twin, flash: Date.now() }
          commitItems([flashed, ...ref.current.filter((i) => i.id !== twin.id)])
          setLastItemId(twin.id)
          playCue('duplicate')
          setRejection({ message: 'Already scanned in this session — see the highlighted book.', code: parsed.isbn13, at: Date.now() })
          return
        }
      }

      const id = ++serial.current
      const status = scanner.defaultStatus
      const base: ScanItem = {
        id,
        created: Date.now(),
        raw,
        status,
        location: status === 'owned' ? activeShelf : null,
        state: 'looking',
        message: 'Looking up this edition…'
      }
      if (parsed.kind === 'isbn') {
        Object.assign(base, { isbn: parsed.isbn13, isbn10: parsed.isbn10, addOn: parsed.addOn, price: describePriceAddOn(parsed.addOn) })
        commitItems([base, ...ref.current])
        setLastItemId(id)
        void lookup(id)
      } else {
        const matches = books.filter((b) => [b.upc, ...((b.upcs as string[]) || [])].some((u) => u && u === parsed.code))
        Object.assign(base, {
          upc: parsed.code,
          addOn: parsed.addOn,
          state: 'retail' as const,
          message: matches.length ? 'This retail code matches a book you’ve scanned before. Confirm it, or scan the inside ISBN.' : parsed.message
        })
        commitItems([base, ...ref.current])
        setLastItemId(id)
        playCue('review')
      }
    },
    [commitItems, lookup, pairId, patch]
  )

  /* ----------------------------------------------------- item actions */

  const resave = useCallback(
    async (id: number, changes: Partial<ScanItem>) => {
      const item = get(id)
      if (!item) return
      if (item.undo) {
        try {
          await api.library.undo(item.undo)
        } catch (error) {
          appRef.current.toast(errorMessage(error), { tone: 'error' })
          return
        }
      }
      patch(id, { ...changes, undo: undefined })
      if (item.book?.title && !['retail', 'looking', 'offline', 'needs-details'].includes(item.state)) await save(id)
      else await appRef.current.refresh()
    },
    [patch, save]
  )

  const changeStatus = useCallback(
    (id: number, status: 'owned' | 'wishlist') => {
      const item = get(id)
      const location = status === 'owned' ? (item?.location ?? appRef.current.activeShelf) : null
      return resave(id, { status, location })
    },
    [resave]
  )

  const changeLocation = useCallback(
    (id: number, location: ShelfPoint | null) => resave(id, { location, status: location ? 'owned' : (get(id)?.status ?? 'owned') }),
    [resave]
  )

  const resolveConflict = useCallback((id: number, choice: PlaceChoice) => save(id, choice), [save])

  const saveDetails = useCallback(
    async (id: number, book: Partial<Book>) => {
      const isbn = toIsbn13(book.isbn)
      patch(id, { book: { ...get(id)?.book, ...book }, isbn: isbn || get(id)?.isbn, state: 'looking', message: 'Saving…' })
      if (pairId === id) setPairId(null)
      await save(id)
    },
    [patch, save, pairId]
  )

  const matchExisting = useCallback(
    async (id: number, book: SavedBook) => {
      patch(id, { book, isbn: toIsbn13(book.isbn) || undefined, state: 'looking' })
      await save(id)
    },
    [patch, save]
  )

  const undo = useCallback(
    async (id: number) => {
      const item = get(id)
      if (!item?.undo) return
      try {
        await api.library.undo(item.undo)
        patch(id, { state: 'undone', undo: undefined, message: 'Undone — this scan was not saved.' })
      } catch (error) {
        appRef.current.toast(errorMessage(error), { tone: 'error' })
      }
      await appRef.current.refresh()
    },
    [patch]
  )

  const undoLast = useCallback(async () => {
    const last = ref.current.find((i) => i.undo)
    if (last) await undo(last.id)
  }, [undo])

  const retry = useCallback((id: number) => void lookup(id), [lookup])

  const remove = useCallback(
    (id: number) => {
      commitItems(ref.current.filter((i) => i.id !== id))
      if (pairId === id) setPairId(null)
    },
    [commitItems, pairId]
  )

  const clearFinished = useCallback(() => commitItems(ref.current.filter((i) => !FINISHED.includes(i.state))), [commitItems])

  /* ---------------------------------------------------- persistence */

  useEffect(() => {
    void api.settings.get<ScanItem[]>(STORAGE_KEY).then((saved) => {
      restored.current = true
      if (!Array.isArray(saved) || !saved.length) return
      serial.current = Math.max(0, ...saved.map((i) => i.id))
      commitItems(saved)
      for (const item of saved) if (item.state === 'looking' && item.isbn) void lookup(item.id)
    })
  }, [commitItems, lookup])

  useEffect(() => {
    if (!restored.current) return
    const timer = setTimeout(() => void api.settings.set(STORAGE_KEY, items.slice(0, 150).map(({ flash: _f, ...rest }) => rest)), 400)
    return () => clearTimeout(timer)
  }, [items])

  // Retry offline lookups automatically when the connection returns.
  useEffect(() => {
    const onOnline = () => ref.current.filter((i) => i.state === 'offline').forEach((i) => void lookup(i.id))
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [lookup])

  const value = useMemo<ScanQueueState>(
    () => ({
      items,
      enqueue,
      rejection,
      lastItemId,
      pairId,
      setPairId,
      changeStatus,
      changeLocation,
      resolveConflict,
      saveDetails,
      matchExisting,
      undo,
      undoLast,
      retry,
      remove,
      clearFinished
    }),
    [items, enqueue, rejection, lastItemId, pairId, changeStatus, changeLocation, resolveConflict, saveDetails, matchExisting, undo, undoLast, retry, remove, clearFinished]
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useScanQueue(): ScanQueueState {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useScanQueue must be used inside ScanQueueProvider')
  return ctx
}

export function retailMatches(books: SavedBook[], upc: string | undefined): SavedBook[] {
  if (!upc) return []
  return books.filter((b) => [b.upc, ...((b.upcs as string[]) || [])].some((u) => u && u === upc))
}

export function itemLocations(item: ScanItem, books: SavedBook[]): ShelfPoint[] {
  const saved = books.find((b) => b.id === item.savedId)
  return saved ? listLocations(saved) : []
}

export const isFinished = (item: ScanItem) => FINISHED.includes(item.state)
export const sameShelf = sameLocation
