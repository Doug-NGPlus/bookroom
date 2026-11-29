import { useEffect, useMemo, useRef, useState } from 'react'
import { displayIsbn } from '@shared/isbn'
import { displayLocation, incrementName, locationKey, nextName } from '@shared/records'
import type { ShelfPoint } from '@shared/types'
import { BookArt } from '../components/BookArt'
import { BookForm } from '../components/BookForm'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { ShelfPicker } from '../components/ShelfPicker'
import { isFinished, retailMatches, useScanQueue, type ScanItem } from '../scanner/scanQueue'
import { useApp } from '../store'

const BADGES: Record<ScanItem['state'], { label: string; tone: string }> = {
  looking: { label: 'Looking up', tone: 'busy' },
  saved: { label: 'Saved', tone: 'ok' },
  already: { label: 'Already have it', tone: 'dup' },
  conflict: { label: 'Choose', tone: 'warn' },
  'needs-details': { label: 'Needs details', tone: 'warn' },
  offline: { label: 'Offline', tone: 'warn' },
  retail: { label: 'Retail code', tone: 'warn' },
  error: { label: 'Not saved', tone: 'bad' },
  undone: { label: 'Undone', tone: 'muted' }
}

function ShelfBar() {
  const app = useApp()
  const point = app.activeShelf
  const wish = app.scanner.defaultStatus === 'wishlist'
  const shelvesIn = (section: string) => app.shelves.filter((s) => s.section.toLowerCase() === section.toLowerCase()).map((s) => s.shelf)
  const sections = [...new Set(app.shelves.map((s) => s.section))]
  const count = point ? app.books.filter((b) => (b.locations || []).some((l) => locationKey(l) === locationKey(point))).length : 0

  const go = (next: ShelfPoint) => app.setActiveShelf(next)
  const nextShelf = point ? nextName(point.shelf, shelvesIn(point.section), 'Shelf') : ''
  const nextSection = point ? incrementName(point.section) || nextName(point.section, sections, 'Section') : ''

  return (
    <section className={wish ? 'shelfbar wish' : 'shelfbar'} aria-label="Where scanned books go">
      <div className="mode">
        <span className="eyebrow">Adding scans as</span>
        <div className="segmented big" role="radiogroup" aria-label="Add scanned books as">
          {(['owned', 'wishlist'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={app.scanner.defaultStatus === s} onClick={() => app.updateScanner({ defaultStatus: s })}>
              <Icon name={s === 'owned' ? 'owned' : 'wishlist'} size={16} /> {s === 'owned' ? 'Owned' : 'Wish list'}
            </button>
          ))}
        </div>
      </div>
      {wish ? (
        <div className="place muted-place">
          <span className="eyebrow">Wish list</span>
          <strong>Scanned books go on your wish list</strong>
          <small>Handy in a bookshop. Switch to Owned to shelve books.</small>
        </div>
      ) : point ? (
        <>
          <div className="place">
            <span className="eyebrow">Section</span>
            <strong>{point.section}</strong>
          </div>
          <div className="place">
            <span className="eyebrow">Shelf</span>
            <strong>{point.shelf}</strong>
            <small>{count === 1 ? '1 book on this shelf' : `${count} books on this shelf`}</small>
          </div>
          <div className="shelf-steps">
            <button type="button" onClick={() => go({ section: point.section, shelf: nextShelf })}>
              <span>
                <strong>Next shelf</strong>
                <small>{nextShelf}</small>
              </span>
              <Icon name="right" size={18} />
            </button>
            <button type="button" onClick={() => go({ section: nextSection, shelf: shelvesIn(nextSection)[0] || 'Shelf 1' })}>
              <span>
                <strong>Next section</strong>
                <small>{nextSection}</small>
              </span>
              <Icon name="right" size={18} />
            </button>
          </div>
          <div className="shelf-choose">
            <ShelfPicker value={point} onChange={(p) => app.setActiveShelf(p)} compact label="Scanning into" noneLabel="No shelf — just add books" />
          </div>
        </>
      ) : (
        <div className="place muted-place">
          <span className="eyebrow">No shelf chosen</span>
          <strong>Books are added without a location</strong>
          <div className="shelf-choose">
            <ShelfPicker value={null} onChange={(p) => app.setActiveShelf(p)} compact label="Scan into a shelf" noneLabel="Choose a shelf to scan…" />
          </div>
        </div>
      )}
    </section>
  )
}

