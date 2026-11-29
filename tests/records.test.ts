import { describe, expect, it } from 'vitest'
import {
  csvRows,
  incrementName,
  makeBackup,
  merge,
  nextName,
  parseBookroomFile,
  parseGoodreadsCsv,
  place,
  sameEdition,
  storeLinks
} from '@shared/records'
import { localRecommendations } from '@shared/recommend'
import type { Book } from '@shared/types'

const shelf = (section: string, s: string) => ({ section, shelf: s })

describe('merge', () => {
  it('adds new records and normalises ISBN-10 to ISBN-13', () => {
    const result = merge([], [{ title: 'A', author: 'X', status: 'owned', isbn: '0306406152' }])
    expect(result.added).toBe(1)
    expect(result.books[0].isbn).toBe('9780306406157')
  })
  it('matches by ISBN and fills empty fields without overwriting', () => {
    const existing: Book[] = [{ id: '1', title: 'Dune', author: 'Frank Herbert', status: 'wishlist', isbn: '9780306406157' }]
    const result = merge(existing, [{ title: 'Dune (Deluxe)', author: '', status: 'owned', isbn: '9780306406157', year: '1965' }])
    expect(result.added).toBe(0)
    expect(result.updated).toBe(1)
    expect(result.books[0]).toMatchObject({ id: '1', title: 'Dune', status: 'owned', year: '1965' })
  })
  it('never downgrades status', () => {
    const existing: Book[] = [{ title: 'Dune', author: 'Frank Herbert', status: 'owned' }]
    const result = merge(existing, [{ title: 'Dune', author: 'Frank Herbert', status: 'wishlist' }])
    expect(result.books[0].status).toBe('owned')
  })
  it('matches title+author across "Last, First" name order', () => {
    const existing: Book[] = [{ title: 'Palazzo', author: 'Danielle Steel', status: 'owned' }]
    const result = merge(existing, [{ title: 'Palazzo: A Novel', author: 'Steel, Danielle', status: 'read' }])
    expect(result.added).toBe(0)
  })
  it('keeps distinct editions with different ISBNs apart', () => {
    const existing: Book[] = [{ title: 'Spy', author: 'Danielle Steel', status: 'owned', isbn: '9780593168189' }]
    const result = merge(existing, [{ title: 'Spy', author: 'Danielle Steel', status: 'owned', isbn: '9780306406157' }])
    expect(result.added).toBe(1)
  })
  it('does not treat a wished-for edition as the owned, unscanned copy', () => {
    const existing: Book[] = [{ title: 'Spy', author: 'Danielle Steel', status: 'owned' }]
    const result = merge(existing, [{ title: 'Spy', author: 'Danielle Steel', status: 'wishlist', isbn: '9780593168189' }])
    expect(result.added).toBe(1)
  })
  it('unions subjects and Goodreads shelves', () => {
    const existing: Book[] = [{ title: 'A', author: 'B', status: 'read', subjects: ['x'] }]
    const result = merge(existing, [{ title: 'A', author: 'B', status: 'read', subjects: ['x', 'y'] }])
    expect(result.books[0].subjects).toEqual(['x', 'y'])
  })
  it('reports unchanged records', () => {
    const existing: Book[] = [{ title: 'A', author: 'B', status: 'read' }]
    const result = merge(existing, [{ title: 'A', author: 'B', status: 'read' }])
    expect(result).toMatchObject({ added: 0, updated: 0 })
  })
})

