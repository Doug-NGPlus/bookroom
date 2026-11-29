import { useMemo, useRef, useState } from 'react'
import { authorKeys, editorialPicks, findIn, indexBooks, interleave, localRecommendations, nameKey, starterBooks, uniqueBooks, type Suggestion } from '@shared/recommend'
import type { Book, LookupBook } from '@shared/types'
import { BookGrid } from '../components/BookCard'
import { Icon } from '../components/Icon'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../store'

const LABELS: Record<string, string> = {
  owned: 'Owned',
  read: 'Read',
  reading: 'Reading',
  wishlist: 'On your wish list',
  other: 'In your catalog'
}

export function DiscoverPage() {
  const [tab, setTab] = useState<'for-you' | 'author'>('for-you')
  return (
    <>
      <div className="section-title">
        <h1>Discover</h1>
      </div>
      <div className="tabs" role="tablist" aria-label="Discovery views">
        {(
          [
            ['for-you', 'For you'],
            ['author', 'By author']
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'tab sel' : 'tab'} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'for-you' ? <ForYou /> : <ByAuthor />}
    </>
  )
}

function ForYou() {
  const { books } = useApp()
  const [online, setOnline] = useState<Suggestion[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [more, setMore] = useState(false)

  const owned = useMemo(() => indexBooks(books), [books])
  const local = useMemo(() => localRecommendations(books), [books])
  const picks = useMemo(() => {
    const merged = uniqueBooks(interleave(online.filter((b) => !findIn(owned, b)), local))
    return merged.length ? { editorial: false, list: merged } : { editorial: true, list: editorialPicks(books) }
  }, [online, local, owned, books])
  const positive = books.some((b) => b.author && b.status !== 'wishlist' && (!Number(b.rating) || Number(b.rating) >= 3))

  const findOnline = async () => {
    setBusy(true)
    setNotice('Looking for books by familiar and related authors…')
    try {
      const result = await api.lookup.recommend(books)
      setOnline(result)
      setNotice(result.length ? `Added ${result.length} suggestions from Open Library.` : 'Open Library found nothing new for these books.')
    } catch (error) {
      setNotice(`${errorMessage(error)} Your offline suggestions are still here.`)
    } finally {
      setBusy(false)
    }
  }

  const shown = more ? picks.list : picks.list.slice(0, 12)
  return (
    <>
      <div className="sectionline">
        <div>
          <h2>{picks.editorial ? 'Books to explore' : 'Suggested for your shelves'}</h2>
          <p className="notice">
            {picks.editorial
              ? books.length
                ? 'A starting selection. Search online to look beyond it, using the authors and subjects in your library.'
                : 'A starting selection of fiction. Add books or import Goodreads to get suggestions based on your own library.'
              : 'Based on the authors and subjects in your library, with extra weight for books you rate highly.'}
          </p>
        </div>
        <button className="plain" disabled={!positive || busy} onClick={() => void findOnline()}>
          <Icon name="discover" size={16} /> {busy ? 'Searching Open Library…' : 'Find more online'}
        </button>
      </div>
      {notice && (
        <p className="msg" role="status">
          {notice}
        </p>
      )}
      {shown.length ? <BookGrid books={shown} /> : <p className="notice">Every title in the starter list is already in your catalog.</p>}
      {picks.list.length > 12 && (
        <button className="minor" onClick={() => setMore((m) => !m)}>
          {more ? 'Show fewer' : `Show all ${picks.list.length} suggestions`}
        </button>
      )}
    </>
  )
}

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
    const combined = uniqueBooks([
      ...books.filter(exact),
      ...starterBooks().filter(exact).map((b) => ({ ...b, status: undefined })),
      ...remote.filter(exact)
    ])
    return combined.map((b) => {
      const saved = findIn(owned, b)
      return { ...b, title: b.title || '', author: b.author || '', status: saved?.status, reason: saved ? LABELS[saved.status ?? 'other'] : 'Not in your catalog' } as Suggestion & { status?: string }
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
      if (mine === nonce.current) setNotice(`${errorMessage(error)} Local matches are still shown.`)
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
        <button className="btn" disabled={busy || !name.trim()}>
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
            ? 'No matches in your catalog or the starter lists yet — search online.'
            : 'Enter an author’s first and last name.'}
      </p>
      {needle === 'danielle steel' && <p className="muted small">Includes all 58 titles from the photographed checklist.</p>}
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
