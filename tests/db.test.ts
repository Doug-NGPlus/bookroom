import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryDb } from '../src/main/db'
import { parseBookroomFile, parseGoodreadsCsv } from '@shared/records'

let db: LibraryDb
beforeEach(() => {
  db = new LibraryDb(':memory:')
})
afterEach(() => db.close())

const spy = { title: 'Spy', author: 'Danielle Steel', status: 'owned' as const, isbn: '9780593168189' }

describe('LibraryDb books', () => {
  it('commits, dedupes and reports counts', () => {
    const first = db.commit([spy, { title: 'Royal', author: 'Danielle Steel', status: 'wishlist' }])
    expect(first).toMatchObject({ added: 2, updated: 0, unchanged: 0 })
    expect(first.ids).toHaveLength(2)
    const again = db.commit([{ ...spy, isbn: '0593168186' }])
    expect(again).toMatchObject({ added: 0, updated: 0, unchanged: 1 })
    expect(db.allBooks()).toHaveLength(2)
  })

  it('stamps addedAt/updatedAt and keeps legacy ids', () => {
    db.commit([{ ...spy, id: 'legacy-1' }])
    const [book] = db.allBooks()
    expect(book.id).toBe('legacy-1')
    expect(book.addedAt).toMatch(/^\d{4}-/)
  })

  it('updates and removes records', () => {
    const { ids } = db.commit([spy])
    const updated = db.update(ids[0], { rating: 5, notes: 'Signed copy' })
    expect(updated).toMatchObject({ rating: 5, notes: 'Signed copy', title: 'Spy' })
    const token = db.remove(ids[0])
    expect(db.allBooks()).toHaveLength(0)
    db.undo(token)
    expect(db.getBook(ids[0])).toMatchObject({ rating: 5 })
  })

  it('undoes an add by deleting and an update by restoring', () => {
    const add = db.commit([spy])
    const id = add.ids[0]
    const change = db.commit([{ ...spy, year: '2019', subjects: ['Espionage'] }])
    expect(db.getBook(id)?.year).toBe('2019')
    db.undo(change.undo)
    expect(db.getBook(id)?.year).toBeUndefined()
    db.undo(add.undo)
    expect(db.getBook(id)).toBeNull()
  })

  it('rejects untitled books atomically', () => {
    expect(() => db.commit([spy, { title: '   ', author: 'x', status: 'owned' }])).toThrow(/title/)
    expect(db.allBooks()).toHaveLength(0)
  })

  it('persists to a file across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bookroom-'))
    try {
      const path = join(dir, 'library.db')
      const a = new LibraryDb(path)
      a.commit([spy])
      a.setSetting('scanner', { maxGapMs: 30 })
      a.close()
      const b = new LibraryDb(path)
      expect(b.allBooks()[0].title).toBe('Spy')
      expect(b.getSetting('scanner')).toEqual({ maxGapMs: 30 })
      b.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('LibraryDb placement', () => {
  const den1 = { section: 'Den', shelf: 'Shelf 1' }
  const den2 = { section: 'Den', shelf: 'Shelf 2' }

  it('places books and registers shelves in order', () => {
    const r = db.place(spy, den1)
    expect(r.ok && r.added).toBe(1)
    db.place({ title: 'Royal', author: 'Danielle Steel', status: 'owned' }, den2)
    expect(db.shelves().map((s) => s.shelf)).toEqual(['Shelf 1', 'Shelf 2'])
  })

  it('asks before moving a copy, then moves it, and can undo', () => {
    db.place(spy, den1)
    const conflict = db.place(spy, den2)
    expect(conflict).toEqual({ ok: false, needsChoice: true, conflicts: [den1] })
    const moved = db.place(spy, den2, { mode: 'move', from: den1 })
    expect(moved.ok).toBe(true)
    expect(db.allBooks()[0].locations).toEqual([den2])
    db.undo(moved.undo!)
    expect(db.allBooks()[0].locations).toEqual([den1])
  })

  it('treats a re-scan on the same shelf as already there', () => {
    db.place(spy, den1)
    const again = db.place(spy, den1)
    expect(again).toMatchObject({ ok: true, sameShelf: true, added: 0, updated: 0 })
  })
})

describe('LibraryDb shelves', () => {
  beforeEach(() => {
    db.registerShelves([
      { section: 'Living room', shelf: 'Shelf 10' },
      { section: 'Living room', shelf: 'Shelf 2' },
      { section: 'Bedroom', shelf: 'Top' }
    ])
  })

  it('orders new sections and shelves naturally', () => {
    expect(db.shelves().map((s) => `${s.section}/${s.shelf}`)).toEqual(['Bedroom/Top', 'Living room/Shelf 2', 'Living room/Shelf 10'])
  })

  it('reorders sections and shelves', () => {
    db.moveSection('Living room', -1)
    expect(db.shelves()[0].section).toBe('Living room')
    db.moveShelf({ section: 'Living room', shelf: 'Shelf 10' }, -1)
    expect(db.shelves().map((s) => s.shelf).slice(0, 2)).toEqual(['Shelf 10', 'Shelf 2'])
  })

  it('renames a shelf and updates books on it', () => {
    db.place(spy, { section: 'Bedroom', shelf: 'Top' })
    db.renameShelf({ section: 'Bedroom', shelf: 'Top' }, 'Upper')
    expect(db.allBooks()[0].locations).toEqual([{ section: 'Bedroom', shelf: 'Upper' }])
    expect(db.shelves().some((s) => s.shelf === 'Upper')).toBe(true)
    expect(db.shelves().some((s) => s.shelf === 'Top')).toBe(false)
  })

  it('renames a section, merging into an existing one', () => {
    db.place(spy, { section: 'Bedroom', shelf: 'Top' })
    db.renameSection('Bedroom', 'living ROOM')
    expect(db.allBooks()[0].locations).toEqual([{ section: 'Living room', shelf: 'Top' }])
    expect(new Set(db.shelves().map((s) => s.section))).toEqual(new Set(['Living room']))
  })

  it('removes a shelf and unplaces its books', () => {
    db.place(spy, { section: 'Bedroom', shelf: 'Top' })
    expect(db.removeShelf({ section: 'Bedroom', shelf: 'Top' })).toBe(1)
    expect(db.allBooks()[0].locations).toEqual([])
    expect(db.shelves()).toHaveLength(2)
  })
})

describe('LibraryDb import and backup', () => {
  it('imports a legacy backup with books and empty shelves, then round-trips it', () => {
    const legacy = JSON.stringify({
      app: 'Bookroom',
      version: 2,
      books: [
        { id: 'x1', ...spy, locations: [{ section: 'Den', shelf: 'Shelf 1' }] },
        { id: 'x2', title: 'Royal', author: 'Danielle Steel', status: 'wishlist' }
      ],
      locations: [{ section: 'Den', shelf: 'Shelf 3' }]
    })
    const parsed = parseBookroomFile(legacy)
    const result = db.commit(parsed.books, parsed.locations)
    expect(result).toMatchObject({ added: 2, newShelves: 2 })
    const backup = db.exportBackup()
    expect(backup).toMatchObject({ app: 'Bookroom', version: 2 })
    const other = new LibraryDb(':memory:')
    const restored = parseBookroomFile(JSON.stringify(backup))
    other.commit(restored.books, restored.locations)
    expect(other.allBooks().map((b) => b.id)).toEqual(['x1', 'x2'])
    expect(other.shelves()).toHaveLength(2)
    other.close()
  })

  it('imports Goodreads CSV rows', () => {
    const csv = 'Book Id,Title,Author,ISBN13,Exclusive Shelf,Owned Copies\n1,Spy,Danielle Steel,"=""9780593168189""",read,1\n'
    const result = db.commit(parseGoodreadsCsv(csv).books)
    expect(result.added).toBe(1)
    expect(db.allBooks()[0]).toMatchObject({ status: 'owned', isbn: '9780593168189', goodreadsId: '1' })
  })
})

describe('LibraryDb caches', () => {
  it('stores lookup results and covers', () => {
    db.setCached('isbn:1', { title: 'x' }, 5)
    expect(db.getCached('isbn:1')).toEqual({ data: { title: 'x' }, fetchedAt: 5 })
    db.setCover('https://c/1', 'image/jpeg', new Uint8Array([1, 2, 3]), 7)
    const cover = db.getCover('https://c/1')
    expect(cover?.mime).toBe('image/jpeg')
    expect([...(cover?.bytes ?? [])]).toEqual([1, 2, 3])
  })
})