function ScanItemRow({ item, onDetails }: { item: ScanItem; onDetails(item: ScanItem): void }) {
  const app = useApp()
  const q = useScanQueue()
  const [flashing, setFlashing] = useState(false)
  useEffect(() => {
    if (!item.flash) return
    setFlashing(true)
    const t = setTimeout(() => setFlashing(false), 1300)
    return () => clearTimeout(t)
  }, [item.flash])
  const badge = BADGES[item.state]
  const title = item.book?.title || (item.isbn ? `ISBN ${displayIsbn(item.isbn)}` : `UPC ${item.upc}`)
  const saved = item.savedId ? app.books.find((b) => b.id === item.savedId) : undefined
  const canEdit = ['saved', 'already'].includes(item.state)
  const matches = item.state === 'retail' ? retailMatches(app.books, item.upc) : []

  return (
    <li className={`scanitem state-${item.state}${flashing ? ' flash' : ''}`}>
      <BookArt book={saved ?? item.book ?? { title: '', author: '' }} size="sm" />
      <div className="scanitem-body">
        <div className="scanitem-top">
          <button type="button" className="scanitem-title" disabled={!saved} onClick={() => saved && app.openBook(saved)}>
            {title}
          </button>
          <span className={`badge ${badge.tone}`}>{item.state === 'looking' && <span className="spinner" aria-hidden="true" />}{badge.label}</span>
        </div>
        {item.book?.author && <div className="by">{item.book.author}</div>}
        <div className="scanitem-msg">
          {item.message}
          {item.price && <span className="muted"> · cover price {item.price}</span>}
        </div>
        <div className="scanitem-actions">
          {canEdit && (
            <>
              <div className="segmented small" role="radiogroup" aria-label="Collection">
                {(['owned', 'wishlist'] as const).map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={item.status === s} onClick={() => item.status !== s && void q.changeStatus(item.id, s)}>
                    {s === 'owned' ? 'Owned' : 'Wish list'}
                  </button>
                ))}
              </div>
              {item.status === 'owned' && (
                <ShelfPicker value={item.location} onChange={(p) => void q.changeLocation(item.id, p)} compact label="Shelf" noneLabel="No shelf" />
              )}
              {item.undo && (
                <button type="button" className="minor" onClick={() => void q.undo(item.id)}>
                  <Icon name="undo" size={15} /> Undo
                </button>
              )}
            </>
          )}
          {item.state === 'conflict' && (
            <>
              {(item.conflicts || []).map((p) => (
                <button key={displayLocation(p)} type="button" className="plain small" onClick={() => void q.resolveConflict(item.id, { mode: 'move', from: p })}>
                  Moved it from {displayLocation(p)}
                </button>
              ))}
              <button type="button" className="plain small" onClick={() => void q.resolveConflict(item.id, { mode: 'copy' })}>
                It’s another copy
              </button>
            </>
          )}
          {(item.state === 'needs-details' || item.state === 'offline' || item.state === 'looking') && (
            <button type="button" className="plain small" onClick={() => onDetails(item)}>
              Enter details
            </button>
          )}
          {(item.state === 'needs-details' || item.state === 'offline' || item.state === 'error') && item.isbn && (
            <button type="button" className="minor" onClick={() => q.retry(item.id)}>
              Try again
            </button>
          )}
          {item.state === 'retail' && (
            <>
              {matches.map((b) => (
                <button key={b.id} type="button" className="plain small" onClick={() => void q.matchExisting(item.id, b)}>
                  It’s “{b.title}”
                </button>
              ))}
              <button type="button" className={q.pairId === item.id ? 'btn small' : 'plain small'} onClick={() => q.setPairId(q.pairId === item.id ? null : item.id)}>
                {q.pairId === item.id ? 'Waiting for inside ISBN… (cancel)' : 'Scan the inside ISBN'}
              </button>
              <button type="button" className="plain small" onClick={() => onDetails(item)}>
                Enter details
              </button>
            </>
          )}
          {!isFinished(item) || item.state === 'undone' ? (
            <button type="button" className="minor subtle" onClick={() => q.remove(item.id)}>
              Remove
            </button>
          ) : null}
        </div>
      </div>
    </li>
  )
}

