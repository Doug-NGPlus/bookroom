/**
 * Discover: suggestions based on the whole library (however each book was
 * added), author checklists, and an author search.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { authorKeys, editorialPicks, findIn, indexBooks, localRecommendations, nameKey, starterBooks, uniqueBooks } from '@shared/recommend'
import { authorKey, norm } from '@shared/records'
import { authorChecklist, sortChecklistAuthors, type AuthorSort, type Candidate, type ChecklistCounts, type ChecklistEntry, type RecCategory, type Recommendation } from '@shared/recs'
import { STARTER_CHECKED, STARTER_WANTED } from '@shared/starter'
import type { Book, LookupBook } from '@shared/types'
import { BookArt } from '../components/BookArt'
import { BookGrid } from '../components/BookCard'
import { Icon } from '../components/Icon'
import { api, errorMessage } from '../lib/api'
import { timeAgo, useRecs } from '../lib/useRecs'
import { useApp } from '../store'
import { TitleFlourish } from '../decor'

type Tab = 'for-you' | 'checklists' | 'author'

export function DiscoverPage() {
  const [tab, setTab] = useState<Tab>('for-you')
  return (
    <>
      <div className="section-title">
        <h1>Discover</h1>
        <TitleFlourish />
      </div>
      <div className="tabs" role="tablist" aria-label="Discovery views">
        {(
          [
            ['for-you', 'Based on your library'],
            ['checklists', 'Author checklists'],
            ['author', 'Search by author']
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'tab sel' : 'tab'} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'for-you' ? <ForYou /> : tab === 'checklists' ? <Checklists /> : <ByAuthor />}
    </>
  )
}

/* ---------------------------------------------------------- shared bits */

function useQuickAdd() {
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
      source: book.source,
      status
    }
    const result = await app.mutate(() => api.library.commit([value]))
    if (result)
      app.toast(status === 'owned' ? `Added “${book.title}” to your collection.` : `Added “${book.title}” to your wish list.`, {
        action: { label: 'Undo', run: () => void app.mutate(() => api.library.undo(result.undo)) }
      })
  }
}

/** Recommendations carry book fields; widen them for book components. */
const asBook = (r: Candidate): Partial<Book> => ({ ...r }) as unknown as Partial<Book>

function RecCard({ rec, onHide }: { rec: Recommendation; onHide(rec: Recommendation): void }) {
  const app = useApp()
  const add = useQuickAdd()
  return (
    <article className="reccard">
      <button type="button" className="reccard-main" onClick={() => app.openBook({ ...rec, status: undefined } as Partial<Book>)}>
        <BookArt book={asBook(rec)} size="lg" />
        <span className="reccard-text">
          <strong>{rec.title}</strong>
          <span className="by">{rec.author}</span>
          {rec.series?.position !== undefined && (
            <span className="tag">
              {rec.series.name} · book {rec.series.position}
            </span>
          )}
          <span className="reccard-reason">{rec.reason}</span>
        </span>
      </button>
      <div className="reccard-actions">
        <button type="button" className="btn touch" onClick={() => void add(asBook(rec), 'wishlist')}>
          <Icon name="wishlist" size={18} /> Wish list
        </button>
        <button type="button" className="plain touch" onClick={() => void add(asBook(rec), 'owned')}>
          <Icon name="check" size={18} /> I own it
        </button>
        <button type="button" className="plain touch subtle" onClick={() => onHide(rec)} aria-label={`Not interested in ${rec.title}`}>
          <Icon name="eyeOff" size={18} /> Not for me
        </button>
      </div>
    </article>
  )
}

const SECTIONS: { id: RecCategory; title: string; blurb: string }[] = [
  { id: 'series', title: 'Next in your series', blurb: 'Series you’ve started, and the books you don’t have yet.' },
  { id: 'author', title: 'More by authors in your library', blurb: 'Books by the authors you collect and rate highly that aren’t on your shelves.' },
  { id: 'library', title: 'Based on your library', blurb: 'Books that share subjects with books already in your library.' },
  { id: 'trending', title: 'Popular right now', blurb: 'From this week’s bestseller lists.' }
]

/* --------------------------------------------------------- For you */