describe('place', () => {
  const book: Book = { id: '1', title: 'Royal', author: 'Danielle Steel', status: 'owned', isbn: '9780306406157' }
  it('places a new book on a shelf', () => {
    const r = place([], { ...book, id: undefined }, shelf('Living room', 'Shelf 1'))
    expect(r.needsChoice).toBe(false)
    if (!r.needsChoice) expect(r.books[r.index].locations).toEqual([shelf('Living room', 'Shelf 1')])
  })
  it('detects the same shelf', () => {
    const r = place([{ ...book, locations: [shelf('A', '1')] }], book, shelf('a', '1'))
    expect(r.needsChoice === false && r.sameShelf).toBe(true)
  })
  it('asks to move or copy when the edition lives elsewhere', () => {
    const books = [{ ...book, locations: [shelf('A', '1')] }]
    const r = place(books, book, shelf('B', '2'))
    expect(r).toEqual({ needsChoice: true, conflicts: [shelf('A', '1')] })
    const moved = place(books, book, shelf('B', '2'), { mode: 'move', from: shelf('A', '1') })
    if (!moved.needsChoice) expect(moved.books[0].locations).toEqual([shelf('B', '2')])
    const copied = place(books, book, shelf('B', '2'), { mode: 'copy' })
    if (!copied.needsChoice) expect(copied.books[0].locations).toEqual([shelf('A', '1'), shelf('B', '2')])
  })
  it('marks a wishlist book as owned when placed', () => {
    const r = place([{ ...book, status: 'wishlist' }], book, shelf('A', '1'))
    if (!r.needsChoice) expect(r.books[0].status).toBe('owned')
  })
  it('requires a location', () => {
    expect(() => place([], book, shelf('', ''))).toThrow()
  })
})

describe('shelf names', () => {
  it('increments numbered names', () => {
    expect(incrementName('Shelf 9')).toBe('Shelf 10')
    expect(incrementName('Shelf 09')).toBe('Shelf 10')
    expect(incrementName('Top')).toBe('')
  })
  it('suggests the next known or new name', () => {
    expect(nextName('Top', ['Top', 'Middle'], 'Shelf')).toBe('Middle')
    expect(nextName('Middle', ['Top', 'Middle'], 'Shelf')).toBe('Shelf 3')
  })
})

describe('sameEdition', () => {
  it('compares ISBNs when both have one', () => {
    expect(sameEdition({ title: 'A', author: 'B', isbn: '0306406152' }, { title: 'Z', author: 'Q', isbn: '9780306406157' })).toBe(true)
  })
})

describe('csvRows', () => {
  it('handles quotes, escaped quotes, commas and CRLF', () => {
    expect(csvRows('a,"b,c","d ""e"""\r\n1,2,3')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['1', '2', '3']
    ])
  })
  it('throws on an unterminated quote', () => {
    expect(() => csvRows('a,"b')).toThrow(/quoted/)
  })
})

const GOODREADS = [
  String.fromCharCode(0xfeff) + 'Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies',
  '1,"Spy","Danielle Steel","Steel, Danielle",,"=""0593168186""","=""9780593168189""",4,3.9,Delacorte,Hardcover,320,2019,2019,,2020/01/01,owned,owned (#1),read,,,,1,0',
  '2,"Royal","Danielle Steel","Steel, Danielle",,"=""""","=""""",0,3.9,,,,,,,2020/01/01,,,to-read,,,,0,0',
  '3,"Blue","Danielle Steel","Steel, Danielle",,,,0,,,,,,,,,"wishlist",,to-read,,,,0,0',
  '4,"Winners","Danielle Steel","Steel, Danielle",,,,5,,,,,,,,,,,read,,,,1,0',
  '5,"Now","Someone","",,,,0,,,,,,,,,,,currently-reading,,,,0,2',
  '6,"","Nobody",,,,,0,,,,,,,,,,,read,,,,0,0',
  ''
].join('\n')

describe('parseGoodreadsCsv', () => {
  const parsed = parseGoodreadsCsv(GOODREADS)
  it('reads books and skips rows without titles', () => {
    expect(parsed.books.map((b) => b.title)).toEqual(['Spy', 'Royal', 'Blue', 'Winners', 'Now'])
    expect(parsed.skipped).toBe(1)
  })
  it('maps statuses like the legacy app', () => {
    expect(parsed.books.map((b) => b.status)).toEqual(['owned', 'wishlist', 'wishlist', 'read', 'owned'])
  })
  it('unwraps Excel-style ISBNs and keeps ratings, pages and publisher', () => {
    expect(parsed.books[0]).toMatchObject({ isbn: '9780593168189', rating: 4, pages: 320, publisher: 'Delacorte', goodreadsId: '1' })
    expect(parsed.books[1].isbn).toBe('')
  })
  it('requires Title and Author headers', () => {
    expect(() => parseGoodreadsCsv('Name,Writer\nA,B')).toThrow(/Title/)
  })
})

