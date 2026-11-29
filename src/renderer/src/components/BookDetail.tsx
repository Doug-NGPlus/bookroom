import { useEffect, useState } from 'react'
import { displayIsbn, isbn13To10 } from '@shared/isbn'
import { displayLocation, listLocations, readStatusOf, sameLocation, storeLinks } from '@shared/records'
import { STARTER_WANTED } from '@shared/starter'
import { READ_LABELS, STATUS_LABELS, STATUSES, type Book, type ReadStatus, type SavedBook, type ShelfPoint, type Status } from '@shared/types'
import { api } from '../lib/api'
import { useApp } from '../store'
import { BookArt } from './BookArt'
import { useSavedMatch } from './BookCard'
import { BookForm } from './BookForm'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { ShelfPicker } from './ShelfPicker'

function Stars({ value, onChange }: { value: number; onChange(v: number): void }) {
  return (
    <div className="stars-input" role="radiogroup" aria-label="My rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className={n <= value ? 'on' : ''}
          onClick={() => onChange(value === n ? 0 : n)}
        >
          <Icon name="star" fill={n <= value} size={20} />
        </button>
      ))}
    </div>
  )
}

export function BookDetailDialog() {
  const { openedBook, openBook } = useApp()
  return (
    <Dialog open={Boolean(openedBook)} title="Book details" onClose={() => openBook(null)} wide>
      {openedBook && <BookDetail key={(openedBook.id as string) || openedBook.title} book={openedBook} />}
    </Dialog>
  )
}

