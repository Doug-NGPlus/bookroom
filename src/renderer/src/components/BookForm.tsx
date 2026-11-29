import { useState } from 'react'
import { parseBarcode } from '@shared/isbn'
import { STATUS_LABELS, STATUSES, type Book, type ShelfPoint, type Status } from '@shared/types'
import { api, errorMessage } from '../lib/api'
import { ShelfPicker } from './ShelfPicker'

export interface BookFormResult {
  book: Partial<Book>
  status: Status
  location: ShelfPoint | null
}

/** Title/author/ISBN form shared by Add a book, Edit details and scan fallback. */
export function BookForm({
  initial,
  submitLabel,
  showStatus = true,
  showShelf = true,
  initialLocation = null,
  onSubmit,
  onCancel,
  cancelLabel = 'Cancel'
}: {
  initial: Partial<Book>
  submitLabel: string
  showStatus?: boolean
  showShelf?: boolean
  initialLocation?: ShelfPoint | null
  onSubmit(result: BookFormResult): Promise<void> | void
  onCancel(): void
  cancelLabel?: string
}) {
  const [title, setTitle] = useState(initial.title ?? '')
  const [author, setAuthor] = useState(initial.author ?? '')
  const [isbn, setIsbn] = useState(initial.isbn ?? '')
  const [year, setYear] = useState(String(initial.year ?? ''))
  const [publisher, setPublisher] = useState((initial.publisher as string) ?? '')
  const [format, setFormat] = useState((initial.format as string) ?? '')
  const [status, setStatus] = useState<Status>(initial.status ?? 'owned')
  const [location, setLocation] = useState<ShelfPoint | null>(initialLocation)
  const [extra, setExtra] = useState<Partial<Book>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState<'' | 'lookup' | 'save'>('')

  const lookup = async () => {
    const parsed = parseBarcode(isbn)
    if (parsed.kind !== 'isbn') {
      setMessage(parsed.kind === 'invalid' || parsed.kind === 'not-book' || parsed.kind === 'retail' ? parsed.message : '')
      return
    }
    setBusy('lookup')
    setMessage('Looking up this ISBN…')
    try {
      const result = await api.lookup.isbn(parsed.isbn13)
      if (result.status === 'found') {
        const b = result.book
        setIsbn(parsed.isbn13)
        if (b.title) setTitle(b.title)
        if (b.author) setAuthor(b.author)
        if (b.year) setYear(String(b.year))
        if (b.publisher) setPublisher(b.publisher)
        setExtra({ coverId: b.coverId, coverUrl: b.coverUrl, subjects: b.subjects, workKey: b.workKey, pages: b.pages })
        setMessage(`Filled in from ${result.source === 'google' ? 'Google Books' : result.source === 'cache' ? 'your saved lookups' : 'Open Library'}.`)
      } else if (result.status === 'not-found') {
        setMessage('No online record for this ISBN. Type the title and author below.')
      } else setMessage(result.message)
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!title.trim()) {
      setMessage('Enter the title printed on the book.')
      return
    }
    let isbn13 = ''
    if (isbn.trim()) {
      const parsed = parseBarcode(isbn)
      if (parsed.kind !== 'isbn') {
        setMessage(parsed.kind === 'retail' ? 'That’s a retail (UPC) code, not an ISBN.' : parsed.message)
        return
      }
      isbn13 = parsed.isbn13
    }
    setBusy('save')
    try {
      await onSubmit({
        book: {
          ...extra,
          title: title.trim(),
          author: author.trim(),
          isbn: isbn13 || undefined,
          year: year.trim() || undefined,
          publisher: publisher.trim() || undefined,
          format: format.trim() || undefined
        },
        status,
        location: status === 'owned' ? location : null
      })
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy('')
    }
  }

  return (
    <form className="bookform" onSubmit={submit}>
      <div className="isbnrow">
        <label className="field">
          ISBN <small>(optional)</small>
          <input
            value={isbn}
            onChange={(e) => setIsbn(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isbn.trim() && !title.trim()) {
                e.preventDefault()
                void lookup()
              }
            }}
            inputMode="text"
            maxLength={40}
            placeholder="978…"
            autoFocus={!initial.isbn}
          />
        </label>
        <button type="button" className="plain" onClick={() => void lookup()} disabled={!isbn.trim() || busy !== ''}>
          {busy === 'lookup' ? 'Looking up…' : 'Look up'}
        </button>
      </div>
      <label className="field">
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={600} autoFocus={Boolean(initial.isbn)} />
      </label>
      <label className="field">
        Author
        <input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={400} placeholder="First Last; separate co-authors with ;" />
      </label>
      <div className="trio">
        <label className="field">
          Year
          <input value={year} onChange={(e) => setYear(e.target.value)} maxLength={12} />
        </label>
        <label className="field">
          Publisher
          <input value={publisher} onChange={(e) => setPublisher(e.target.value)} maxLength={200} />
        </label>
        <label className="field">
          Format
          <input value={format} onChange={(e) => setFormat(e.target.value)} maxLength={80} placeholder="Paperback" />
        </label>
      </div>
      {(showStatus || showShelf) && (
        <div className="duo">
          {showStatus && (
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
          )}
          {showShelf && status === 'owned' && <ShelfPicker value={location} onChange={setLocation} noneLabel="No shelf yet" />}
        </div>
      )}
      <p className="notice" role="status">
        {message}
      </p>
      <div className="actionrow">
        <button className="btn" disabled={busy !== ''}>
          {busy === 'save' ? 'Saving…' : submitLabel}
        </button>
        <button type="button" className="plain" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </form>
  )
}
