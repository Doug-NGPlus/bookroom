import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CoverService } from '../src/main/covers'
import { LibraryDb } from '../src/main/db'

let db: LibraryDb
let dir: string
let covers: CoverService

beforeEach(() => {
  db = new LibraryDb(':memory:')
  dir = mkdtempSync(join(tmpdir(), 'bookroom-covers-'))
  covers = new CoverService({
    db,
    dir,
    // A real-looking cover: 300×450 JPEG bytes.
    fetch: async () => new Response(new Uint8Array(20_000), { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    decode: () => ({ width: 300, height: 450, jpeg: (w) => Buffer.from(`jpeg-${w}`) }),
    emit: () => {}
  })
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

async function bookWithCover() {
  const { ids } = db.commit([{ title: 'Spy', author: 'Danielle Steel', status: 'owned', coverId: 9181150 }])
  const book = db.getBook(ids[0])!
  expect(await covers.fetchCover(book)).toBe(true)
  return book
}

describe('covers when books are removed', () => {
  it('removing a book deletes its cover record and files, and the counts drop', async () => {
    const book = await bookWithCover()
    expect(covers.status().found).toBe(1)
    const token = db.remove(book.id)
    covers.discard(book.id)
    expect(db.coverRow(book.id)).toBeNull()
    expect(covers.readFile(book.id, 'thumb')).toBeNull()
    expect(covers.status().found).toBe(0)
    expect(token.entries[0].cover).toMatchObject({ status: 'ok', width: 300, height: 450 })
  })

  it('undo restores the book, its cover record and its files', async () => {
    const book = await bookWithCover()
    const version = db.coverRow(book.id)!.version
    const token = db.remove(book.id)
    covers.discard(book.id)
    db.undo(token)
    expect(covers.restore(book.id)).toBe(true)
    expect(db.getBook(book.id)?.title).toBe('Spy')
    expect(db.coverRow(book.id)).toMatchObject({ status: 'ok', version })
    expect(covers.readFile(book.id, 'thumb')?.toString()).toBe('jpeg-360')
    expect(db.snapshot().covers[book.id]).toEqual({ v: version, w: 300, h: 450 })
  })

  it('reports when the trashed files are gone so the cover can be fetched again', async () => {
    const book = await bookWithCover()
    db.remove(book.id)
    covers.discard(book.id)
    covers.purgeTrash(0, Date.now() + 1000)
    expect(covers.restore(book.id)).toBe(false)
  })

  it('undoing an added book removes the cover fetched for it', async () => {
    const result = db.commit([{ title: 'Royal', author: 'Danielle Steel', status: 'owned', coverId: 123 }])
    await covers.fetchCover(db.getBook(result.ids[0])!)
    db.undo(result.undo)
    covers.discard(result.ids[0])
    expect(db.coverRow(result.ids[0])).toBeNull()
    expect(covers.readFile(result.ids[0], 'large')).toBeNull()
  })
})
