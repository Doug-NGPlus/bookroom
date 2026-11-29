import { useMemo, useState } from 'react'
import { merge, parseBookroomFile, stripBom, parseGoodreadsCsv, sameLocation, type ParsedImport } from '@shared/records'
import { STARTER_CHECKED, STARTER_WANTED } from '@shared/starter'
import { STATUS_LABELS, STATUSES, type Book } from '@shared/types'
import { Confirm } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../store'
import { TitleFlourish, VictorianCorners } from '../decor'

/** Paste into the old Bookroom.html's DevTools console to copy its saved data. */
export const LEGACY_SNIPPET =
  "copy(JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('bookroom.')).map(k=>[k,localStorage.getItem(k)]))))"

const KIND_LABEL: Record<ParsedImport['kind'], string> = {
  goodreads: 'Goodreads export',
  backup: 'Bookroom backup',
  'legacy-storage': 'Saved data from the old Bookroom',
  'legacy-array': 'Book list from the old Bookroom'
}

interface Preview {
  parsed: ParsedImport
  name: string
}

function parseAny(name: string, text: string): ParsedImport {
  const looksJson = /^\s*[[{]/.test(stripBom(text))
  if (/\.csv$/i.test(name) || !looksJson) return parseGoodreadsCsv(text)
  return parseBookroomFile(text)
}

export function TransferPage() {
  const app = useApp()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [paste, setPaste] = useState('')
  const [dragging, setDragging] = useState(false)
  const [confirm, setConfirm] = useState<'wanted' | 'checked' | null>(null)
  const [busy, setBusy] = useState(false)

  const projected = useMemo(() => {
    if (!preview) return null
    const result = merge(app.books, preview.parsed.books)
    const newShelves = preview.parsed.locations.filter((p) => !app.shelves.some((s) => sameLocation(s, p))).length
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<string, number>
    for (const b of preview.parsed.books) counts[b.status]++
    return { ...result, newShelves, counts, unchanged: preview.parsed.books.length - result.added - result.updated }
  }, [preview, app.books, app.shelves])

  const load = (name: string, text: string) => {
    setError('')
    try {
      const parsed = parseAny(name, text)
      if (!parsed.books.length && !parsed.locations.length) throw new Error('This file has no books in it.')
      setPreview({ parsed, name })
    } catch (e) {
      setPreview(null)
      setError(errorMessage(e, 'This file could not be read.'))
    }
  }

  const choose = async (kind: 'goodreads' | 'backup') => {
    try {
      const file = await api.files.open(kind)
      if (file) load(file.name, file.text)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const commit = async (books: Book[], locations = preview?.parsed.locations ?? []) => {
    setBusy(true)
    const result = await app.mutate(() => api.library.commit(books, locations))
    setBusy(false)
    if (!result) return
    setPreview(null)
    setPaste('')
    const shelves = result.newShelves ? ` · ${result.newShelves} ${result.newShelves === 1 ? 'shelf' : 'shelves'}` : ''
    app.toast(`${result.added} added · ${result.updated} updated · ${result.unchanged} unchanged${shelves}.`, {
      action: result.undo.entries.length ? { label: 'Undo', run: () => void app.mutate(() => api.library.undo(result.undo)) } : undefined
    })
  }

  const backup = async () => {
    try {
      const result = await api.files.exportBackup()
      if (result.saved) app.toast(`Backup saved · ${result.count} books · ${result.path}`)
    } catch (e) {
      app.toast(errorMessage(e), { tone: 'error' })
    }
  }

  return (
    <div
      className={dragging ? 'transfer dragging' : 'transfer'}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files[0]
        if (file) void file.text().then((text) => load(file.name, text))
      }}
    >
      <div className="section-title">
        <h1>Import &amp; backup</h1>
        <TitleFlourish />
      </div>
      <p className="muted">Drop a Goodreads CSV or Bookroom backup anywhere on this page, or choose one below. You’ll see a preview before anything changes.</p>

      {error && (
        <p className="msg error" role="alert">
          {error}
        </p>
      )}
      {preview && projected && (
        <section className="sheet preview" aria-live="polite">
          <VictorianCorners />
          <h2>{KIND_LABEL[preview.parsed.kind]} preview</h2>
          <p>
            {preview.name} · {preview.parsed.books.length} {preview.parsed.books.length === 1 ? 'book' : 'books'}
          </p>
          <div className="numbers">
            {STATUSES.map((s) => (
              <span key={s}>
                {STATUS_LABELS[s]} <b>{projected.counts[s]}</b>
              </span>
            ))}
          </div>
          <p className="delta">
            <b>{projected.added}</b> to add · <b>{projected.updated}</b> to update · <b>{projected.unchanged}</b> unchanged
            {projected.newShelves > 0 && (
              <>
                {' '}
                · <b>{projected.newShelves}</b> new {projected.newShelves === 1 ? 'shelf' : 'shelves'}
              </>
            )}
            {preview.parsed.skipped > 0 && <> · {preview.parsed.skipped} skipped</>}
          </p>
          {preview.parsed.kind === 'goodreads' && (
            <p className="muted small">An “owned” shelf or an owned-copy count marks a book as owned. Want to Read goes to the wish list. Read and currently-reading books keep that status.</p>
          )}
          {preview.parsed.warnings.map((w) => (
            <p className="msg" key={w}>
              {w}
            </p>
          ))}
          <p className="muted small">Existing books are matched by ISBN, Goodreads id and title + author, so importing twice won’t create duplicates.</p>
          <div className="actionrow">
            <button className="btn" disabled={busy || projected.added + projected.updated + projected.newShelves === 0} onClick={() => void commit(preview.parsed.books)}>
              {busy ? 'Importing…' : preview.parsed.kind === 'goodreads' ? 'Import books' : 'Restore into my library'}
            </button>
            <button className="plain" onClick={() => setPreview(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}

      <div className="two">
        <section className="sheet">
          <VictorianCorners />
          <div className="panel-icon">
            <Icon name="transfer" size={26} />
          </div>
          <h2>Import from Goodreads</h2>
          <p>
            On Goodreads, open <strong>My Books → Import and export → Export Library</strong>, then choose the downloaded CSV here.
          </p>
          <div className="actionrow">
            <button className="btn" onClick={() => void choose('goodreads')}>
              Choose Goodreads CSV
            </button>
            <a className="minor" href="https://www.goodreads.com/review/import" target="_blank" rel="noopener noreferrer">
              Open Goodreads <Icon name="external" size={13} />
            </a>
          </div>
        </section>
        <section className="sheet">
          <VictorianCorners />
          <div className="panel-icon">
            <Icon name="folder" size={26} />
          </div>
          <h2>Back up or restore</h2>
          <p>Save every book with its shelf locations, including empty shelves. Restoring merges the backup into this library — nothing is deleted.</p>
          <div className="actionrow">
            <button className="btn" onClick={() => void backup()}>
              Save a backup…
            </button>
            <button className="plain" onClick={() => void choose('backup')}>
              Restore a backup…
            </button>
          </div>
        </section>
      </div>

      <section className="sheet migrate">
        <VictorianCorners />
        <h2>Move from the old Bookroom</h2>
        <p>
          The old single-file Bookroom kept your books inside your web browser. Bring them across in one of two ways — both include shelves and sections.
        </p>
        <ol className="steps">
          <li>
            <strong>Easiest:</strong> open the old <code>Bookroom.html</code> in the browser you used, go to <em>Import &amp; backup → Download backup</em>, then choose that file with
            <button className="minor inline" onClick={() => void choose('backup')}>
              Restore a backup…
            </button>
          </li>
          <li>
            <strong>If the old app won’t download:</strong> in the old Bookroom press <kbd>F12</kbd>, open <em>Console</em>, paste this line and press Enter — it copies your saved data:
            <div className="snippet">
              <code>{LEGACY_SNIPPET}</code>
              <button
                className="plain small"
                onClick={() => {
                  void navigator.clipboard.writeText(LEGACY_SNIPPET)
                  app.toast('Copied the line. Paste it into the old app’s console.')
                }}
              >
                Copy line
              </button>
            </div>
            Then paste the result here:
            <textarea className="pastebox" rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder='{"bookroom.collection.v1": …}' aria-label="Pasted data from the old Bookroom" />
            <button className="plain small" disabled={!paste.trim()} onClick={() => load('Pasted data', paste)}>
              Preview pasted data
            </button>
          </li>
        </ol>
      </section>

      <section className="sheet">
        <VictorianCorners />
        <h2>Danielle Steel checklist</h2>
        <p>The photographed list has 23 unchecked and 35 checked titles. Add the unchecked titles to your wish list in their large-print editions, or mark the checked titles as owned.</p>
        <details className="checklist-preview">
          <summary>Review the titles from the photo</summary>
          <div className="duo">
            {(
              [
                ['Unchecked', STARTER_WANTED],
                ['Checked', STARTER_CHECKED]
              ] as const
            ).map(([label, rows]) => (
              <div key={label}>
                <h3>{label}</h3>
                <ul>
                  {rows.map((b) => (
                    <li key={b.title}>{b.title}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
        <div className="actionrow">
          <button className="plain" onClick={() => setConfirm('wanted')}>
            Add 23 to wish list
          </button>
          <button className="plain" onClick={() => setConfirm('checked')}>
            Add 35 as owned
          </button>
        </div>
      </section>

      <Confirm
        open={confirm === 'wanted'}
        title="Add 23 unchecked books?"
        message={<p>The large-print editions from your photo go on your wish list. Books already in your catalog are matched, not duplicated.</p>}
        confirmLabel="Add to wish list"
        onClose={() => setConfirm(null)}
        onConfirm={() => void commit(STARTER_WANTED, [])}
      />
      <Confirm
        open={confirm === 'checked'}
        title="Mark 35 books as owned?"
        message={<p>Only if your checkmarks mean you own these. You can scan your copies later to record their editions and shelves.</p>}
        confirmLabel="Mark as owned"
        onClose={() => setConfirm(null)}
        onConfirm={() => void commit(STARTER_CHECKED, [])}
      />
    </div>
  )
}