function ForYou() {
  const app = useApp()
  const { state, reload } = useRecs(app.books)
  const [more, setMore] = useState<Record<string, boolean>>({})
  const [hiddenOpen, setHiddenOpen] = useState(false)

  const local = useMemo(() => {
    const recs = localRecommendations(app.books)
    return recs.length ? recs : editorialPicks(app.books)
  }, [app.books])

  const hide = async (rec: Recommendation) => {
    await api.recs.hide({ key: rec.key, title: rec.title, author: rec.author })
    await reload()
    app.toast(`Hidden “${rec.title}”. Suggestions will lean away from books like it.`, {
      action: { label: 'Undo', run: () => void api.recs.unhide(rec.key).then(reload) }
    })
  }

  const refresh = async () => {
    await api.recs.refresh()
    await reload()
  }

  const groups = useMemo(() => {
    const map = new Map<RecCategory, Recommendation[]>()
    for (const r of state?.items ?? []) {
      if (!map.has(r.category)) map.set(r.category, [])
      map.get(r.category)!.push(r)
    }
    return map
  }, [state])

  const hasPool = Boolean(state?.updatedAt)
  return (
    <>
      <div className="recs-status">
        <div>
          <strong>
            Based on your library of {app.books.length} {app.books.length === 1 ? 'book' : 'books'}
          </strong>
          <span className="muted">
            {state?.refreshing
              ? 'Looking for books that fit your library…'
              : hasPool
                ? `Updated ${timeAgo(state!.updatedAt)}. Refreshes by itself each day and after you finish scanning.`
                : 'Bookroom can look online for books that fit your library.'}
          </span>
          {state?.message && !state.refreshing && <span className="msg">{state.message}</span>}
        </div>
        {Boolean(state?.items.length) && (
          <button type="button" className="plain big" onClick={() => app.showCovers({ mode: 'wall', collection: 'suggested' })}>
            <Icon name="covers" size={20} /> Show as covers
          </button>
        )}
        <button type="button" className="btn big" disabled={state?.refreshing || !app.books.length} onClick={() => void refresh()}>
          {state?.refreshing ? <span className="spinner" aria-hidden="true" /> : <Icon name="refresh" size={20} />}
          {state?.refreshing ? 'Refreshing…' : hasPool ? 'Refresh suggestions' : 'Find suggestions online'}
        </button>
      </div>

      {!app.books.length && <p className="notice">Add or scan some books first — suggestions are based on what’s in your library.</p>}

      {SECTIONS.map((section) => {
        const list = groups.get(section.id) ?? []
        if (!list.length) return null
        const shown = more[section.id] ? list.slice(0, 60) : list.slice(0, 6)
        return (
          <section key={section.id} className="rec-section">
            <div className="sectionline">
              <div>
                <h2>{section.title}</h2>
                <p className="notice">{section.blurb}</p>
              </div>
              {list.length > 6 && (
                <button type="button" className="plain touch" onClick={() => setMore((m) => ({ ...m, [section.id]: !m[section.id] }))}>
                  {more[section.id] ? 'Show fewer' : `Show all ${Math.min(60, list.length)}`}
                </button>
              )}
            </div>
            <div className="reccards">
              {shown.map((r) => (
                <RecCard key={r.key} rec={r} onHide={(x) => void hide(x)} />
              ))}
            </div>
          </section>
        )
      })}

      {!state?.items.length && app.books.length > 0 && (
        <section className="rec-section">
          <h2>{local.length && localRecommendations(app.books).length ? 'Based on your library' : 'Books to explore'}</h2>
          <p className="notice">From Bookroom’s own reading list{hasPool ? '' : ' — refresh to search online too'}.</p>
          <BookGrid books={local.slice(0, 12)} />
        </section>
      )}

      {state && state.hidden.length > 0 && (
        <details className="hidden-recs" open={hiddenOpen} onToggle={(e) => setHiddenOpen((e.target as HTMLDetailsElement).open)}>
          <summary>
            Hidden suggestions ({state.hidden.length})
          </summary>
          <ul>
            {state.hidden.map((h) => (
              <li key={h.key}>
                <span>
                  {h.title} <span className="muted">· {h.author}</span>
                </span>
                <button type="button" className="plain touch" onClick={() => void api.recs.unhide(h.key).then(reload)}>
                  Show again
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

/* ------------------------------------------------------- checklists */

const DS = 'Danielle Steel'

function Checklists() {
  const app = useApp()
  const add = useQuickAdd()
  const [pinned, setPinned] = useState<string[]>([])
  const [selected, setSelected] = useState<string>('')
  const [newAuthor, setNewAuthor] = useState('')
  const [filter, setFilter] = useState<'missing' | 'all' | 'owned'>('missing')
  const [bib, setBib] = useState<Candidate[] | null>(null)
  const [note, setNote] = useState('')
  const loadSeq = useRef(0)

  useEffect(() => void api.settings.get<string[]>('checklistAuthors').then((p) => setPinned(p ?? [])), [])

  const [summaries, setSummaries] = useState<Record<string, ChecklistCounts>>({})
  const [prefetch, setPrefetch] = useState<{ running: boolean; done: number; total: number } | null>(null)
  const [authorQuery, setAuthorQuery] = useState('')
  const [authorSort, setAuthorSort] = useState<AuthorSort>('missing')
  const prefetched = useRef(false)

  useEffect(() => void api.settings.get<AuthorSort>('checklistSort').then((s) => s && setAuthorSort(s)), [])

  // Every author in the library (even with one book), plus pinned authors and the photographed checklist.
  const names = useMemo(() => {
    const map = new Map<string, string>()
    for (const b of app.books) for (const name of String(b.author || '').split(/\s*;\s*/).filter(Boolean)) if (!map.has(authorKey(name))) map.set(authorKey(name), name)
    for (const p of [DS, ...pinned]) if (!map.has(authorKey(p))) map.set(authorKey(p), p)
    return [...map.values()]
  }, [app.books, pinned])

  const loadSummaries = useCallback(async () => setSummaries(await api.recs.checklistSummaries(names)), [names])

  useEffect(() => {
    void loadSummaries()
  }, [loadSummaries])

  // Fill in unknown "missing" counts in the background, politely.
  useEffect(() => {
    if (prefetched.current || !Object.keys(summaries).length) return
    const unknown = names.filter((n) => summaries[n]?.missing === null)
    if (!unknown.length) return
    prefetched.current = true
    void api.recs.prefetchChecklists(unknown)
  }, [summaries, names])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.bookroom.events.on((e) => {
      if (e.type !== 'checklists-updated') return
      setPrefetch(e.progress)
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined
          void loadSummaries()
        }, 1200)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [loadSummaries])

  const authors = useMemo(() => {
    const q = norm(authorQuery)
    const list = names
      .filter((n) => !q || norm(n).includes(q))
      .map((name) => ({ name, counts: summaries[name] ?? { owned: 0, wishlist: 0, missing: null } }))
    return sortChecklistAuthors(list, authorSort)
  }, [names, summaries, authorQuery, authorSort])

  const current = selected || authors[0]?.name || DS

  useEffect(() => {
    const seq = ++loadSeq.current
    setBib(null)
    setNote('Loading this author’s books…')
    void api.recs.bibliography(current).then((r) => {
      if (seq !== loadSeq.current) return
      setBib(r.items)
      setNote(r.offline ? 'You’re offline — showing the books Bookroom already knows about.' : r.error ? r.error : '')
    })
  }, [current])

  const entries = useMemo<ChecklistEntry[]>(() => {
    const extra = authorKey(current) === authorKey(DS) ? [...STARTER_WANTED, ...STARTER_CHECKED].map((b) => ({ title: b.title, author: DS, isbn: b.isbn })) : []
    return authorChecklist([...extra, ...(bib ?? [])], app.books, current)
  }, [bib, app.books, current])

  const counts = { owned: entries.filter((e) => e.state === 'owned').length, wishlist: entries.filter((e) => e.state === 'wishlist').length, missing: entries.filter((e) => e.state === 'missing').length }
  const visible = entries.filter((e) => (filter === 'all' ? true : filter === 'owned' ? e.state === 'owned' : e.state !== 'owned'))

  const pin = async (name: string) => {
    const clean = name.trim()
    if (!clean) return
    const next = [...new Set([...pinned, clean])]
    setPinned(next)
    await api.settings.set('checklistAuthors', next)
    setSelected(clean)
    setNewAuthor('')
  }

  return (
    <div className="checklists">
      <aside className="checklist-authors" aria-label="Authors">
        <label className="searchbox">
          <Icon name="search" size={17} />
          <input type="search" value={authorQuery} onChange={(e) => setAuthorQuery(e.target.value)} placeholder="Find an author" aria-label="Find an author" />
        </label>
        <div className="segmented" role="radiogroup" aria-label="Sort authors">
          {(
            [
              ['missing', 'Most missing'],
              ['az', 'A–Z'],
              ['owned', 'Most owned']
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={authorSort === k}
              onClick={() => {
                setAuthorSort(k)
                void api.settings.set('checklistSort', k)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {prefetch?.running && (
          <p className="muted small" role="status">
            <span className="spinner" aria-hidden="true" /> Counting each author’s books… {prefetch.done} of {prefetch.total}
          </p>
        )}
        <AuthorList authors={authors} current={current} onPick={setSelected} />
        {!authors.length && <p className="notice">No author matches “{authorQuery}”.</p>}
        <form
          className="add-author"
          onSubmit={(e) => {
            e.preventDefault()
            void pin(newAuthor)
          }}
        >
          <input value={newAuthor} onChange={(e) => setNewAuthor(e.target.value)} placeholder="Add an author…" aria-label="Author name" maxLength={120} />
          <button className="plain touch" disabled={!newAuthor.trim()}>
            Add
          </button>
        </form>
      </aside>
      <section className="checklist-body">
        <div className="shelf-heading">
          <div>
            <h2>{current}</h2>
            <p className="muted">
              <b>{counts.owned}</b> owned · <b>{counts.wishlist}</b> on your wish list · <b>{counts.missing}</b> not in your library
            </p>
          </div>
          <button type="button" className="plain touch" onClick={() => app.showCovers({ mode: 'wall', collection: 'missing', author: current })}>
            <Icon name="covers" size={18} /> Show as covers
          </button>
          <div className="segmented" role="radiogroup" aria-label="Show">
            {(
              [
                ['missing', 'Still to get'],
                ['owned', 'Owned'],
                ['all', 'All']
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {note && <p className="notice">{note}</p>}
        {authorKey(current) === authorKey(DS) && <p className="muted small">Includes all 58 titles from the photographed checklist.</p>}
        <ul className="checklist">
          {visible.map((e) => (
            <li key={`${e.title}-${e.year}`} className={`check-${e.state}`}>
              <span className="check-mark" aria-hidden="true">
                {e.state === 'owned' ? '✓' : e.state === 'wishlist' ? '♡' : ''}
              </span>
              <button type="button" className="check-title" onClick={() => app.openBook(e.bookId ? app.books.find((b) => b.id === e.bookId)! : { ...e, status: undefined } as Partial<Book>)}>
                <strong>{e.title}</strong>
                <span className="muted">
                  {e.year ? `${String(e.year).slice(0, 4)} · ` : ''}
                  {e.state === 'owned' ? 'Owned' : e.state === 'wishlist' ? 'On your wish list' : 'Not in your library'}
                </span>
              </button>
              {e.state === 'missing' && (
                <span className="check-actions">
                  <button type="button" className="plain touch" onClick={() => void add({ ...e, author: e.author || current }, 'wishlist')}>
                    Wish list
                  </button>
                  <button type="button" className="plain touch" onClick={() => void add({ ...e, author: e.author || current }, 'owned')}>
                    I own it
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {!visible.length && bib && <p className="notice">{filter === 'missing' ? 'You have every book Bookroom knows about. 🎉' : 'Nothing to show.'}</p>}
      </section>
    </div>
  )
}

const AUTHOR_ROW = 84

/** A virtualized list of big author buttons with owned / missing counts. */
function AuthorList({ authors, current, onPick }: { authors: { name: string; counts: ChecklistCounts }[]; current: string; onPick(name: string): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 600 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight })
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [])
  const first = Math.max(0, Math.floor(view.top / AUTHOR_ROW) - 3)
  const last = Math.min(authors.length, Math.ceil((view.top + view.height) / AUTHOR_ROW) + 3)
  return (
    <div ref={ref} className="author-scroll" role="list">
      <div style={{ height: authors.length * AUTHOR_ROW, position: 'relative' }}>
        {authors.slice(first, last).map((a, i) => {
          const active = authorKey(a.name) === authorKey(current)
          const { owned, missing } = a.counts
          return (
            <div role="listitem" key={a.name} style={{ position: 'absolute', top: (first + i) * AUTHOR_ROW, left: 0, right: 0, height: AUTHOR_ROW - 8 }}>
              <button type="button" className={active ? 'section-pick author-pick active' : 'section-pick author-pick'} aria-pressed={active} onClick={() => onPick(a.name)}>
                <strong>{a.name}</strong>
                <span>
                  {owned} owned · {missing === null ? <em className="counting">counting…</em> : `${missing} missing`}
                </span>
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* -------------------------------------------------------- by author */

function ByAuthor() {
  const { books } = useApp()
  const [name, setName] = useState('Danielle Steel')
  const [hideOwned, setHideOwned] = useState(false)
  const [remote, setRemote] = useState<LookupBook[]>([])
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const nonce = useRef(0)

  const needle = nameKey(name)
  const owned = useMemo(() => indexBooks(books), [books])
  const tagged = useMemo(() => {
    const exact = (b: Partial<Book>) => Boolean(needle) && authorKeys(b.author).includes(needle)
    const combined = uniqueBooks([...books.filter(exact), ...starterBooks().filter(exact).map((b) => ({ ...b, status: undefined })), ...remote.filter(exact)])
    return combined.map((b) => {
      const saved = findIn(owned, b)
      return { ...b, title: b.title || '', author: b.author || '', status: saved?.status, reason: saved ? '' : 'Not in your library yet' }
    })
  }, [books, remote, needle, owned])
  const visible = hideOwned ? tagged.filter((b) => b.status !== 'owned') : tagged
  const ownedCount = tagged.filter((b) => b.status === 'owned').length

  const run = async (nextPage: number) => {
    if (!name.trim()) return
    const mine = ++nonce.current
    setBusy(true)
    setNotice(`Searching Open Library for ${name}…`)
    try {
      const result = await api.lookup.author(name, nextPage)
      if (mine !== nonce.current) return
      const hits = result.books.filter((b) => authorKeys(b.author).includes(nameKey(name)))
      setRemote((prev) => (nextPage > 1 ? [...prev, ...hits] : hits))
      setPage(nextPage)
      setTotal(result.total)
      setNotice(result.total ? `Open Library · page ${nextPage} of ${Math.max(nextPage, Math.ceil(result.total / 24))}.` : 'Open Library has no books for this author.')
    } catch (error) {
      if (mine === nonce.current) setNotice(`${errorMessage(error)} Books already in your library are still shown.`)
    } finally {
      if (mine === nonce.current) setBusy(false)
    }
  }

  return (
    <>
      <form
        className="formline"
        onSubmit={(e) => {
          e.preventDefault()
          void run(1)
        }}
      >
        <label className="field grow">
          Author name
          <input
            type="search"
            value={name}
            maxLength={200}
            onChange={(e) => {
              setName(e.target.value)
              setRemote([])
              setPage(0)
              setNotice('')
              nonce.current++
              setBusy(false)
            }}
          />
        </label>
        <button className="btn big" disabled={busy || !name.trim()}>
          {busy ? 'Searching…' : 'Search Open Library'}
        </button>
      </form>
      <label className="check">
        <input type="checkbox" checked={hideOwned} onChange={(e) => setHideOwned(e.target.checked)} /> Hide books I own
      </label>
      <p className="notice" role="status">
        {tagged.length
          ? `${tagged.length} ${tagged.length === 1 ? 'title' : 'titles'} · ${ownedCount} owned · ${tagged.length - ownedCount} without an owned copy`
          : needle
            ? 'No matches in your library or the reading lists yet — search online.'
            : 'Enter an author’s first and last name.'}
      </p>
      {notice && <p className="msg">{notice}</p>}
      <BookGrid books={visible} />
      {page > 0 && page * 24 < total && (
        <button className="plain more" disabled={busy} onClick={() => void run(page + 1)}>
          Load next page
        </button>
      )}
    </>
  )
}

