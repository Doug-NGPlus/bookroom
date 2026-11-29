import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryDb } from '../src/main/db'
import { CachedHttp } from '../src/main/http'
import type { FetchLike } from '../src/main/lookup'
import { applyRerank } from '../src/main/recs/claude'
import { bundledLists, seriesCandidates, seriesQuery } from '../src/main/recs/sources'
import { storeLinks } from '@shared/records'
import { rankRecommendations, type Recommendation } from '@shared/recs'
import { STARTER_CHECKED, STARTER_DISCOVER, STARTER_WANTED } from '@shared/starter'
import type { SavedBook } from '@shared/types'

let db: LibraryDb
beforeEach(() => {
  db = new LibraryDb(':memory:')
})
afterEach(() => db.close())

const saved = (id: string, title: string, author: string, extra: Partial<SavedBook> = {}): SavedBook => ({ id, title, author, status: 'owned', ...extra })
const row = (series: string, label: string, member: string, title: string, ordinal?: string, ol?: string, author = 'Diana Gabaldon') => ({
  series: { value: series },
  seriesLabel: { value: label },
  member: { value: member },
  memberLabel: { value: title },
  ...(ordinal ? { ordinal: { value: ordinal } } : {}),
  ...(ol ? { memberOl: { value: ol } } : {}),
  authorLabel: { value: author }
})

describe('wikidata series', () => {
  it('builds a query from Open Library work ids, sanitising input', () => {
    const q = seriesQuery(['OL1W', 'OL2W"} DROP'])
    expect(q).toContain('VALUES ?olid { "OL1W" "OL2WDROP" }')
    expect(q).toContain('wdt:P179')
  })
  it('suggests the unowned members of series the reader has started', () => {
    const rows = [
      row('s1', 'Outlander series', 'q1', 'Outlander', '1', 'OL1W'),
      row('s1', 'Outlander series', 'q2', 'Dragonfly in Amber', '2', 'OL2W'),
      row('s1', 'Outlander series', 'q3', 'Voyager', '3', 'OL3W'),
      row('s2', 'Other series', 'q9', 'Unrelated', '1', 'OL9W', 'Someone')
    ]
    const books = [saved('b1', 'Outlander', 'Diana Gabaldon', { workKey: '/works/OL1W' }), saved('b3', 'Voyager: A Novel', 'Diana Gabaldon')]
    const out = seriesCandidates(rows, books, new Set(['OL1W']))
    expect(out).toEqual([
      { title: 'Dragonfly in Amber', author: 'Diana Gabaldon', workKey: '/works/OL2W', series: { name: 'Outlander', position: 2, ownedPositions: [1, 3] }, sources: ['wikidata-series'] }
    ])
  })
  it('ranks series gaps with a library-based reason', () => {
    const books = [saved('b1', 'Outlander', 'Diana Gabaldon', { workKey: '/works/OL1W' })]
    const out = seriesCandidates([row('s1', 'Outlander', 'q1', 'Outlander', '1', 'OL1W'), row('s1', 'Outlander', 'q2', 'Dragonfly in Amber', '2', 'OL2W')], books, new Set(['OL1W']))
    const ranked = rankRecommendations(out, books)
    expect(ranked[0].reason).toBe('Next in the Outlander series — you have book 1.')
  })
})

