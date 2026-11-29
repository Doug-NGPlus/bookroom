import { useEffect, useMemo, useState } from 'react'
import { compareNames, listLocations, locationKey, normalizeLocation, sameLocation } from '@shared/records'
import type { KnownShelf, SavedBook, ShelfPoint } from '@shared/types'
import { BookGrid } from '../components/BookCard'
import { Confirm, Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { api } from '../lib/api'
import { useApp } from '../store'
import { TitleFlourish } from '../decor'

interface Section {
  name: string
  shelves: (KnownShelf & { books: SavedBook[] })[]
  count: number
}

const sectionKey = (n: string) => n.trim().toLowerCase()
const plural = (n: number, noun: string, many = noun + 's') => `${n} ${n === 1 ? noun : many}`

type Rename = { kind: 'section'; from: string } | { kind: 'shelf'; point: ShelfPoint } | { kind: 'new-section' } | { kind: 'new-shelf'; section: string }

export function ShelvesPage() {
  const app = useApp()
  const [selected, setSelected] = useState<string>('')
  const [shelfKey, setShelfKey] = useState<string>('')
  const [unplaced, setUnplaced] = useState(false)
  const [rename, setRename] = useState<Rename | null>(null)
  const [nameValue, setNameValue] = useState('')
  const [deleting, setDeleting] = useState<(ShelfPoint & { count: number }) | null>(null)
  const [limit, setLimit] = useState(60)

  const { sections, unplacedBooks } = useMemo(() => {
    const map = new Map<string, Section>()
    for (const s of app.shelves) {
      const k = sectionKey(s.section)
      if (!map.has(k)) map.set(k, { name: s.section, shelves: [], count: 0 })
      map.get(k)!.shelves.push({ ...s, books: [] })
    }
    const loose: SavedBook[] = []
    for (const book of app.books) {
      const points = listLocations(book)
      for (const p of points) {
        const sec = map.get(sectionKey(p.section))
        const target = sec?.shelves.find((s) => sameLocation(s, p))
        if (target) {
          target.books.push(book)
          sec!.count++
        }
      }
      if (!points.length && book.status === 'owned') loose.push(book)
    }
    return { sections: [...map.values()], unplacedBooks: loose }
  }, [app.books, app.shelves])

  // Honour "jump to shelf" requests from book details and the scanner.
  useEffect(() => {
    const focus = app.shelfFocus
    if (!focus) return
    if (focus.unplaced) setUnplaced(true)
    else {
      setUnplaced(false)
      setSelected(sectionKey(focus.section))
      if (focus.shelf) setShelfKey(locationKey({ section: focus.section, shelf: focus.shelf }))
    }
  }, [app.shelfFocus])

  const section = sections.find((s) => sectionKey(s.name) === selected) ?? sections[0]
  const shelf = section?.shelves.find((s) => locationKey(s) === shelfKey) ?? section?.shelves[0]
  const showUnplaced = unplaced || (!sections.length && unplacedBooks.length > 0)

  const openRename = (r: Rename, initial = '') => {
    setRename(r)
    setNameValue(initial)
  }

  const submitRename = async (event: React.FormEvent) => {
    event.preventDefault()
    const value = nameValue.trim()
    if (!rename || !value) return
    if (rename.kind === 'section') await app.mutate(() => api.shelves.renameSection(rename.from, value))
    if (rename.kind === 'shelf') {
      await app.mutate(() => api.shelves.renameShelf(rename.point, value))
      setShelfKey(locationKey({ section: rename.point.section, shelf: value }))
    }
    if (rename.kind === 'new-section') {
      await app.mutate(() => api.shelves.add({ section: value, shelf: 'Shelf 1' }))
      setSelected(sectionKey(value))
      setUnplaced(false)
    }
    if (rename.kind === 'new-shelf') {
      const point = normalizeLocation({ section: rename.section, shelf: value })
      if (point) {
        await app.mutate(() => api.shelves.add(point))
        setShelfKey(locationKey(point))
      }
    }
    if (rename.kind === 'section') setSelected(sectionKey(value))
    setRename(null)
  }

  const scanHere = (point: ShelfPoint) => {
    app.setActiveShelf({ section: point.section, shelf: point.shelf })
    if (app.scanner.defaultStatus !== 'owned') app.updateScanner({ defaultStatus: 'owned' })
    app.navigate('scan')
  }

  if (!app.loaded) return <div className="loading">Opening your library…</div>

  const header = (
    <div className="section-title">
      <h1>Shelves &amp; sections</h1>
      <button type="button" className="plain small" onClick={() => app.showCovers({ mode: 'shelves', collection: 'owned' })}>
        <Icon name="covers" size={16} /> Show as covers
      </button>
      <button type="button" className="plain small" onClick={() => openRename({ kind: 'new-section' })}>
        <Icon name="plus" size={16} /> New section
      </button>
      <TitleFlourish />
    </div>
  )

  if (!sections.length && !unplacedBooks.length) {
    return (
      <>
        {header}
        <EmptyState
          title="Which shelf comes first?"
          body="Name a section (a room or bookcase) and its shelves, then scan the books on each one. Bookroom will remember exactly where every book lives."
          primary={{ label: 'Create a section', onClick: () => openRename({ kind: 'new-section' }) }}
          secondary={{ label: 'Scan books', onClick: () => app.navigate('scan') }}
        />
        {renameDialog()}
      </>
    )
  }

  const list = [...(showUnplaced ? unplacedBooks : (shelf?.books ?? []))].sort((a, b) => compareNames(a.title, b.title))

  function renameDialog() {
    const titles: Record<Rename['kind'], string> = {
      section: 'Rename section',
      shelf: 'Rename shelf',
      'new-section': 'New section',
      'new-shelf': 'New shelf'
    }
    return (
      <Dialog open={Boolean(rename)} title={rename ? titles[rename.kind] : ''} onClose={() => setRename(null)}>
        <form className="bookform" onSubmit={submitRename}>
          <label className="field">
            {rename?.kind === 'new-section' || rename?.kind === 'section' ? 'Section name' : 'Shelf name'}
            <input
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              autoFocus
              maxLength={100}
              placeholder={rename?.kind.includes('section') ? 'e.g. Living room bookcase' : 'e.g. Top shelf'}
            />
          </label>
          {rename?.kind === 'new-section' && <p className="muted small">It starts with “Shelf 1”. Rename or add shelves afterwards.</p>}
          {rename?.kind === 'section' && <p className="muted small">Using the name of another section merges the two.</p>}
          <div className="actionrow">
            <button className="btn" disabled={!nameValue.trim()}>
              {rename?.kind.startsWith('new') ? 'Create' : 'Rename'}
            </button>
            <button type="button" className="plain" onClick={() => setRename(null)}>
              Cancel
            </button>
          </div>
        </form>
      </Dialog>
    )
  }

  return (
    <>
      {header}
      <div className="shelves-layout">
        <aside className="section-list" aria-label="Sections">
          {sections.map((s, i) => {
            const active = !showUnplaced && section && sectionKey(section.name) === sectionKey(s.name)
            return (
              <div key={s.name} className={active ? 'section-row active' : 'section-row'}>
                <button
                  type="button"
                  className="section-pick"
                  aria-pressed={Boolean(active)}
                  onClick={() => {
                    setSelected(sectionKey(s.name))
                    setShelfKey('')
                    setUnplaced(false)
                    setLimit(60)
                  }}
                >
                  <strong>{s.name}</strong>
                  <span>
                    {plural(s.shelves.length, 'shelf', 'shelves')} · {plural(s.count, 'book')}
                  </span>
                </button>
                <span className="order">
                  <button type="button" aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => void app.mutate(() => api.shelves.moveSection(s.name, -1))}>
                    <Icon name="up" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${s.name} down`}
                    disabled={i === sections.length - 1}
                    onClick={() => void app.mutate(() => api.shelves.moveSection(s.name, 1))}
                  >
                    <Icon name="down" size={14} />
                  </button>
                </span>
              </div>
            )
          })}
          {unplacedBooks.length > 0 && (
            <button type="button" className={showUnplaced ? 'section-pick unplaced active' : 'section-pick unplaced'} aria-pressed={showUnplaced} onClick={() => setUnplaced(true)}>
              <strong>No location yet</strong>
              <span>{plural(unplacedBooks.length, 'owned book')}</span>
            </button>
          )}
        </aside>

        <section className="shelf-area">
          {showUnplaced ? (
            <div className="shelf-heading">
              <div>
                <h2>Books without a location</h2>
                <p className="muted small">Scan these on their shelves, or open a book and choose its shelf.</p>
              </div>
            </div>
          ) : (
            section && (
              <>
                <div className="shelf-heading">
                  <div>
                    <h2>{section.name}</h2>
                    <p className="muted small">Use the arrows to put shelves in the same order as your bookcase.</p>
                  </div>
                  <div className="actionrow">
                    <button type="button" className="minor" onClick={() => openRename({ kind: 'section', from: section.name }, section.name)}>
                      <Icon name="edit" size={15} /> Rename
                    </button>
                    <button type="button" className="plain small" onClick={() => openRename({ kind: 'new-shelf', section: section.name }, `Shelf ${section.shelves.length + 1}`)}>
                      <Icon name="plus" size={15} /> Add shelf
                    </button>
                  </div>
                </div>
                <div className="shelf-strip" role="list">
                  {section.shelves.map((s, i) => {
                    const active = shelf && locationKey(shelf) === locationKey(s)
                    return (
                      <div role="listitem" key={locationKey(s)} className={active ? 'shelf-chip active' : 'shelf-chip'}>
                        <button type="button" className="shelf-pick" aria-pressed={Boolean(active)} onClick={() => setShelfKey(locationKey(s))}>
                          <span className="plank" aria-hidden="true">
                            {s.books.slice(0, 14).map((b) => (
                              <i key={b.id} />
                            ))}
                          </span>
                          <strong>{s.shelf}</strong>
                          <span>{plural(s.books.length, 'book')}</span>
                        </button>
                        {active && (
                          <span className="order">
                            <button type="button" aria-label={`Move ${s.shelf} earlier`} disabled={i === 0} onClick={() => void app.mutate(() => api.shelves.moveShelf(s, -1))}>
                              <Icon name="up" size={14} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Move ${s.shelf} later`}
                              disabled={i === section.shelves.length - 1}
                              onClick={() => void app.mutate(() => api.shelves.moveShelf(s, 1))}
                            >
                              <Icon name="down" size={14} />
                            </button>
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
                {shelf && (
                  <div className="shelf-heading sub">
                    <div>
                      <h3>{shelf.shelf}</h3>
                      <p className="muted small">
                        {plural(shelf.books.length, 'book')} in {section.name}
                      </p>
                    </div>
                    <div className="actionrow">
                      <button type="button" className="minor" onClick={() => openRename({ kind: 'shelf', point: shelf }, shelf.shelf)}>
                        <Icon name="edit" size={15} /> Rename
                      </button>
                      <button type="button" className="minor danger" onClick={() => setDeleting({ section: shelf.section, shelf: shelf.shelf, count: shelf.books.length })}>
                        <Icon name="trash" size={15} /> Remove shelf
                      </button>
                      <button type="button" className="btn small" onClick={() => scanHere(shelf)}>
                        <Icon name="scan" size={16} /> Scan this shelf
                      </button>
                    </div>
                  </div>
                )}
              </>
            )
          )}
          {list.length ? (
            <BookGrid books={list.slice(0, limit)} />
          ) : (
            <p className="shelf-empty">Nothing here yet. Choose “Scan this shelf” and scan the books on it.</p>
          )}
          {list.length > limit && (
            <button className="plain more" onClick={() => setLimit((l) => l + 120)}>
              Show more books
            </button>
          )}
        </section>
      </div>
      {renameDialog()}
      <Confirm
        open={Boolean(deleting)}
        title="Remove this shelf?"
        message={
          deleting && (
            <p>
              “{deleting.section} · {deleting.shelf}” will be removed.{' '}
              {deleting.count ? `Its ${plural(deleting.count, 'book')} stay in your library, without this location.` : 'It has no books.'}
            </p>
          )
        }
        confirmLabel="Remove shelf"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return
          const point = { section: deleting.section, shelf: deleting.shelf }
          void app.mutate(() => api.shelves.remove(point)).then((n) => app.toast(`Removed the shelf${n ? ` · ${plural(n, 'book')} now without a location` : ''}.`))
          if (app.activeShelf && sameLocation(app.activeShelf, point)) app.setActiveShelf(null)
        }}
      />
    </>
  )
}
