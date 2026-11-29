/**
 * The cover browser: a big, touch-friendly wall of covers, covers standing on
 * the reader's own shelves, and a 3D carousel — plus a swipeable detail view.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { displayLocation, listLocations, norm, readStatusOf, storeLinks } from '@shared/records'
import { authorChecklist, type Candidate } from '@shared/recs'
import { STARTER_CHECKED, STARTER_WANTED } from '@shared/starter'
import { READ_LABELS, STATUS_LABELS, type Book, type SavedBook } from '@shared/types'
import { BookArt } from '../components/BookArt'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { TitleFlourish } from '../decor'
import { api, errorMessage } from '../lib/api'
import { useRecs } from '../lib/useRecs'
import { useApp, type CoversPreset } from '../store'

type Mode = 'wall' | 'shelves' | 'carousel'
type Size = 'S' | 'M' | 'L'
type Collection = NonNullable<CoversPreset['collection']>
type Sort = 'title' | 'author' | 'added' | 'rating' | 'year'

export interface CoverItem {
  key: string
  book: Partial<Book>
  saved?: SavedBook
  state: 'owned' | 'wishlist' | 'other' | 'missing' | 'suggested'
  reason?: string
}

const TILE: Record<Size, number> = { S: 132, M: 184, L: 248 }
const GAP = 22
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const asBook = (c: Candidate): Partial<Book> => ({ ...c }) as unknown as Partial<Book>

/* ------------------------------------------------------------ tiles */

function useAddToLibrary() {
  const app = useApp()
  return async (book: Partial<Book>, status: 'wishlist' | 'owned') => {
    const value: Partial<Book> = {
      title: book.title,
      author: book.author,
      isbn: book.isbn,
      workKey: book.workKey,
      coverId: book.coverId,
      coverUrl: book.coverUrl,
      year: book.year,
      subjects: book.subjects,
      status
    }
    const result = await app.mutate(() => api.library.commit([value]))
    if (result)
      app.toast(status === 'owned' ? `Added “${book.title}” to your collection.` : `Added “${book.title}” to your wish list.`, {
        action: { label: 'Undo', run: () => void app.mutate(() => api.library.undo(result.undo)) }
      })
  }
}

