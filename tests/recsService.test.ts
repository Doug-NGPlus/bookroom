import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryDb } from '../src/main/db'
import { CachedHttp } from '../src/main/http'
import type { FetchLike } from '../src/main/lookup'
import { RecommendationService, type KeyStore } from '../src/main/recs/service'
import { bundledLists, nytBestsellers, type KeyName } from '../src/main/recs/sources'

class MemoryKeys implements KeyStore {
  private map = new Map<KeyName, string>()
  get(name: KeyName) {
    return this.map.get(name) ?? null
  }
  has(name: KeyName) {
    return this.map.has(name)
  }
  set(name: KeyName, value: string | null) {
    if (value) this.map.set(name, value)
    else this.map.delete(name)
  }
}

let db: LibraryDb
let service: RecommendationService
const offlineFetch = (async () => {
  throw new TypeError('fetch failed')
}) as FetchLike

beforeEach(() => {
  db = new LibraryDb(':memory:')
  const http = new CachedHttp({ fetch: offlineFetch, cache: db, spacing: {} })
  service = new RecommendationService(db, http, new MemoryKeys(), () => {}, [bundledLists, nytBestsellers])
})
afterEach(() => db.close())

describe('RecommendationService', () => {
  it('keeps key-based sources off by default and switches them with the key', () => {
    const status = () => Object.fromEntries(service.sourceStatus().map((s) => [s.id, s.enabled]))
    expect(status()).toMatchObject({ 'bundled-lists': true, 'nyt-bestsellers': false, 'claude-rerank': false })
    service.setKey('nyt', 'abc')
    service.setKey('anthropic', 'sk-test')
    expect(status()).toMatchObject({ 'nyt-bestsellers': true, 'claude-rerank': true })
    service.setKey('nyt', null)
    expect(status()['nyt-bestsellers']).toBe(false)
  })

  it('refreshes from the whole library offline and ranks against the current library', async () => {
    db.commit([
      { title: 'Spy', author: 'Danielle Steel', status: 'owned', subjects: ['World War II'] },
      { title: 'Royal', author: 'Danielle Steel', status: 'owned' }
    ])
    await service.refresh()
    const before = service.state()
    expect(before.items.length).toBeGreaterThan(0)
    expect(before.items.every((r) => !/scan/i.test(r.reason))).toBe(true)
    const pick = before.items[0]
    // A book added later (however it was added) drops out without another refresh.
    db.commit([{ title: pick.title, author: pick.author, status: 'wishlist' }])
    expect(service.state().items.map((r) => r.key)).not.toContain(pick.key)
  })

  it('hides “not interested” picks and can restore them', async () => {
    db.commit([{ title: 'Spy', author: 'Danielle Steel', status: 'owned' }])
    await service.refresh()
    const pick = service.state().items[0]
    service.hide(pick)
    expect(service.state().items.map((r) => r.key)).not.toContain(pick.key)
    expect(service.state().hidden.map((h) => h.key)).toContain(pick.key)
    service.unhide(pick.key)
    expect(service.state().items.map((r) => r.key)).toContain(pick.key)
  })
})
