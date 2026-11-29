import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryDb } from '../src/main/db'
import { LookupService, type FetchLike } from '../src/main/lookup'

const ISBN = '9780593168189'

function respond(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body }
}

type Route = (url: string) => unknown | Error

function fakeFetch(route: Route): FetchLike & { calls: string[] } {
  const calls: string[] = []
  const fn = (async (url: string) => {
    calls.push(url)
    const result = route(url)
    if (result instanceof Error) throw result
    if (result && typeof result === 'object' && 'status' in (result as object) && 'ok' in (result as object)) return result
    return respond(result)
  }) as FetchLike & { calls: string[] }
  fn.calls = calls
  return fn
}

const olEdition = {
  [`ISBN:${ISBN}`]: {
    title: 'Spy',
    authors: [{ name: 'Danielle Steel' }],
    subjects: [{ name: 'Espionage' }, { name: 'Fiction' }],
    cover: { medium: 'https://covers.openlibrary.org/b/id/9255566-M.jpg' },
    publish_date: 'February 2019',
    works: [{ key: '/works/OL20000W' }],
    publishers: [{ name: 'Delacorte' }],
    number_of_pages: 320
  }
}

let db: LibraryDb
let clock = 1_000_000
beforeEach(() => {
  db = new LibraryDb(':memory:')
  clock = 1_000_000
})
afterEach(() => db.close())

const service = (fetch: FetchLike, extra = {}) =>
  new LookupService({ fetch, cache: db, now: () => clock, spacingMs: 0, ...extra })

