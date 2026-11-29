/**
 * Batch scanning, designed for a touchscreen at arm's length: a sticky shelf
 * that every scan is filed into, big navigation buttons, no text field that
 * pops up an on-screen keyboard, and a large confirmation for each book.
 */
import { useEffect, useMemo, useState } from 'react'
import { displayIsbn } from '@shared/isbn'
import { displayLocation, locationKey } from '@shared/records'
import { newSectionName, newShelfName, nextSection, nextShelf, previousShelf, sectionNames, shelvesIn, type ShelfStep } from '@shared/shelfNav'
import type { ShelfPoint } from '@shared/types'
import { BookArt } from '../components/BookArt'
import { BookForm } from '../components/BookForm'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { api } from '../lib/api'
import { NEAR_MISS_EVENT } from '../scanner/globalScanner'
import { isFinished, retailMatches, useScanQueue, type ScanItem } from '../scanner/scanQueue'
import { useApp } from '../store'

const BADGES: Record<ScanItem['state'], { label: string; tone: string }> = {
  looking: { label: 'Looking up', tone: 'busy' },
  saved: { label: 'Filed', tone: 'ok' },
  already: { label: 'Already have it', tone: 'dup' },
  conflict: { label: 'Choose', tone: 'warn' },
  'needs-details': { label: 'Needs details', tone: 'warn' },
  offline: { label: 'Waiting', tone: 'warn' },
  retail: { label: 'Retail code', tone: 'warn' },
  error: { label: 'Not saved', tone: 'bad' },
  undone: { label: 'Undone', tone: 'muted' }
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** Count books filed on each shelf during this scanning session. */
function useSessionCounts(items: ScanItem[]): Map<string, number> {
  return useMemo(() => {
    const map = new Map<string, number>()
    for (const i of items) {
      if ((i.state === 'saved' || i.state === 'already') && i.status === 'owned' && i.location) {
        const k = locationKey(i.location)
        map.set(k, (map.get(k) || 0) + 1)
      }
    }
    return map
  }, [items])
}

/* ------------------------------------------------------------- shelf grid */

function ShelfGridDialog({ open, onClose, onPick, sessionCounts }: { open: boolean; onClose(): void; onPick(p: ShelfPoint): void; sessionCounts: Map<string, number> }) {
  const app = useApp()
  const shelfBooks = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of app.books) for (const l of b.locations || []) m.set(locationKey(l), (m.get(locationKey(l)) || 0) + 1)
    return m
  }, [app.books])
  const sections = sectionNames(app.shelves)
  const addShelf = async (section: string) => {
    const point = { section, shelf: newShelfName(section, app.shelves) }
    await app.mutate(() => api.shelves.add(point))
    onPick(point)
  }
  const addSection = async () => {
    const point = { section: newSectionName(app.shelves), shelf: 'Shelf 1' }
    await app.mutate(() => api.shelves.add(point))
    onPick(point)
  }
  return (
    <Dialog open={open} title="Choose a shelf" onClose={onClose} wide>
      <div className="shelfgrid">
        {sections.map((section) => (
          <section key={section}>
            <h3>{section}</h3>
            <div className="tiles">
              {shelvesIn(section, app.shelves).map((shelf) => {
                const k = locationKey({ section, shelf })
                const active = app.activeShelf && locationKey(app.activeShelf) === k
                return (
                  <button key={k} type="button" className={active ? 'tile active' : 'tile'} onClick={() => onPick({ section, shelf })}>
                    <strong>{shelf}</strong>
                    <span>{plural(shelfBooks.get(k) || 0, 'book')}</span>
                    {sessionCounts.get(k) ? <em>+{sessionCounts.get(k)} this session</em> : null}
                  </button>
                )
              })}
              <button type="button" className="tile add" onClick={() => void addShelf(section)}>
                <Icon name="plus" size={22} />
                <strong>New shelf</strong>
                <span>{newShelfName(section, app.shelves)}</span>
              </button>
            </div>
          </section>
        ))}
        <button type="button" className="tile add wide" onClick={() => void addSection()}>
          <Icon name="plus" size={22} />
          <strong>New section</strong>
          <span>{newSectionName(app.shelves)} · Shelf 1</span>
        </button>
      </div>
    </Dialog>
  )
}

