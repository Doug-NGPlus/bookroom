import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checklistCounts, sortChecklistAuthors, withBundledChecklist, type ChecklistCounts } from '@shared/recs'
import { LibraryDb } from '../src/main/db'
import { CachedHttp } from '../src/main/http'
import type { FetchLike } from '../src/main/lookup'
import { authorBibliography } from '../src/main/recs/sources'
import type { Book } from '@shared/types'

const book = (title: string, author: string, status: Book['status'] = 'owned') => ({ title, author, status })

describe('checklistCounts', () => {
  const library = [book('Outlander', 'Diana Gabaldon'), book('Voyager', 'Diana Gabaldon', 'wishlist'), book('Solo', 'Single Author')]
  it('reports unknown missing counts until the bibliography is downloaded', () => {
    expect(checklistCounts('Diana Gabaldon', null, library)).toEqual({ owned: 1, wishlist: 1, missing: null })
    expect(checklistCounts('Single Author', null, library)).toEqual({ owned: 1, wishlist: 0, missing: null })
  })
  it('counts missing books once the bibliography is known, matching editions', () => {
    const bib = [
      { title: 'Outlander (Outlander, #1)', author: 'Diana Gabaldon' },
      { title: 'Dragonfly in Amber', author: 'Diana Gabaldon' },
      { title: 'Voyager', author: 'Diana Gabaldon' },
      { title: 'Drums of Autumn', author: 'Diana Gabaldon' }
    ]
    expect(checklistCounts('Diana Gabaldon', bib, library)).toEqual({ owned: 1, wishlist: 1, missing: 2 })
  })
  it('always knows the Danielle Steel photographed checklist', () => {
    const counts = checklistCounts('Danielle Steel', null, [book('Spy', 'Danielle Steel')])
    expect(counts.missing).toBe(57)
    expect(withBundledChecklist('Danielle Steel', [])).toHaveLength(58)
    expect(withBundledChecklist('Someone Else', [])).toHaveLength(0)
  })
})

describe('sortChecklistAuthors', () => {
  const c = (owned: number, missing: number | null): ChecklistCounts => ({ owned, wishlist: 0, missing })
  const list = [
    { name: 'Agatha Christie', counts: c(3, 40) },
    { name: 'Lisa See', counts: c(8, null) },
    { name: 'Jane Austen', counts: c(1, 2) },
    { name: 'Maeve Binchy', counts: c(8, 14) }
  ]
  it('puts the most missing first and unknown counts last', () => {
    expect(sortChecklistAuthors(list, 'missing').map((a) => a.name)).toEqual(['Agatha Christie', 'Maeve Binchy', 'Jane Austen', 'Lisa See'])
  })
  it('sorts by most owned, then name', () => {
    expect(sortChecklistAuthors(list, 'owned').map((a) => a.name)).toEqual(['Lisa See', 'Maeve Binchy', 'Agatha Christie', 'Jane Austen'])
  })
  it('sorts A–Z by surname', () => {
    expect(sortChecklistAuthors(list, 'az').map((a) => a.name)).toEqual(['Jane Austen', 'Maeve Binchy', 'Agatha Christie', 'Lisa See'])
  })
})

describe('cache-only bibliography reads', () => {
  let db: LibraryDb
  beforeEach(() => {
    db = new LibraryDb(':memory:')
  })
  afterEach(() => db.close())
  it('never touches the network and says when nothing is cached', async () => {
    let calls = 0
    const fetch = (async () => {
      calls++
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ docs: [{ key: '/works/OL1W', title: 'Outlander', author_name: ['Diana Gabaldon'] }] }) }
    }) as unknown as FetchLike
    const http = new CachedHttp({ fetch, cache: db, spacing: {} })
    await expect(authorBibliography(http, 'Diana Gabaldon', 150, true)).rejects.toMatchObject({ notCached: true })
    expect(calls).toBe(0)
    await authorBibliography(http, 'Diana Gabaldon', 150)
    expect(calls).toBe(1)
    expect((await authorBibliography(http, 'Diana Gabaldon', 150, true)).map((b) => b.title)).toEqual(['Outlander'])
    expect(calls).toBe(1)
  })
})