describe('CachedHttp', () => {
  const fetchOk = (body: unknown): FetchLike & { calls: number } => {
    const fn = (async () => {
      fn.calls++
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body }
    }) as unknown as FetchLike & { calls: number }
    fn.calls = 0
    return fn
  }
  it('caches by URL for the TTL', async () => {
    let now = 1000
    const fetch = fetchOk({ a: 1 })
    const http = new CachedHttp({ fetch, cache: db, now: () => now, spacing: {} })
    expect((await http.json('https://openlibrary.org/x', { ttlMs: 100 })).data).toEqual({ a: 1 })
    await http.json('https://openlibrary.org/x', { ttlMs: 100 })
    expect(fetch.calls).toBe(1)
    now += 500
    await http.json('https://openlibrary.org/x', { ttlMs: 100 })
    expect(fetch.calls).toBe(2)
  })
  it('serves stale data offline and throws offline without a cache', async () => {
    let now = 1000
    const http = new CachedHttp({ fetch: fetchOk({ b: 2 }), cache: db, now: () => now, spacing: {} })
    await http.json('https://openlibrary.org/y', { ttlMs: 10 })
    now += 1000
    const offline = new CachedHttp({ fetch: (async () => { throw new TypeError('fetch failed') }) as FetchLike, cache: db, now: () => now, spacing: {} })
    expect(await offline.json('https://openlibrary.org/y', { ttlMs: 10 })).toEqual({ data: { b: 2 }, stale: true, fromCache: true })
    await expect(offline.json('https://openlibrary.org/z', { ttlMs: 10 })).rejects.toMatchObject({ offline: true })
  })
  it('keeps API keys out of cache keys', async () => {
    const http = new CachedHttp({ fetch: fetchOk({}), cache: db, spacing: {} })
    await http.json('https://api.nytimes.com/list?api-key=SECRET', { ttlMs: 1000, cacheKey: 'nyt:list' })
    const rows = db.db.prepare('SELECT key FROM lookup_cache').all() as { key: string }[]
    expect(rows.map((r) => r.key).join(' ')).not.toContain('SECRET')
  })
})

describe('Claude re-rank application', () => {
  it('puts Claude’s picks first with its reasons and keeps the rest', () => {
    const recs = ['a', 'b', 'c'].map((k) => ({ key: k, title: k, author: 'x', score: 1, category: 'author', reason: `r-${k}`, reasons: [`r-${k}`], sources: ['s'] }) as Recommendation)
    const out = applyRerank(recs, [{ key: 'c', reason: 'Because you have 3 books by X.' }, { key: 'zzz', reason: 'ignored' }])
    expect(out.map((r) => r.key)).toEqual(['c', 'a', 'b'])
    expect(out[0].reason).toBe('Because you have 3 books by X.')
    expect(out[0].sources).toContain('claude-rerank')
  })
})

describe('legacy integrations are preserved', () => {
  const legacy = readFileSync(new URL('../legacy/Bookroom.html', import.meta.url), 'utf8')
  it('keeps every publisher and author page from the editorial list', () => {
    const legacyUrls = [...legacy.matchAll(/source: "(https:[^"]+)"/g)].map((m) => m[1])
    expect(legacyUrls.length).toBe(12)
    expect(STARTER_DISCOVER.map((b) => b.source)).toEqual(legacyUrls)
  })
  it('keeps the full Danielle Steel checklist with ISBNs and ASINs', () => {
    expect(STARTER_WANTED).toHaveLength(23)
    expect(STARTER_CHECKED).toHaveLength(35)
    expect(STARTER_WANTED.every((b) => /^\d{13}$/.test(String(b.isbn)) && /^[A-Z0-9]{10}$/.test(String(b.asin)))).toBe(true)
  })
  it('builds the same store and Goodreads links as the old app', () => {
    const asin = (isbn: string) => STARTER_WANTED.find((w) => w.isbn === isbn)?.asin as string | undefined
    const links = storeLinks({ title: 'Upside Down', author: 'Danielle Steel', isbn: '9780593793626' }, asin)
    expect(links.Amazon).toBe('https://www.amazon.com/dp/0593793625')
    expect(links['Barnes & Noble']).toBe('https://www.barnesandnoble.com/s/9780593793626')
    expect(links.Walmart).toBe('https://www.walmart.com/search?q=9780593793626')
    expect(storeLinks({ title: 'X', author: 'Y', goodreadsId: '123' }).Goodreads).toBe('https://www.goodreads.com/book/show/123')
    expect(storeLinks({ title: 'X', author: 'Y' }).Goodreads).toBe('https://www.goodreads.com/search?q=X%20Y')
    expect(storeLinks({ title: 'X', author: 'Y' }).Amazon).toBe('https://www.amazon.com/s?i=stripbooks&k=X%20Y')
  })
  it('offers the bundled lists as an offline recommendation source with their links', async () => {
    const out = await bundledLists.collect({} as never)
    expect(out).toHaveLength(12 + 23 + 35)
    expect(out.filter((c) => c.source).length).toBe(12)
  })
})