function CoverTile({ item, width, titles, onOpen }: { item: CoverItem; width: number; titles: boolean; onOpen(): void }) {
  const add = useAddToLibrary()
  const app = useApp()
  const local = item.saved ? app.covers[item.saved.id] : undefined
  const ratio = local ? Math.min(1.65, Math.max(1.2, local.h / local.w)) : 1.5
  const notOwned = item.state === 'missing' || item.state === 'suggested'
  return (
    <div className={`covertile${notOwned ? ' not-owned' : ''}`} style={{ width }}>
      <button type="button" className="covertile-cover" style={{ height: Math.round(width * 1.62) }} onClick={onOpen} aria-label={`${item.book.title} by ${item.book.author}`}>
        <span className="covertile-frame" style={{ width, height: Math.round(width * ratio) }}>
          <BookArt book={item.saved ?? item.book} size="wall" />
          {item.saved?.favorite && (
            <span className="covertile-fav" aria-hidden="true">
              <Icon name="heart" size={18} fill />
            </span>
          )}
          {notOwned && <span className="covertile-ribbon">{item.state === 'suggested' ? 'Suggested' : 'Not in your library'}</span>}
        </span>
      </button>
      {notOwned && (
        <button type="button" className="covertile-wish" onClick={() => void add(item.book, 'wishlist')}>
          <Icon name="wishlist" size={18} /> Wish list
        </button>
      )}
      {titles && (
        <div className="covertile-caption">
          <strong>{item.book.title}</strong>
          <span>{String(item.book.author || '').split(';')[0]}</span>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------- virtual wall */

function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  return (el?.closest('.main') as HTMLElement | null) ?? null
}

function VirtualWall({ items, size, titles, onOpen }: { items: CoverItem[]; size: Size; titles: boolean; onOpen(i: number): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1000)
  const [view, setView] = useState({ top: 0, height: 900, offset: 0 })
  const tile = TILE[size]
  const rowH = Math.round(tile * 1.62) + (titles ? 74 : 0) + GAP + (items.some((i) => i.state === 'missing' || i.state === 'suggested') ? 56 : 0)
  const cols = Math.max(1, Math.floor((width + GAP) / (tile + GAP)))
  const rows = Math.ceil(items.length / cols)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const el = ref.current
    const scroller = scrollerOf(el)
    if (!el || !scroller) return
    let frame = 0
    const measure = () => {
      frame = 0
      const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      setView({ top: scroller.scrollTop, height: scroller.clientHeight, offset })
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [items.length])

  const first = Math.max(0, Math.floor((view.top - view.offset) / rowH) - 2)
  const last = Math.min(rows - 1, Math.ceil((view.top - view.offset + view.height) / rowH) + 2)
  const visible: number[] = []
  for (let r = first; r <= last; r++) visible.push(r)

  return (
    <div ref={ref} className="coverwall" style={{ height: rows * rowH }} data-rendered-rows={visible.length}>
      {visible.map((r) => (
        <div key={r} className="coverwall-row" style={{ top: r * rowH, gridTemplateColumns: `repeat(${cols}, ${tile}px)`, gap: GAP }}>
          {items.slice(r * cols, r * cols + cols).map((item, i) => (
            <CoverTile key={item.key} item={item} width={tile} titles={titles} onOpen={() => onOpen(r * cols + i)} />
          ))}
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------- shelf mode */

function ShelfWall({ items, size, titles, onOpen }: { items: CoverItem[]; size: Size; titles: boolean; onOpen(i: number): void }) {
  const app = useApp()
  const tile = Math.round(TILE[size] * 0.85)
  const groups = useMemo(() => {
    const index = new Map(items.map((it, i) => [it, i]))
    const byShelf = new Map<string, CoverItem[]>()
    const loose: CoverItem[] = []
    for (const it of items) {
      const locs = it.saved ? listLocations(it.saved) : []
      if (!locs.length) {
        if (it.saved) loose.push(it)
        continue
      }
      for (const l of locs) {
        const k = `${l.section.toLowerCase()}\u0000${l.shelf.toLowerCase()}`
        if (!byShelf.has(k)) byShelf.set(k, [])
        byShelf.get(k)!.push(it)
      }
    }
    const sections: { name: string; shelves: { name: string; items: CoverItem[] }[] }[] = []
    for (const s of app.shelves) {
      const list = byShelf.get(`${s.section.toLowerCase()}\u0000${s.shelf.toLowerCase()}`)
      if (!list?.length) continue
      let sec = sections.find((x) => x.name.toLowerCase() === s.section.toLowerCase())
      if (!sec) sections.push((sec = { name: s.section, shelves: [] }))
      sec.shelves.push({ name: s.shelf, items: list })
    }
    return { sections, loose, index }
  }, [items, app.shelves])

  const shelfRow = (label: string, list: CoverItem[]) => (
    <div className="woodshelf" key={label}>
      <div className="woodshelf-label">
        <span>{label}</span>
        <small>{list.length === 1 ? '1 book' : `${list.length} books`}</small>
      </div>
      <div className="woodshelf-books">
        {list.map((it) => (
          <CoverTile key={it.key + label} item={it} width={tile} titles={titles} onOpen={() => onOpen(groups.index.get(it)!)} />
        ))}
      </div>
      <div className="woodshelf-plank" aria-hidden="true" />
    </div>
  )

  if (!groups.sections.length && !groups.loose.length) {
    return <p className="notice">No books on shelves match. Shelf mode shows the books in your collection, arranged as they stand on your shelves.</p>
  }
  return (
    <div className="shelfwall">
      {groups.sections.map((sec) => (
        <section key={sec.name} className="shelfwall-section">
          <h2>{sec.name}</h2>
          {sec.shelves.map((sh) => shelfRow(sh.name, sh.items))}
        </section>
      ))}
      {groups.loose.length > 0 && (
        <section className="shelfwall-section">
          <h2>Not on a shelf yet</h2>
          {shelfRow('Waiting for a shelf', groups.loose)}
        </section>
      )}
    </div>
  )
}

/* ---------------------------------------------------------- carousel */

function Carousel({ items, index, setIndex, onOpen }: { items: CoverItem[]; index: number; setIndex(i: number): void; onOpen(i: number): void }) {
  const add = useAddToLibrary()
  const drag = useRef<{ x: number; moved: boolean } | null>(null)
  const flat = reducedMotion()
  const go = useCallback((d: number) => setIndex(Math.max(0, Math.min(items.length - 1, index + d))), [index, items.length, setIndex])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'Enter' && items[index]) onOpen(index)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, index, items, onOpen])

  const current = items[index]
  if (!current) return <p className="notice">No books match.</p>
  const notOwned = current.state === 'missing' || current.state === 'suggested'
  return (
    <div className="carousel">
      <div
        className={flat ? 'carousel-stage flat' : 'carousel-stage'}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, moved: false }
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          if (!d) return
          const dx = e.clientX - d.x
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1)
        }}
        onWheel={(e) => {
          if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 20) go(e.deltaX > 0 ? 1 : -1)
        }}
      >
        {items.slice(Math.max(0, index - 5), index + 6).map((it, k) => {
          const i = Math.max(0, index - 5) + k
          const d = i - index
          const a = Math.abs(d)
          const style: React.CSSProperties = flat
            ? { transform: `translateX(${d * 64}%) scale(${a ? 0.78 : 1})`, opacity: a > 3 ? 0 : a ? 0.6 : 1, zIndex: 20 - a }
            : {
                transform: `translateX(${d === 0 ? 0 : Math.sign(d) * (38 + a * 26)}%) translateZ(${-a * 140}px) rotateY(${d === 0 ? 0 : d < 0 ? 42 : -42}deg)`,
                opacity: a > 4 ? 0 : 1,
                zIndex: 20 - a
              }
          return (
            <button
              type="button"
              key={it.key}
              className={d === 0 ? 'carousel-item focused' : 'carousel-item'}
              style={style}
              aria-label={d === 0 ? `Open ${it.book.title}` : `Show ${it.book.title}`}
              tabIndex={d === 0 ? 0 : -1}
              onClick={() => (d === 0 ? onOpen(i) : setIndex(i))}
            >
              <BookArt book={it.saved ?? it.book} size="xl" />
            </button>
          )
        })}
      </div>
      <div className="carousel-caption" aria-live="polite">
        <strong>{current.book.title}</strong>
        <span className="by">{current.book.author}</span>
        {current.reason && <span className="reccard-reason">{current.reason}</span>}
        <span className="muted small">
          {index + 1} of {items.length}
        </span>
      </div>
      <div className="carousel-controls">
        <button type="button" className="plain big" disabled={index === 0} onClick={() => go(-1)} aria-label="Previous book">
          <Icon name="right" size={26} className="flip" /> Previous
        </button>
        <button type="button" className="btn big" onClick={() => onOpen(index)}>
          Open this book
        </button>
        {notOwned && (
          <button type="button" className="plain big" onClick={() => void add(current.book, 'wishlist')}>
            <Icon name="wishlist" size={20} /> Wish list
          </button>
        )}
        <button type="button" className="plain big" disabled={index >= items.length - 1} onClick={() => go(1)} aria-label="Next book">
          Next <Icon name="right" size={26} />
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------ detail viewer */

function ChooseCoverDialog({ book, onClose }: { book: SavedBook | null; onClose(): void }) {
  const app = useApp()
  const [choices, setChoices] = useState<{ url: string; label: string }[] | null>(null)
  const [busy, setBusy] = useState('')
  useEffect(() => {
    setChoices(null)
    if (book) void api.covers.choices(book.id).then(setChoices)
  }, [book])
  const pick = async (url: string) => {
    if (!book) return
    setBusy(url)
    try {
      await api.covers.useUrl(book.id, url)
      await app.refresh()
      app.toast('Cover changed.')
      onClose()
    } catch (error) {
      app.toast(errorMessage(error), { tone: 'error' })
    } finally {
      setBusy('')
    }
  }
  return (
    <Dialog open={Boolean(book)} title="Choose a different cover" onClose={onClose} wide>
      {book && (
        <>
          <p className="muted">Covers from other editions of “{book.title}”. Tap the one that matches your copy.</p>
          {choices === null ? (
            <p className="notice">Looking for covers…</p>
          ) : choices.length ? (
            <div className="coverchoices">
              {choices.map((c) => (
                <button key={c.url} type="button" className="coverchoice" disabled={Boolean(busy)} onClick={() => void pick(c.url)}>
                  <img src={`bookroom-cover://cover/?u=${encodeURIComponent(c.url)}`} alt="" loading="lazy" onError={(e) => ((e.target as HTMLElement).closest('button')!.style.display = 'none')} />
                  <span>{busy === c.url ? 'Saving…' : c.label}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="notice">No other covers were found. You can use your own photo instead.</p>
          )}
        </>
      )}
    </Dialog>
  )
}

function CoverViewer({ items, index, setIndex, onClose }: { items: CoverItem[]; index: number | null; setIndex(i: number): void; onClose(): void }) {
  const app = useApp()
  const add = useAddToLibrary()
  const [choosing, setChoosing] = useState<SavedBook | null>(null)
  const swipe = useRef<number | null>(null)
  const item = index !== null ? items[index] : undefined
  const saved = item?.saved ? app.books.find((b) => b.id === item.saved!.id) : undefined
  const book = saved ?? item?.book

  useEffect(() => {
    if (index === null) return
    const onKey = (e: KeyboardEvent) => {
      if (choosing) return
      if (e.key === 'ArrowLeft' && index > 0) setIndex(index - 1)
      else if (e.key === 'ArrowRight' && index < items.length - 1) setIndex(index + 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, items.length, setIndex, choosing])

  const sameAuthor = useMemo(() => {
    if (!book?.author) return []
    const a = norm(String(book.author).split(';')[0])
    return app.books.filter((b) => b.id !== saved?.id && norm(String(b.author).split(';')[0]) === a).slice(0, 12)
  }, [book, app.books, saved])

  const photo = async () => {
    if (!saved) return
    try {
      if (await api.covers.usePhoto(saved.id)) {
        await app.refresh()
        app.toast('Your photo is now the cover.')
      }
    } catch (error) {
      app.toast(errorMessage(error), { tone: 'error' })
    }
  }

  const series = (book as unknown as Candidate | undefined)?.series
  const links = book ? storeLinks(book) : {}
  const locs = saved ? listLocations(saved) : []
  return (
    <>
      <Dialog open={index !== null && Boolean(item)} title={item ? `${index! + 1} of ${items.length}` : ''} onClose={onClose} wide>
        {item && book && (
          <div className="viewer">
            <div
              className="viewer-cover"
              onPointerDown={(e) => (swipe.current = e.clientX)}
              onPointerUp={(e) => {
                const start = swipe.current
                swipe.current = null
                if (start === null) return
                const dx = e.clientX - start
                if (dx < -60 && index! < items.length - 1) setIndex(index! + 1)
                if (dx > 60 && index! > 0) setIndex(index! - 1)
              }}
            >
              <button type="button" className="viewer-nav prev" disabled={index === 0} onClick={() => setIndex(index! - 1)} aria-label="Previous book">
                <Icon name="right" size={30} className="flip" />
              </button>
              <BookArt key={item.key} book={book} size="xl" className="viewer-art" />
              <button type="button" className="viewer-nav next" disabled={index === items.length - 1} onClick={() => setIndex(index! + 1)} aria-label="Next book">
                <Icon name="right" size={30} />
              </button>
            </div>
            <div className="viewer-info">
              <h2>{book.title}</h2>
              <p className="detail-author">{book.author || 'Unknown author'}</p>
              {item.reason && <p className="reccard-reason">{item.reason}</p>}
              <div className="pills">
                {saved && <span className={`tag tag-${saved.status}`}>{STATUS_LABELS[saved.status]}</span>}
                {saved && <span className="tag">{READ_LABELS[readStatusOf(saved)]}</span>}
                {(item.state === 'missing' || item.state === 'suggested') && <span className="tag">Not in your library</span>}
                {book.year && <span className="tag">{String(book.year)}</span>}
                {series?.name && (
                  <span className="tag">
                    {series.name}
                    {series.position !== undefined && ` · book ${series.position}`}
                  </span>
                )}
              </div>
              {Number(saved?.rating) > 0 && <p className="stars big-stars" aria-label={`${saved!.rating} stars`}>{'★'.repeat(Number(saved!.rating))}</p>}
              {locs.length > 0 && (
                <p className="rec-location big-loc">
                  {locs.map((l) => (
                    <button
                      key={displayLocation(l)}
                      type="button"
                      className="minor"
                      onClick={() => {
                        onClose()
                        app.showShelf(l)
                      }}
                    >
                      {displayLocation(l)}
                    </button>
                  ))}
                </p>
              )}
              <div className="actionrow">
                {saved ? (
                  <>
                    <button type="button" className="btn touch" onClick={() => app.openBook(saved)}>
                      All details
                    </button>
                    <button type="button" className="plain touch" onClick={() => setChoosing(saved)}>
                      Choose a different cover
                    </button>
                    <button type="button" className="plain touch" onClick={() => void photo()}>
                      Use my own photo
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn touch" onClick={() => void add(book, 'wishlist')}>
                      <Icon name="wishlist" size={18} /> Add to wish list
                    </button>
                    <button type="button" className="plain touch" onClick={() => void add(book, 'owned')}>
                      I own it
                    </button>
                  </>
                )}
              </div>
              <div className="shops">
                {Object.entries(links).map(([name, url]) => (
                  <a key={name} className="plain small" href={url} target="_blank" rel="noopener noreferrer">
                    {name} <Icon name="external" size={13} />
                  </a>
                ))}
              </div>
              {sameAuthor.length > 0 && (
                <>
                  <h3>More by this author in your library</h3>
                  <div className="viewer-more">
                    {sameAuthor.map((b) => {
                      const at = items.findIndex((it) => it.saved?.id === b.id)
                      return (
                        <button key={b.id} type="button" className="viewer-more-item" onClick={() => (at >= 0 ? setIndex(at) : app.openBook(b))} aria-label={b.title}>
                          <BookArt book={b} size="md" />
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </Dialog>
      <ChooseCoverDialog book={choosing} onClose={() => setChoosing(null)} />
    </>
  )
}

/* -------------------------------------------------------------- page */

export function CoversPage() {
  const app = useApp()
  const preset = app.coversPreset
  const [mode, setMode] = useState<Mode>(preset?.mode ?? 'wall')
  const [size, setSize] = useState<Size>('M')
  const [titles, setTitles] = useState(true)
  const [collection, setCollection] = useState<Collection>(preset?.collection ?? 'owned')
  const [author, setAuthor] = useState(preset?.author ?? '')
  const [shelf, setShelf] = useState('any')
  const [reading, setReading] = useState('any')
  const [subject, setSubject] = useState('any')
  const [sort, setSort] = useState<Sort>('title')
  const [query, setQuery] = useState('')
  const [viewer, setViewer] = useState<number | null>(null)
  const [carouselIndex, setCarouselIndex] = useState(0)
  const [bib, setBib] = useState<Candidate[]>([])
  const { state: recs } = useRecs(collection === 'suggested' ? app.books : null)
  const pinch = useRef<{ dist: number; pointers: Map<number, { x: number; y: number }> }>({ dist: 0, pointers: new Map() })

  useEffect(() => {
    void api.settings.get<{ size?: Size; titles?: boolean; mode?: Mode }>('coverView').then((v) => {
      if (v?.size) setSize(v.size)
      if (typeof v?.titles === 'boolean') setTitles(v.titles)
      if (v?.mode && !preset?.mode) setMode(v.mode)
    })
  }, [preset?.mode])
  useEffect(() => void api.settings.set('coverView', { size, titles, mode }), [size, titles, mode])

  const authors = useMemo(() => {
    const counts = new Map<string, { name: string; n: number }>()
    for (const b of app.books)
      for (const name of String(b.author || '').split(/\s*;\s*/).filter(Boolean)) {
        const k = norm(name)
        counts.set(k, { name: counts.get(k)?.name ?? name, n: (counts.get(k)?.n ?? 0) + 1 })
      }
    return [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }, [app.books])
  const subjects = useMemo(() => {
    const counts = new Map<string, number>()
    for (const b of app.books) for (const s of b.subjects || []) counts.set(s, (counts.get(s) ?? 0) + 1)
    return [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([s]) => s)
  }, [app.books])

  const missingAuthor = author || authors[0]?.name || 'Danielle Steel'
  useEffect(() => {
    if (collection !== 'missing') return
    setBib([])
    void api.recs.bibliography(missingAuthor).then((r) => setBib(r.items))
  }, [collection, missingAuthor])

  const items = useMemo<CoverItem[]>(() => {
    let list: CoverItem[]
    if (collection === 'missing') {
      const extra = norm(missingAuthor) === 'danielle steel' ? [...STARTER_WANTED, ...STARTER_CHECKED].map((b) => ({ title: b.title, author: 'Danielle Steel', isbn: b.isbn })) : []
      list = authorChecklist([...extra, ...bib], app.books, missingAuthor)
        .filter((e) => e.state === 'missing')
        .map((e) => ({ key: `m:${e.title}:${e.year}`, book: { ...e, status: undefined } as Partial<Book>, state: 'missing' as const }))
    } else if (collection === 'suggested') {
      list = (recs?.items ?? []).map((r) => ({ key: `s:${r.key}`, book: asBook(r), state: 'suggested' as const, reason: r.reason }))
    } else {
      list = app.books
        .filter((b) => collection === 'all' || b.status === collection)
        .map((b) => ({ key: b.id, book: b, saved: b, state: b.status === 'owned' ? 'owned' : b.status === 'wishlist' ? 'wishlist' : 'other' }))
    }
    const q = norm(query)
    list = list.filter((it) => {
      const b = it.saved ?? it.book
      if (q && !norm([b.title, b.author, b.isbn, ...(b.subjects || [])].join(' ')).includes(q)) return false
      if (author && collection !== 'missing' && !String(b.author || '').split(/\s*;\s*/).some((n) => norm(n) === norm(author))) return false
      if (shelf !== 'any') {
        const locs = it.saved ? listLocations(it.saved) : []
        if (shelf === 'none' ? locs.length > 0 : !locs.some((l) => `${l.section} · ${l.shelf}` === shelf)) return false
      }
      if (reading !== 'any') {
        if (reading === 'favorite' ? !it.saved?.favorite : !it.saved || readStatusOf(it.saved) !== reading) return false
      }
      if (subject !== 'any' && !(b.subjects || []).includes(subject)) return false
      return true
    })
    const t = (x: CoverItem) => String(x.book.title || '')
    const sorters: Record<Sort, (a: CoverItem, b: CoverItem) => number> = {
      title: (a, b) => t(a).localeCompare(t(b), undefined, { numeric: true, sensitivity: 'base' }),
      author: (a, b) => String(a.book.author).split(' ').pop()!.localeCompare(String(b.book.author).split(' ').pop()!) || t(a).localeCompare(t(b)),
      added: (a, b) => String(b.saved?.addedAt ?? '').localeCompare(String(a.saved?.addedAt ?? '')),
      rating: (a, b) => (Number(b.saved?.rating) || 0) - (Number(a.saved?.rating) || 0) || t(a).localeCompare(t(b)),
      year: (a, b) => (Number(String(b.book.year).slice(0, 4)) || 0) - (Number(String(a.book.year).slice(0, 4)) || 0)
    }
    return collection === 'suggested' && sort === 'title' ? list : list.sort(sorters[sort])
  }, [collection, missingAuthor, bib, recs, app.books, query, author, shelf, reading, subject, sort])

  useEffect(() => setCarouselIndex((i) => Math.min(i, Math.max(0, items.length - 1))), [items.length])

  const changeSize = (dir: 1 | -1) => setSize((s) => (['S', 'M', 'L'] as Size[])[Math.max(0, Math.min(2, ['S', 'M', 'L'].indexOf(s) + dir))])

  const progress = app.coverProgress
  return (
    <div
      className="coverspage"
      onWheel={(e) => {
        if (e.ctrlKey && mode !== 'carousel') {
          e.preventDefault()
          changeSize(e.deltaY < 0 ? 1 : -1)
        }
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'touch') pinch.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      }}
      onPointerMove={(e) => {
        const p = pinch.current
        if (!p.pointers.has(e.pointerId)) return
        p.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (p.pointers.size !== 2) return
        const [a, b] = [...p.pointers.values()]
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        if (!p.dist) p.dist = dist
        else if (dist / p.dist > 1.3) {
          changeSize(1)
          p.dist = dist
        } else if (dist / p.dist < 0.75) {
          changeSize(-1)
          p.dist = dist
        }
      }}
      onPointerUp={(e) => {
        pinch.current.pointers.delete(e.pointerId)
        if (pinch.current.pointers.size < 2) pinch.current.dist = 0
      }}
    >
      <div className="section-title">
        <h1>Covers</h1>
        <span className="count">{items.length}</span>
        <TitleFlourish />
      </div>

      <div className="covers-toolbar">
        <div className="segmented big" role="radiogroup" aria-label="View">
          {(
            [
              ['wall', 'Cover wall', 'grid'],
              ['shelves', 'On shelves', 'shelves'],
              ['carousel', 'Carousel', 'owned']
            ] as const
          ).map(([m, label, icon]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
              <Icon name={icon} size={18} /> {label}
            </button>
          ))}
        </div>
        {mode !== 'carousel' && (
          <div className="segmented big" role="radiogroup" aria-label="Cover size">
            {(['S', 'M', 'L'] as Size[]).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={size === s} onClick={() => setSize(s)} aria-label={{ S: 'Small covers', M: 'Medium covers', L: 'Large covers' }[s]}>
                {s}
              </button>
            ))}
          </div>
        )}
        {mode !== 'carousel' && (
          <button type="button" className="plain touch" aria-pressed={titles} onClick={() => setTitles((t) => !t)}>
            {titles ? 'Hide titles' : 'Show titles'}
          </button>
        )}
        <span className="spacer" />
        <div className="cover-job" role="status">
          {progress?.running ? (
            <>
              <span className="spinner" aria-hidden="true" /> Finding covers… {progress.done} of {progress.total}
              <progress max={progress.total || 1} value={progress.done} />
            </>
          ) : (
            <>
              <span className="muted small">{progress?.message || `${progress?.found ?? 0} covers saved`}</span>
              <button type="button" className="plain touch" onClick={() => void api.covers.findMissing()}>
                Find missing covers
              </button>
            </>
          )}
        </div>
      </div>

      <div className="tools covers-filters">
        <label className="searchbox">
          <Icon name="search" size={17} />
          <input type="search" placeholder="Search title, author, ISBN or subject" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search covers" />
        </label>
        <label className="field inline">
          Show
          <select value={collection} onChange={(e) => setCollection(e.target.value as Collection)}>
            <option value="owned">My collection</option>
            <option value="wishlist">Wish list</option>
            <option value="all">All records</option>
            <option value="missing">Missing from an author</option>
            <option value="suggested">Suggested for me</option>
          </select>
        </label>
        <label className="field inline">
          Author
          <select value={author} onChange={(e) => setAuthor(e.target.value)}>
            {collection !== 'missing' && <option value="">Any author</option>}
            {authors.map((a) => (
              <option key={a.name} value={a.name}>
                {a.name} ({a.n})
              </option>
            ))}
            {collection === 'missing' && !authors.some((a) => norm(a.name) === 'danielle steel') && <option value="Danielle Steel">Danielle Steel</option>}
          </select>
        </label>
        {collection !== 'missing' && collection !== 'suggested' && (
          <>
            <label className="field inline">
              Shelf
              <select value={shelf} onChange={(e) => setShelf(e.target.value)}>
                <option value="any">Any shelf</option>
                <option value="none">Not on a shelf</option>
                {app.shelves.map((s) => (
                  <option key={`${s.section} · ${s.shelf}`} value={`${s.section} · ${s.shelf}`}>
                    {s.section} · {s.shelf}
                  </option>
                ))}
              </select>
            </label>
            <label className="field inline">
              Reading
              <select value={reading} onChange={(e) => setReading(e.target.value)}>
                <option value="any">Any</option>
                <option value="unread">Not read yet</option>
                <option value="reading">Reading now</option>
                <option value="read">Read</option>
                <option value="favorite">Favourites ♥</option>
              </select>
            </label>
          </>
        )}
        {subjects.length > 0 && (
          <label className="field inline">
            Subject
            <select value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="any">Any subject</option>
              {subjects.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field inline">
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="title">{collection === 'suggested' ? 'Best match' : 'Title'}</option>
            <option value="author">Author</option>
            <option value="added">Recently added</option>
            <option value="rating">My rating</option>
            <option value="year">Year</option>
          </select>
        </label>
      </div>

      {!items.length ? (
        <p className="notice">
          {collection === 'missing'
            ? 'Looking up this author’s books… (or you already have them all)'
            : collection === 'suggested'
              ? 'No suggestions yet — open Discover and refresh suggestions.'
              : 'No books match. Try a different filter.'}
        </p>
      ) : mode === 'wall' ? (
        <VirtualWall items={items} size={size} titles={titles} onOpen={setViewer} />
      ) : mode === 'shelves' ? (
        <ShelfWall items={items} size={size} titles={titles} onOpen={setViewer} />
      ) : (
        <Carousel items={items} index={carouselIndex} setIndex={setCarouselIndex} onOpen={setViewer} />
      )}

      <CoverViewer
        items={items}
        index={viewer}
        setIndex={(i) => {
          setViewer(i)
          if (mode === 'carousel') setCarouselIndex(i)
        }}
        onClose={() => setViewer(null)}
      />
    </div>
  )
}