describe('LookupService.isbn', () => {
  it('maps an Open Library edition', async () => {
    const fetch = fakeFetch((url) => (url.includes('/api/books') ? olEdition : {}))
    const result = await service(fetch).isbn(ISBN)
    expect(result).toEqual({
      status: 'found',
      source: 'openlibrary',
      book: {
        title: 'Spy',
        author: 'Danielle Steel',
        isbn: ISBN,
        subjects: ['Espionage'],
        coverId: 9255566,
        year: '2019',
        workKey: '/works/OL20000W',
        publisher: 'Delacorte',
        pages: 320
      }
    })
  })

  it('accepts ISBN-10 input and caches the result', async () => {
    const fetch = fakeFetch((url) => (url.includes('/api/books') ? olEdition : {}))
    const lookup = service(fetch)
    await lookup.isbn('0593168186')
    const second = await lookup.isbn(ISBN)
    expect(second.status === 'found' && second.source).toBe('cache')
    expect(fetch.calls).toHaveLength(1)
  })

  it('falls back to Google Books when Open Library has nothing', async () => {
    const fetch = fakeFetch((url) => {
      if (url.includes('/api/books')) return {}
      if (url.includes('search.json')) return { docs: [] }
      return {
        items: [
          {
            volumeInfo: {
              title: 'Spy',
              authors: ['Danielle Steel'],
              publishedDate: '2019-02-05',
              industryIdentifiers: [{ type: 'ISBN_13', identifier: ISBN }],
              imageLinks: { thumbnail: 'http://books.google.com/books/content?id=x&printsec=frontcover&img=1&zoom=1&edge=curl' }
            }
          }
        ]
      }
    })
    const result = await service(fetch).isbn(ISBN)
    expect(result.status === 'found' && result.source).toBe('google')
    if (result.status === 'found') {
      expect(result.book.coverUrl).toBe('https://books.google.com/books/content?id=x&printsec=frontcover&img=1&zoom=1')
      expect(result.book.year).toBe('2019')
    }
  })

  it('ignores Google results for a different ISBN and caches not-found', async () => {
    const fetch = fakeFetch((url) => {
      if (url.includes('googleapis'))
        return { items: [{ volumeInfo: { title: 'Other', industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406157' }] } }] }
      return url.includes('search.json') ? { docs: [] } : {}
    })
    const lookup = service(fetch)
    expect(await lookup.isbn(ISBN)).toEqual({ status: 'not-found' })
    const calls = fetch.calls.length
    expect(await lookup.isbn(ISBN)).toEqual({ status: 'not-found' })
    expect(fetch.calls.length).toBe(calls)
  })

  it('reports offline without trying Google, then serves stale cache when offline', async () => {
    const offline = fakeFetch(() => new TypeError('fetch failed'))
    expect((await service(offline).isbn(ISBN)).status).toBe('offline')
    expect(offline.calls).toHaveLength(1)

    const online = fakeFetch((url) => (url.includes('/api/books') ? olEdition : {}))
    await service(online).isbn(ISBN)
    clock += 365 * 24 * 3600_000 // cache is now stale
    const stale = await service(offline).isbn(ISBN)
    expect(stale.status === 'found' && stale.source).toBe('cache')
  })

  it('backs off after a 429', async () => {
    const fetch = fakeFetch(() => respond({}, 429))
    const lookup = service(fetch)
    const first = await lookup.isbn(ISBN)
    expect(first.status).toBe('error')
    const callsAfterFirst = fetch.calls.length
    await lookup.isbn('9780306406157')
    // Open Library is skipped while backing off; only Google is tried.
    expect(fetch.calls.slice(callsAfterFirst).every((u) => u.includes('googleapis'))).toBe(true)
  })

  it('rejects invalid ISBNs without network', async () => {
    const fetch = fakeFetch(() => ({}))
    expect((await service(fetch).isbn('123')).status).toBe('error')
    expect(fetch.calls).toHaveLength(0)
  })

  it('de-duplicates concurrent lookups', async () => {
    const fetch = fakeFetch((url) => (url.includes('/api/books') ? olEdition : {}))
    const lookup = service(fetch)
    await Promise.all([lookup.isbn(ISBN), lookup.isbn(ISBN), lookup.isbn(ISBN)])
    expect(fetch.calls).toHaveLength(1)
  })

  it('uses fixtures when configured', async () => {
    const fetch = fakeFetch(() => new Error('no network in tests'))
    const lookup = service(fetch, { fixtures: { [ISBN]: { title: 'Fixture', author: 'A' }, '9780306406157': null } })
    expect(await lookup.isbn(ISBN)).toMatchObject({ status: 'found', book: { title: 'Fixture', isbn: ISBN } })
    expect(await lookup.isbn('9780306406157')).toEqual({ status: 'not-found' })
  })
})

describe('LookupService.author', () => {
  it('maps search docs', async () => {
    const fetch = fakeFetch(() => ({
      numFound: 1,
      docs: [{ key: '/works/OL1W', title: 'Spy', author_name: ['Danielle Steel'], cover_i: 12, first_publish_year: 2019 }]
    }))
    const result = await service(fetch).author('Steel, Danielle')
    expect(fetch.calls[0]).toContain('author=Danielle+Steel')
    expect(result.books[0]).toMatchObject({ title: 'Spy', coverId: 12, workKey: '/works/OL1W' })
  })
})

describe('cleanTitle', async () => {
  const { cleanTitle } = await import('../src/main/lookup')
  it('drops novel tags and fixes spacing', () => {
    expect(cleanTitle('Spy : a novel')).toBe('Spy')
    expect(cleanTitle('Palazzo (A Novel)')).toBe('Palazzo')
  })
  it('title-cases sentence-case titles but leaves proper ones alone', () => {
    expect(cleanTitle('The apartment: a novel')).toBe('The Apartment')
    expect(cleanTitle('The girl you left behind')).toBe('The Girl You Left Behind')
    expect(cleanTitle('The art of war')).toBe('The Art of War')
    expect(cleanTitle('Summer of ’69')).toBe('Summer of ’69')
    expect(cleanTitle('iPhone for Seniors')).toBe('iPhone for Seniors')
    expect(cleanTitle('KALEIDOSCOPE')).toBe('Kaleidoscope')
    expect(cleanTitle('THE WEDDING PLANNER')).toBe('The Wedding Planner')
  })
})

describe('rate limiting', () => {
  it('reports retryAfterMs when both services are limiting', async () => {
    const fetch = fakeFetch(() => respond({}, 429))
    const result = await service(fetch).isbn(ISBN)
    expect(result.status === 'error' && result.retryAfterMs).toBeGreaterThan(0)
  })
})