/* ------------------------------------------------------------ shelf panel */

function ShelfPanel({ sessionCounts, onChoose, onRename }: { sessionCounts: Map<string, number>; onChoose(): void; onRename(): void }) {
  const app = useApp()
  const [endPrompt, setEndPrompt] = useState<null | 'shelf' | 'section'>(null)
  const point = app.activeShelf
  const wish = app.scanner.defaultStatus === 'wishlist'
  const onShelf = point ? app.books.filter((b) => (b.locations || []).some((l) => locationKey(l) === locationKey(point))).length : 0
  const thisSession = point ? sessionCounts.get(locationKey(point)) || 0 : 0

  const go = (p: ShelfPoint) => {
    setEndPrompt(null)
    app.setActiveShelf(p)
  }
  const step = (s: ShelfStep, kind: 'shelf' | 'section') => {
    if (s.kind === 'shelf') go(s.point)
    else if (s.kind === 'end') setEndPrompt(kind)
  }
  const create = async (p: ShelfPoint) => {
    await app.mutate(() => api.shelves.add(p))
    go(p)
  }
  const createSection = () => create({ section: newSectionName(app.shelves), shelf: 'Shelf 1' })
  const createShelf = () => point && create({ section: point.section, shelf: newShelfName(point.section, app.shelves) })

  if (wish) {
    return (
      <section className="scan-shelf wish">
        <div className="scan-shelf-names">
          <span className="eyebrow">Wish list mode</span>
          <strong className="shelf-big">Scanned books go on your wish list</strong>
          <small>Handy in a bookshop. Switch to “I own these” to file books on shelves.</small>
        </div>
      </section>
    )
  }

  if (!point) {
    return (
      <section className="scan-shelf">
        <div className="scan-shelf-names">
          <span className="eyebrow">No shelf chosen</span>
          <strong className="shelf-big">Pick the shelf you’re about to scan</strong>
          <small>Books scanned without a shelf are still added to your collection.</small>
        </div>
        <div className="scan-nav">
          {app.shelves.length > 0 && (
            <button type="button" className="navtile primary" onClick={() => step(nextShelf(null, app.shelves), 'shelf')}>
              <Icon name="right" size={30} />
              <strong>Start at the first shelf</strong>
              <span>{displayLocation(app.shelves[0])}</span>
            </button>
          )}
          {app.shelves.length === 0 && (
            <button type="button" className="navtile primary" onClick={() => void create({ section: 'Section 1', shelf: 'Shelf 1' })}>
              <Icon name="plus" size={30} />
              <strong>Start scanning</strong>
              <span>Section 1 · Shelf 1 (rename any time)</span>
            </button>
          )}
          <button type="button" className="navtile" onClick={onChoose}>
            <Icon name="shelves" size={28} />
            <strong>Choose shelf</strong>
            <span>{plural(app.shelves.length, 'shelf', 'shelves')}</span>
          </button>
        </div>
      </section>
    )
  }

  const prev = previousShelf(point, app.shelves)
  const next = nextShelf(point, app.shelves)
  const nextSec = nextSection(point, app.shelves)

  return (
    <section className="scan-shelf" aria-label="Shelf being scanned">
      <div className="scan-shelf-names" role="status">
        <span className="eyebrow">Filing every scan into</span>
        <div className="shelf-line">
          <strong className="shelf-big">{point.section}</strong>
          <span className="shelf-sep" aria-hidden="true">
            ❧
          </span>
          <strong className="shelf-big">{point.shelf}</strong>
        </div>
        <div className="shelf-meta">
          <small>
            <b>{thisSession}</b> scanned here this session · {plural(onShelf, 'book')} on this shelf
          </small>
          <button type="button" className="rename-btn" onClick={onRename}>
            <Icon name="edit" size={18} /> Rename shelf
          </button>
        </div>
      </div>
      <div className="scan-nav">
        <button type="button" className="navtile" disabled={prev.kind !== 'shelf'} onClick={() => step(prev, 'shelf')}>
          <Icon name="right" size={28} className="flip" />
          <strong>Previous shelf</strong>
          <span>{prev.kind === 'shelf' ? displayLocation(prev.point) : 'This is the first'}</span>
        </button>
        <button type="button" className="navtile primary" onClick={() => step(next, 'shelf')}>
          <Icon name="right" size={34} />
          <strong>Next shelf</strong>
          <span>{next.kind === 'shelf' ? displayLocation(next.point) : 'Last shelf — choose what’s next'}</span>
        </button>
        <button type="button" className="navtile" onClick={() => step(nextSec, 'section')}>
          <Icon name="right" size={28} />
          <strong>Next section</strong>
          <span>{nextSec.kind === 'shelf' ? displayLocation(nextSec.point) : 'Last section'}</span>
        </button>
        <button type="button" className="navtile" onClick={() => void createSection()}>
          <Icon name="plus" size={28} />
          <strong>New section</strong>
          <span>{newSectionName(app.shelves)} · Shelf 1</span>
        </button>
        <button type="button" className="navtile" onClick={() => void createShelf()}>
          <Icon name="plus" size={28} />
          <strong>New shelf</strong>
          <span>
            {point.section} · {newShelfName(point.section, app.shelves)}
          </span>
        </button>
        <button type="button" className="navtile" onClick={onChoose}>
          <Icon name="shelves" size={28} />
          <strong>Choose shelf</strong>
          <span>Tap to pick any shelf</span>
        </button>
      </div>
      {endPrompt && (
        <div className="end-prompt" role="alert">
          <strong>{endPrompt === 'shelf' ? `That was the last shelf in your bookcase order.` : 'That was the last section.'}</strong>
          <div className="actionrow">
            {endPrompt === 'shelf' && (
              <button type="button" className="btn big" onClick={() => void createShelf()}>
                Add {newShelfName(point.section, app.shelves)} to {point.section}
              </button>
            )}
            <button type="button" className="btn big" onClick={() => void createSection()}>
              Start {newSectionName(app.shelves)}
            </button>
            <button type="button" className="plain big" onClick={() => go(app.shelves[0])}>
              Back to the first shelf
            </button>
            <button type="button" className="plain big" onClick={() => setEndPrompt(null)}>
              Stay here
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/* ----------------------------------------------------- scanner help */

/** Suggest testing the scanner on first use, or when a scan seems not to have come through. */
function ScannerHelp() {
  const app = useApp()
  const [nearMiss, setNearMiss] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    const on = () => setNearMiss(true)
    window.addEventListener(NEAR_MISS_EVENT, on)
    return () => window.removeEventListener(NEAR_MISS_EVENT, on)
  }, [])
  if (dismissed && !nearMiss) return null
  if (app.scanner.scannerTested && !nearMiss) return null
  return (
    <section className={nearMiss ? 'scanner-help warn' : 'scanner-help'} role="status">
      <Icon name={nearMiss ? 'alert' : 'scan'} size={30} />
      <div>
        <strong>{nearMiss ? 'Was that a scan that didn’t come through?' : 'New scanner? Test it once before you start.'}</strong>
        <span>
          {nearMiss
            ? 'Bookroom saw something that looked like a scan but wasn’t quite fast enough. A one-scan calibration fixes this.'
            : 'Scan any book into the test box in Settings. Bookroom checks the scanner and tunes itself to it.'}
        </span>
      </div>
      <button type="button" className="btn touch" onClick={() => app.navigate('settings')}>
        Test &amp; calibrate scanner
      </button>
      <button
        type="button"
        className="plain touch"
        onClick={() => {
          setNearMiss(false)
          setDismissed(true)
        }}
      >
        Not now
      </button>
    </section>
  )
}

/* ------------------------------------------------------------ last scan */

function LastScan() {
  const app = useApp()
  const q = useScanQueue()
  const last = q.items.find((i) => i.id === q.lastItemId)
  const rejected = q.rejection && (!last || q.rejection.at >= last.created) ? q.rejection : null
  const pairing = q.pairId !== null ? q.items.find((i) => i.id === q.pairId) : undefined
  const pulseKey = rejected ? `r${rejected.at}` : last ? `${last.id}-${last.state}-${last.flash ?? 0}` : 'idle'
  const tone = rejected ? 'bad' : !last ? 'idle' : last.state === 'saved' ? 'ok' : last.state === 'already' ? 'dup' : last.state === 'looking' ? 'busy' : 'warn'
  const saved = last?.savedId ? app.books.find((b) => b.id === last.savedId) : undefined

  return (
    <section key={pulseKey} className={`scan-hero tone-${tone}`} aria-live="polite">
      {pairing ? (
        <div className="hero-text">
          <strong>Now scan the ISBN inside the book</strong>
          <span>Pairing with retail code {pairing.upc} — usually on the copyright page.</span>
        </div>
      ) : rejected ? (
        <>
          <div className="hero-mark bad" aria-hidden="true">
            <Icon name="alert" size={44} />
          </div>
          <div className="hero-text">
            <strong>{rejected.message}</strong>
            <span>Scanned: {rejected.code}</span>
          </div>
        </>
      ) : last ? (
        <>
          <BookArt book={saved ?? last.book ?? { title: '', author: '' }} size="lg" />
          <div className="hero-text">
            <span className={`badge ${BADGES[last.state].tone}`}>
              {last.state === 'looking' && <span className="spinner" aria-hidden="true" />}
              {BADGES[last.state].label}
            </span>
            <strong>{last.book?.title || (last.isbn ? `ISBN ${displayIsbn(last.isbn)}` : `UPC ${last.upc}`)}</strong>
            {last.book?.author && <em>{last.book.author}</em>}
            <span>{last.message}</span>
          </div>
          {last.undo && (
            <button type="button" className="plain big hero-undo" onClick={() => void q.undo(last.id)}>
              <Icon name="undo" size={24} /> Undo
            </button>
          )}
        </>
      ) : (
        <>
          <div className="hero-mark" aria-hidden="true">
            <span className="barcode-icon" />
          </div>
          <div className="hero-text">
            <strong>{app.scanner.enabled ? 'Ready — scan a book' : 'Scanner listening is off'}</strong>
            <span>{app.scanner.enabled ? 'Point the scanner at the barcode on the back cover. No need to tap anything first.' : 'Turn it on in Settings, or type an ISBN below.'}</span>
          </div>
        </>
      )}
    </section>
  )
}

/* ------------------------------------------------------------ queue rows */

function ScanRow({ item, onDetails }: { item: ScanItem; onDetails(item: ScanItem): void }) {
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
  const saved = item.savedId ? app.books.find((b) => b.id === item.savedId) : undefined
  const title = item.book?.title || (item.isbn ? `ISBN ${displayIsbn(item.isbn)}` : `UPC ${item.upc}`)
  const matches = item.state === 'retail' ? retailMatches(app.books, item.upc) : []

  return (
    <li className={`scanitem state-${item.state}${flashing ? ' flash' : ''}`}>
      <BookArt book={saved ?? item.book ?? { title: '', author: '' }} size="sm" />
      <div className="scanitem-body">
        <div className="scanitem-top">
          <button type="button" className="scanitem-title" disabled={!saved} onClick={() => saved && app.openBook(saved)}>
            {title}
          </button>
          <span className={`badge ${badge.tone}`}>
            {item.state === 'looking' && <span className="spinner" aria-hidden="true" />}
            {badge.label}
          </span>
        </div>
        <div className="scanitem-msg">
          {item.message}
          {item.price && <span className="muted"> Cover price {item.price}.</span>}
        </div>
        <div className="scanitem-actions">
          {item.state === 'conflict' &&
            (item.conflicts || []).map((p) => (
              <button key={displayLocation(p)} type="button" className="plain touch" onClick={() => void q.resolveConflict(item.id, { mode: 'move', from: p })}>
                I moved it from {displayLocation(p)}
              </button>
            ))}
          {item.state === 'conflict' && (
            <button type="button" className="plain touch" onClick={() => void q.resolveConflict(item.id, { mode: 'copy' })}>
              It’s another copy
            </button>
          )}
          {item.state === 'retail' &&
            matches.map((b) => (
              <button key={b.id} type="button" className="plain touch" onClick={() => void q.matchExisting(item.id, b)}>
                It’s “{b.title}”
              </button>
            ))}
          {item.state === 'retail' && (
            <button type="button" className={q.pairId === item.id ? 'btn touch' : 'plain touch'} onClick={() => q.setPairId(q.pairId === item.id ? null : item.id)}>
              {q.pairId === item.id ? 'Waiting for inside ISBN… (cancel)' : 'Scan the inside ISBN'}
            </button>
          )}
          {['needs-details', 'offline', 'retail', 'looking'].includes(item.state) && (
            <button type="button" className="plain touch" onClick={() => onDetails(item)}>
              Type the details
            </button>
          )}
          {['needs-details', 'offline', 'error'].includes(item.state) && item.isbn && (
            <button type="button" className="plain touch" onClick={() => q.retry(item.id)}>
              Try again
            </button>
          )}
          {(item.state === 'saved' || item.state === 'already') && (
            <button type="button" className="plain touch" onClick={() => void q.changeStatus(item.id, item.status === 'owned' ? 'wishlist' : 'owned')}>
              {item.status === 'owned' ? 'Move to wish list' : 'I own this'}
            </button>
          )}
          <span className="spacer" />
          {item.undo && (
            <button type="button" className="plain touch" onClick={() => void q.undo(item.id)}>
              <Icon name="undo" size={20} /> Undo
            </button>
          )}
          {(!isFinished(item) || item.state === 'undone') && (
            <button type="button" className="plain touch subtle" onClick={() => q.remove(item.id)}>
              <Icon name="close" size={20} /> Remove
            </button>
          )}
        </div>
      </div>
    </li>
  )
}

/* ------------------------------------------------------------ page */

export function ScanPage() {
  const app = useApp()
  const q = useScanQueue()
  const [details, setDetails] = useState<ScanItem | null>(null)
  const [typing, setTyping] = useState(false)
  const [manual, setManual] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameSection, setRenameSection] = useState('')
  const [renameShelf, setRenameShelf] = useState('')
  const [fullScreen, setFullScreen] = useState(false)
  const sessionCounts = useSessionCounts(q.items)

  const counts = useMemo(() => {
    const c = { working: 0, review: 0, done: 0 }
    for (const i of q.items) {
      if (i.state === 'looking') c.working++
      else if (isFinished(i)) c.done++
      else c.review++
    }
    return c
  }, [q.items])
  // Items that need a decision float to the top.
  const ordered = useMemo(() => [...q.items].sort((a, b) => Number(isFinished(a) || a.state === 'looking') - Number(isFinished(b) || b.state === 'looking')), [q.items])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typingInField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typingInField) {
        e.preventDefault()
        void q.undoLast()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [q])

  const finish = () => {
    const filed = q.items.filter((i) => i.state === 'saved').length
    window.dispatchEvent(new CustomEvent('bookroom:scan-session-finished'))
    if (app.activeShelf) app.showShelf(app.activeShelf)
    else app.navigate('owned')
    app.toast(filed ? `Nice work — ${plural(filed, 'book')} filed. Suggestions are being refreshed from your library.` : 'Scanning finished.')
  }

  const openRename = () => {
    if (!app.activeShelf) return
    setRenameSection(app.activeShelf.section)
    setRenameShelf(app.activeShelf.shelf)
    setRenaming(true)
  }

  const saveRename = async (e: React.FormEvent) => {
    e.preventDefault()
    const point = app.activeShelf
    if (!point) return
    const section = renameSection.trim()
    const shelf = renameShelf.trim()
    if (shelf && shelf !== point.shelf) await app.mutate(() => api.shelves.renameShelf(point, shelf))
    const afterShelf = { section: point.section, shelf: shelf || point.shelf }
    if (section && section !== point.section) await app.mutate(() => api.shelves.renameSection(point.section, section))
    app.setActiveShelf({ section: section || point.section, shelf: afterShelf.shelf })
    setRenaming(false)
  }

  return (
    <div className="scanmode">
      <div className="scan-top">
        <h1>Scan books</h1>
        <div className="segmented huge" role="radiogroup" aria-label="Scanned books are">
          {(['owned', 'wishlist'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={app.scanner.defaultStatus === s} onClick={() => app.updateScanner({ defaultStatus: s })}>
              <Icon name={s === 'owned' ? 'owned' : 'wishlist'} size={22} /> {s === 'owned' ? 'I own these' : 'Wish list'}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button type="button" className="plain touch" aria-pressed={app.scanner.sound} onClick={() => app.updateScanner({ sound: !app.scanner.sound })}>
          <Icon name={app.scanner.sound ? 'sound' : 'mute'} size={22} /> {app.scanner.sound ? 'Sound on' : 'Sound off'}
        </button>
        <button
          type="button"
          className="plain touch"
          aria-pressed={fullScreen}
          onClick={() => void api.app.toggleFullScreen().then(setFullScreen)}
        >
          <Icon name="grid" size={22} /> {fullScreen ? 'Exit full screen' : 'Full screen'}
        </button>
        <button type="button" className="btn touch" onClick={finish}>
          <Icon name="check" size={22} /> Done scanning
        </button>
      </div>

      <ScannerHelp />
      <ShelfPanel sessionCounts={sessionCounts} onChoose={() => setChoosing(true)} onRename={openRename} />
      <LastScan />

      <div className="queue-head">
        <h2>This session</h2>
        <span className="muted">
          {q.items.length ? `${counts.done} filed · ${counts.review} need a look · ${counts.working} looking up` : 'Each book you scan appears here.'}
        </span>
        <span className="spacer" />
        {q.items.some((i) => i.undo) && (
          <button type="button" className="plain touch" onClick={() => void q.undoLast()}>
            <Icon name="undo" size={20} /> Undo last
          </button>
        )}
        {counts.done > 0 && (
          <button type="button" className="plain touch" onClick={q.clearFinished}>
            Clear finished
          </button>
        )}
        <button type="button" className="plain touch" onClick={() => setTyping((t) => !t)} aria-expanded={typing}>
          {typing ? 'Hide typing' : 'Type an ISBN instead'}
        </button>
      </div>

      {typing && (
        <form
          className="manual-entry"
          onSubmit={(e) => {
            e.preventDefault()
            if (!manual.trim()) return
            q.enqueue(manual)
            setManual('')
          }}
        >
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Type the ISBN, then press Add" aria-label="ISBN" autoComplete="off" spellCheck={false} inputMode="numeric" />
          <button className="btn big" disabled={!manual.trim()}>
            Add
          </button>
        </form>
      )}

      {ordered.length > 0 && (
        <ul className="scanqueue">
          {ordered.map((item) => (
            <ScanRow key={item.id} item={item} onDetails={setDetails} />
          ))}
        </ul>
      )}

      <ShelfGridDialog
        open={choosing}
        onClose={() => setChoosing(false)}
        sessionCounts={sessionCounts}
        onPick={(p) => {
          app.setActiveShelf(p)
          setChoosing(false)
        }}
      />

      <Dialog open={renaming} title="Rename this shelf" onClose={() => setRenaming(false)}>
        <form className="bookform" onSubmit={saveRename}>
          <label className="field">
            Section name
            <input value={renameSection} onChange={(e) => setRenameSection(e.target.value)} maxLength={100} />
          </label>
          <label className="field">
            Shelf name
            <input value={renameShelf} onChange={(e) => setRenameShelf(e.target.value)} maxLength={100} />
          </label>
          <div className="actionrow">
            <button className="btn big">Save names</button>
            <button type="button" className="plain big" onClick={() => setRenaming(false)}>
              Cancel
            </button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(details)} title="Type the book’s details" onClose={() => setDetails(null)}>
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
    </div>
  )
}