describe('parseBookroomFile', () => {
  const books: Book[] = [
    { id: 'a', title: 'Spy', author: 'Danielle Steel', status: 'owned', isbn: '9780593168189', locations: [shelf('Den', 'Shelf 1')] },
    { id: 'b', title: 'Royal', author: 'Danielle Steel', status: 'wishlist' }
  ]
  it('reads a legacy v2 backup with empty shelves', () => {
    const file = JSON.stringify({ app: 'Bookroom', version: 2, exportedAt: 'x', books, locations: [shelf('Den', 'Shelf 2')] })
    const parsed = parseBookroomFile(file)
    expect(parsed.kind).toBe('backup')
    expect(parsed.books).toHaveLength(2)
    expect(parsed.locations).toEqual([shelf('Den', 'Shelf 2'), shelf('Den', 'Shelf 1')])
  })
  it('reads a v1 backup without locations', () => {
    const parsed = parseBookroomFile(JSON.stringify({ app: 'Bookroom', version: 1, books }))
    expect(parsed.books).toHaveLength(2)
  })
  it('round-trips makeBackup output', () => {
    const backup = makeBackup(books, [shelf('Den', 'Shelf 1')], new Date('2026-01-01'))
    expect(parseBookroomFile(JSON.stringify(backup)).books).toEqual(books)
  })
  it('reads a raw localStorage dump from the old app', () => {
    const dump = {
      'bookroom.collection.v1': JSON.stringify(books),
      'bookroom.inventory.v1': JSON.stringify({ locations: [shelf('Hall', 'Top')], active: shelf('Hall', 'Top') }),
      'bookroom.scan-sound.v1': 'true'
    }
    const parsed = parseBookroomFile(JSON.stringify(dump))
    expect(parsed.kind).toBe('legacy-storage')
    expect(parsed.books).toHaveLength(2)
    expect(parsed.locations).toContainEqual(shelf('Hall', 'Top'))
  })
  it('reads the bare collection array', () => {
    expect(parseBookroomFile(JSON.stringify(books)).kind).toBe('legacy-array')
  })
  it('skips unusable records, repairs statuses and drops unsafe keys', () => {
    const file = JSON.stringify({
      app: 'Bookroom',
      version: 2,
      books: [{ title: '' }, { title: 'Ok', status: 'weird', isbn: 'nope', rating: 9, extra: { nested: 1 } }, JSON.parse('{"title":"P","__proto__":{"x":1}}')]
    })
    const parsed = parseBookroomFile(file)
    expect(parsed.skipped).toBe(1)
    expect(parsed.books[0]).toEqual({ title: 'Ok', author: '', status: 'other' })
    expect(parsed.warnings[0]).toMatch(/1 record/)
    expect(Object.getPrototypeOf(parsed.books[1])).toBe(Object.prototype)
  })
  it('rejects non-Bookroom JSON and invalid JSON', () => {
    expect(() => parseBookroomFile('{"hello":1}')).toThrow(/not a Bookroom/)
    expect(() => parseBookroomFile('nope')).toThrow(/valid JSON/)
    expect(() => parseBookroomFile('{"app":"Bookroom","version":9,"books":[]}')).toThrow(/unsupported/)
  })
})

describe('storeLinks', () => {
  it('prefers ISBN and Goodreads ids', () => {
    const links = storeLinks({ title: 'Spy', author: 'Danielle Steel', isbn: '9780593168189', goodreadsId: '42' })
    expect(links.Goodreads).toBe('https://www.goodreads.com/book/show/42')
    expect(links.Walmart).toContain('9780593168189')
  })
})

describe('localRecommendations', () => {
  it('suggests unowned books sharing subjects, skipping owned ones', () => {
    const library: Book[] = [
      { title: 'Spy', author: 'Danielle Steel', status: 'owned', rating: 5, subjects: ['Historical fiction', 'World War II'] }
    ]
    const recs = localRecommendations(library)
    expect(recs.length).toBeGreaterThan(0)
    expect(recs.some((r) => r.title === 'Spy')).toBe(false)
    expect(recs.find((r) => r.title === 'The Nightingale')?.reason).toMatch(/Shares/)
  })
  it('returns nothing for an empty library', () => {
    expect(localRecommendations([])).toEqual([])
  })
})
