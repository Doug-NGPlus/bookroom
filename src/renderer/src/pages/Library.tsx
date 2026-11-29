import { useEffect, useMemo, useRef, useState } from 'react'
import { listLocations, norm, readStatusOf } from '@shared/records'
import { STATUS_LABELS, STATUSES, type SavedBook, type Status } from '@shared/types'
import { BookGrid } from '../components/BookCard'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { useApp, type Page } from '../store'
import { TitleFlourish } from '../decor'

type Sort = 'title' | 'author' | 'added' | 'rating' | 'year'

const TITLES: Partial<Record<Page, string>> = { owned: 'My collection', wishlist: 'Wish list', all: 'All records' }
const PAGE_SIZE = 60

const surname = (author: string) => {
  const first = author.split(';')[0].trim()
  if (first.includes(',')) return first.split(',')[0].trim()
  return first.split(/\s+/).pop() || ''
}

export function LibraryPage({ page }: { page: 'owned' | 'wishlist' | 'all' }) {
  const app = useApp()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>(page === 'owned' ? 'title' : 'added')
  const [status, setStatus] = useState<Status | 'any'>('any')
  const [placed, setPlaced] = useState<'any' | 'placed' | 'unplaced'>('any')
  const [reading, setReading] = useState<'any' | 'unread' | 'reading' | 'read' | 'favorite'>('any')
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setQuery('')
    setStatus('any')
    setPlaced('any')
    setLimit(PAGE_SIZE)
  }, [page])

  useEffect(() => {
    void window.bookroom.settings.get<'grid' | 'list'>('layout').then((l) => l && setLayout(l))
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        search.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const base = useMemo(() => app.books.filter((b) => page === 'all' || b.status === page), [app.books, page])

  const results = useMemo(() => {
    const q = norm(query)
    const digits = query.replace(/[-\s]/g, '')
    const filtered = base.filter((b) => {
      if (status !== 'any' && b.status !== status) return false
      const locs = listLocations(b)
      if (placed === 'placed' && !locs.length) return false
      if (placed === 'unplaced' && locs.length) return false
      if (reading === 'favorite' && !b.favorite) return false
      if (reading !== 'any' && reading !== 'favorite' && readStatusOf(b) !== reading) return false
      if (!q) return true
      const hay = norm([b.title, b.author, b.isbn, b.upc, b.publisher, b.notes, ...(b.subjects || []), ...locs.map((p) => `${p.section} ${p.shelf}`)].join(' '))
      return hay.includes(q) || (/^\d{4,}$/.test(digits) && String(b.isbn || '').includes(digits))
    })
    const byTitle = (a: SavedBook, b: SavedBook) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    const sorters: Record<Sort, (a: SavedBook, b: SavedBook) => number> = {
      title: byTitle,
      author: (a, b) => surname(a.author).localeCompare(surname(b.author)) || a.author.localeCompare(b.author) || byTitle(a, b),
      added: (a, b) => String(b.addedAt).localeCompare(String(a.addedAt)) || byTitle(a, b),
      rating: (a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || byTitle(a, b),
      year: (a, b) => (Number(String(b.year).slice(0, 4)) || 0) - (Number(String(a.year).slice(0, 4)) || 0) || byTitle(a, b)
    }
    return filtered.sort(sorters[sort])
  }, [base, query, status, placed, reading, sort])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const b of app.books) c[b.status] = (c[b.status] || 0) + 1
    return c
  }, [app.books])

  const title = TITLES[page]!
  if (!app.loaded) return <div className="loading">Opening your library…</div>

  return (
    <>
      <div className="section-title">
        <h1>{title}</h1>
        <span className="count">{base.length}</span>
        {base.length > 0 && (
          <button type="button" className="plain touch" onClick={() => app.showCovers({ mode: 'wall', collection: page })}>
            <Icon name="covers" size={18} /> Show as covers
          </button>
        )}
        <TitleFlourish />
      </div>
      {page === 'all' && <p className="muted">Everything in your catalog — owned books, wish list and reading history.</p>}

      {!base.length ? (
        page === 'owned' ? (
          <EmptyState
            title="Start with the books you own."
            body="Plug in your barcode scanner and scan a shelf — each book remembers its section and shelf so you can find it again. Or bring your library over from the old Bookroom or Goodreads."
            primary={{ label: 'Scan books', onClick: () => app.navigate('scan') }}
            secondary={{ label: 'Import my library', onClick: () => app.navigate('transfer') }}
          />
        ) : page === 'wishlist' ? (
          <EmptyState
            title="Which book comes next?"
            body="Browse an author’s books in Discover, add the unchecked titles from your Danielle Steel checklist, or set the scanner to “Wish list” and scan books in a store."
            primary={{ label: 'Find books', onClick: () => app.navigate('discover') }}
            secondary={{ label: 'Import checklist', onClick: () => app.navigate('transfer') }}
          />
        ) : (
          <EmptyState
            title="Your catalog is empty."
            body="Scan an ISBN, add a title by hand, or import a Goodreads export or Bookroom backup."
            primary={{ label: 'Add a book', onClick: () => app.setAddBookOpen(true) }}
            secondary={{ label: 'Import books', onClick: () => app.navigate('transfer') }}
          />
        )
      ) : (
        <>
          <div className="tools">
            <label className="searchbox">
              <Icon name="search" size={17} />
              <input
                ref={search}
                type="search"
                placeholder="Search title, author, ISBN, subject or shelf"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setLimit(PAGE_SIZE)
                }}
                aria-label="Search books"
              />
            </label>
            {page === 'all' && (
              <label className="field inline">
                Collection
                <select value={status} onChange={(e) => setStatus(e.target.value as Status | 'any')}>
                  <option value="any">Any</option>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]} ({counts[s] || 0})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {page !== 'wishlist' && (
              <label className="field inline">
                Shelf
                <select value={placed} onChange={(e) => setPlaced(e.target.value as typeof placed)}>
                  <option value="any">Any</option>
                  <option value="placed">On a shelf</option>
                  <option value="unplaced">No location yet</option>
                </select>
              </label>
            )}
            <label className="field inline">
              Reading
              <select value={reading} onChange={(e) => setReading(e.target.value as typeof reading)}>
                <option value="any">Any</option>
                <option value="unread">Not read yet</option>
                <option value="reading">Reading now</option>
                <option value="read">Read</option>
                <option value="favorite">Favourites ♥</option>
              </select>
            </label>
            <label className="field inline">
              Sort
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="title">Title</option>
                <option value="author">Author</option>
                <option value="added">Recently added</option>
                <option value="rating">My rating</option>
                <option value="year">Year</option>
              </select>
            </label>
            <div className="segmented" role="group" aria-label="Layout">
              {(['grid', 'list'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={layout === l}
                  aria-label={l === 'grid' ? 'Grid view' : 'List view'}
                  onClick={() => {
                    setLayout(l)
                    void window.bookroom.settings.set('layout', l)
                  }}
                >
                  <Icon name={l} size={16} />
                </button>
              ))}
            </div>
          </div>
          {(query || status !== 'any' || placed !== 'any' || reading !== 'any') && (
            <p className="muted small">
              {results.length} matching {results.length === 1 ? 'book' : 'books'}
            </p>
          )}
          {results.length ? (
            <BookGrid books={results.slice(0, limit)} showStatus={page === 'all'} layout={layout} />
          ) : (
            <p className="notice">No books match. Try a different search.</p>
          )}
          {results.length > limit && (
            <button className="plain more" onClick={() => setLimit((l) => l + PAGE_SIZE * 2)}>
              Show more ({results.length - limit})
            </button>
          )}
        </>
      )}
    </>
  )
}