function BookDetail({ book }: { book: Partial<Book> }) {
  const app = useApp()
  const match = useSavedMatch()
  const saved: SavedBook | undefined = match(book).exact
  const data: Partial<Book> = saved ? { ...book, ...saved } : book
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState<Status>(saved?.status ?? 'wishlist')
  const [rating, setRating] = useState(Number(data.rating) || 0)
  const [subjects, setSubjects] = useState((data.subjects || []).join(', '))
  const [notes, setNotes] = useState((data.notes as string) || '')
  const [placing, setPlacing] = useState<ShelfPoint | null>(null)
  const [readStatus, setReadStatus] = useState<ReadStatus>(readStatusOf(data))
  const [favorite, setFavorite] = useState(Boolean(data.favorite))

  useEffect(() => {
    setStatus(saved?.status ?? 'wishlist')
  }, [saved?.status])

  const close = () => app.openBook(null)
  const locations = listLocations(data)
  const asinFor = (isbn: string) => STARTER_WANTED.find((w) => w.isbn === isbn)?.asin
  const links = storeLinks(data, asinFor)
  const isbn10 = data.isbn ? isbn13To10(data.isbn) : null
  const pills = [
    data.format,
    data.year && String(data.year),
    data.publisher,
    data.pages && `${data.pages} pages`,
    data.isbn && `ISBN ${displayIsbn(data.isbn)}`,
    isbn10 && `ISBN-10 ${isbn10}`,
    data.upc && `UPC ${data.upc}`
  ].filter(Boolean) as string[]

  const saveChanges = async (event: React.FormEvent) => {
    event.preventDefault()
    const edits: Partial<Book> = {
      status,
      rating,
      readStatus,
      favorite,
      dateRead: readStatus === 'read' ? (data.dateRead as string) || new Date().toISOString().slice(0, 10) : undefined,
      subjects: subjects.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 80),
      notes: notes.trim() || undefined
    }
    if (saved) {
      if (status !== 'owned' && locations.length) edits.locations = []
      const result = await app.mutate(() => api.library.update(saved.id, edits))
      if (result) app.toast(`Saved · ${STATUS_LABELS[status]}.`)
    } else {
      const value = { ...data, ...edits }
      delete value.reason
      const result = await app.mutate(() => api.library.commit([value]))
      if (result) app.toast(`Added to ${STATUS_LABELS[status]}.`, { action: { label: 'Undo', run: () => void app.mutate(() => api.library.undo(result.undo)) } })
    }
    close()
  }

  const quickAdd = async (target: Status) => {
    const value = { ...data, status: target }
    delete value.reason
    const result = await app.mutate(() => api.library.commit([value]))
    if (result) {
      app.toast(target === 'owned' ? 'Added to your library.' : 'Added to your wish list.', {
        action: { label: 'Undo', run: () => void app.mutate(() => api.library.undo(result.undo)) }
      })
    }
  }

  const removeRecord = async () => {
    if (!saved) return
    const token = await app.mutate(() => api.library.remove(saved.id))
    close()
    if (token) app.toast(`Removed “${saved.title}”.`, { action: { label: 'Undo', run: () => void app.mutate(() => api.library.undo(token)) } })
  }

  const setLocations = (next: ShelfPoint[]) =>
    saved && app.mutate(() => api.library.update(saved.id, { locations: next, ...(next.length ? { status: 'owned' as const } : {}) }))

  if (editing && saved) {
    return (
      <BookForm
        initial={saved}
        submitLabel="Save details"
        showStatus={false}
        showShelf={false}
        onCancel={() => setEditing(false)}
        onSubmit={async ({ book: edits }) => {
          await app.mutate(() => api.library.update(saved.id, edits))
          setEditing(false)
          app.toast('Details saved.')
        }}
      />
    )
  }

  return (
    <div className="detail">
      <div className="detail-head">
        <BookArt book={data} size="xl" />
        <div className="detail-title">
          <h2>{data.title}</h2>
          <p className="detail-author">{data.author || 'Unknown author'}</p>
          {data.reason && <p className="reason">{data.reason}</p>}
          <div className="pills">
            {saved && <span className={`tag tag-${saved.status}`}>{STATUS_LABELS[saved.status]}</span>}
            {pills.map((p) => (
              <span className="tag" key={p}>
                {p}
              </span>
            ))}
          </div>
          {data.readShelf && <p className="muted small">Goodreads shelf: {data.readShelf}</p>}
          {saved && (
            <button type="button" className="minor" onClick={() => setEditing(true)}>
              <Icon name="edit" size={15} /> Edit title, author or ISBN
            </button>
          )}
        </div>
      </div>

      {saved && (
        <section className="location-panel">
          <h3>
            <Icon name="pin" size={16} /> {locations.length ? 'Where to find it' : 'Physical location'}
          </h3>
          {locations.length ? (
            <div className="location-links">
              {locations.map((p) => (
                <span className="location-chip" key={displayLocation(p)}>
                  <button
                    type="button"
                    className="minor"
                    onClick={() => {
                      close()
                      app.showShelf(p)
                    }}
                  >
                    {displayLocation(p)}
                  </button>
                  <button type="button" className="chip-x" aria-label={`Remove from ${displayLocation(p)}`} onClick={() => void setLocations(locations.filter((l) => !sameLocation(l, p)))}>
                    <Icon name="close" size={13} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="muted small">Not on a shelf yet. Pick one below, or scan it while scanning a shelf.</p>
          )}
          <div className="place-row">
            <ShelfPicker value={placing} onChange={setPlacing} allowNone noneLabel="Choose a shelf…" compact label="Add to shelf" />
            <button
              type="button"
              className="plain small"
              disabled={!placing || locations.some((l) => sameLocation(l, placing))}
              onClick={() => {
                if (placing) void setLocations([...locations, placing])
                setPlacing(null)
              }}
            >
              {locations.length ? 'Add location' : 'Place here'}
            </button>
          </div>
        </section>
      )}

      {!saved && (
        <div className="actionrow quickadd">
          <button type="button" className="btn" onClick={() => void quickAdd('wishlist')}>
            <Icon name="wishlist" size={16} /> Add to wish list
          </button>
          <button type="button" className="plain" onClick={() => void quickAdd('owned')}>
            <Icon name="check" size={16} /> I own this
          </button>
        </div>
      )}

      <form className="bookform detail-form" onSubmit={saveChanges}>
        <div className="signals">
          <div className="segmented big" role="radiogroup" aria-label="Reading">
            {(['unread', 'reading', 'read'] as const).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={readStatus === r} onClick={() => setReadStatus(r)}>
                {READ_LABELS[r]}
              </button>
            ))}
          </div>
          <button type="button" className={favorite ? 'fav on' : 'fav'} aria-pressed={favorite} onClick={() => setFavorite((f) => !f)}>
            <Icon name="heart" size={22} fill={favorite} /> {favorite ? 'A favourite' : 'Mark as favourite'}
          </button>
          {readStatus === 'read' && data.dateRead && <span className="muted small">Finished {String(data.dateRead)}</span>}
        </div>
        <div className="duo">
          <label className="field">
            Collection
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            My rating
            <Stars value={rating} onChange={setRating} />
          </div>
        </div>
        <label className="field">
          Subjects <span className="muted small">Comma-separated — they shape your suggestions.</span>
          <input value={subjects} onChange={(e) => setSubjects(e.target.value)} maxLength={1600} />
        </label>
        <label className="field">
          Notes
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={4000} placeholder="Signed copy, lent to Sam…" />
        </label>
        {saved && status !== 'owned' && locations.length > 0 && (
          <p className="msg">Saving as {STATUS_LABELS[status]} will take this book off its shelf.</p>
        )}
        <div className="actionrow">
          <button className="btn">{saved ? 'Save changes' : 'Add to my books'}</button>
          {saved && (
            <button type="button" className="minor danger" onClick={() => void removeRecord()}>
              <Icon name="trash" size={15} /> Remove from library
            </button>
          )}
        </div>
      </form>

      <div className="split" />
      <h3>Find this book</h3>
      <div className="shops">
        {Object.entries(links).map(([name, url]) => (
          <a key={name} className="plain small" href={url} target="_blank" rel="noopener noreferrer">
            {name} <Icon name="external" size={13} />
          </a>
        ))}
        {typeof data.source === 'string' && /^https:/.test(data.source) && (
          <a className="plain small" href={data.source} target="_blank" rel="noopener noreferrer">
            Publisher page <Icon name="external" size={13} />
          </a>
        )}
      </div>
      <p className="muted small">{data.isbn ? 'Links use this edition’s ISBN.' : 'Links search by title and author.'}</p>
    </div>
  )
}

export function AddBookDialog() {
  const app = useApp()
  return (
    <Dialog open={app.addBookOpen} title="Add a book" onClose={() => app.setAddBookOpen(false)}>
      {app.addBookOpen && (
        <BookForm
          initial={{ status: 'owned' }}
          initialLocation={app.activeShelf}
          submitLabel="Add book"
          onCancel={() => app.setAddBookOpen(false)}
          onSubmit={async ({ book, status, location }) => {
            const data = { ...book, status }
            const result = location ? await app.mutate(() => api.library.place(data, location, { mode: 'copy' })) : await app.mutate(() => api.library.commit([data]))
            if (!result) return
            app.setAddBookOpen(false)
            const undo = 'undo' in result ? result.undo : undefined
            const message =
              'added' in result && result.added ? `Added “${book.title}”${location ? ` to ${displayLocation(location)}` : ''}.` : `“${book.title}” was already in your library — updated it.`
            app.toast(message, undo?.entries.length ? { action: { label: 'Undo', run: () => void app.mutate(() => api.library.undo(undo)) } } : {})
          }}
        />
      )}
    </Dialog>
  )
}