export function ScanPage() {
  const app = useApp()
  const q = useScanQueue()
  const [manual, setManual] = useState('')
  const [details, setDetails] = useState<ScanItem | null>(null)
  const [focused, setFocused] = useState(true)
  const input = useRef<HTMLInputElement>(null)

  const counts = useMemo(() => {
    const c = { working: 0, review: 0, done: 0 }
    for (const i of q.items) {
      if (i.state === 'looking') c.working++
      else if (isFinished(i)) c.done++
      else c.review++
    }
    return c
  }, [q.items])

  useEffect(() => {
    input.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault()
        void q.undoLast()
      }
    }
    const onFocus = () => setFocused(document.hasFocus())
    window.addEventListener('keydown', onKey)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onFocus)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onFocus)
    }
  }, [q])

  const last = q.items.find((i) => i.id === q.lastItemId)
  const recentReject = q.rejection && (!last || q.rejection.at >= last.created)
  const pairing = q.pairId !== null ? q.items.find((i) => i.id === q.pairId) : undefined

  return (
    <>
      <div className="section-title">
        <h1>Scan books</h1>
        <div className="title-actions">
          <button type="button" className="plain small" aria-pressed={app.scanner.sound} onClick={() => app.updateScanner({ sound: !app.scanner.sound })}>
            <Icon name={app.scanner.sound ? 'sound' : 'mute'} size={16} /> {app.scanner.sound ? 'Sound on' : 'Sound off'}
          </button>
          <button type="button" className="minor" onClick={() => app.navigate('settings')}>
            Scanner settings
          </button>
        </div>
      </div>

      <ShelfBar />

      <section className={`scan-target${recentReject ? ' rejected' : last && last.state === 'saved' ? ' success' : ''}`} aria-live="polite">
        <div className="scan-pulse" aria-hidden="true">
          <span className="barcode-icon" />
        </div>
        <div className="scan-status">
          {!app.scanner.enabled ? (
            <>
              <strong>Scanner listening is off</strong>
              <span>Turn it on in Scanner settings, or type ISBNs below.</span>
            </>
          ) : pairing ? (
            <>
              <strong>Scan the ISBN inside the book</strong>
              <span>Pairing with retail code {pairing.upc}. Usually on the copyright page or inside the front cover.</span>
            </>
          ) : recentReject ? (
            <>
              <strong className="bad">{q.rejection!.message}</strong>
              <span>Scanned: {q.rejection!.code}</span>
            </>
          ) : (
            <>
              <strong>{focused ? 'Ready — scan a barcode' : 'Click here so Bookroom can hear your scanner'}</strong>
              <span>Scans work from any screen. Point at the barcode on the back cover (978… or 979…).</span>
            </>
          )}
        </div>
        <form
          className="manual-entry"
          onSubmit={(e) => {
            e.preventDefault()
            if (!manual.trim()) return
            q.enqueue(manual)
            setManual('')
          }}
        >
          <input
            ref={input}
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Or type an ISBN and press Enter"
            aria-label="ISBN"
            autoComplete="off"
            spellCheck={false}
            inputMode="numeric"
          />
          <button className="btn" disabled={!manual.trim()}>
            Add
          </button>
        </form>
      </section>

      <div className="queue-head">
        <h2>This session</h2>
        <span className="muted small">
          {q.items.length ? `${counts.working} looking up · ${counts.review} to review · ${counts.done} finished` : 'Scanned books appear here.'}
        </span>
        <span className="spacer" />
        {q.items.some((i) => i.undo) && (
          <button type="button" className="minor" onClick={() => void q.undoLast()} title="Ctrl+Z">
            <Icon name="undo" size={15} /> Undo last
          </button>
        )}
        {counts.done > 0 && (
          <button type="button" className="minor" onClick={q.clearFinished}>
            Clear finished
          </button>
        )}
      </div>
      {q.items.length ? (
        <ul className="scanqueue">
          {q.items.map((item) => (
            <ScanItemRow key={item.id} item={item} onDetails={setDetails} />
          ))}
        </ul>
      ) : (
        <div className="queue-empty">
          <p>
            <strong>Tip:</strong> choose a shelf above, then scan every book on it. Press <em>Next shelf</em> when you move down a shelf — each book remembers exactly where it lives.
          </p>
        </div>
      )}

      <Dialog open={Boolean(details)} title="Add book details" onClose={() => setDetails(null)}>
        {details && (
          <BookForm
            initial={{ ...details.book, isbn: details.isbn ?? details.book?.isbn, upc: details.upc }}
            submitLabel="Save book"
            showStatus={false}
            showShelf={false}
            cancelLabel="Back to scanning"
            onCancel={() => setDetails(null)}
            onSubmit={async ({ book }) => {
              const id = details.id
              setDetails(null)
              await q.saveDetails(id, book)
            }}
          />
        )}
      </Dialog>
    </>
  )
}
