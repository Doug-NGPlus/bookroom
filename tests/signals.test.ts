import { describe, expect, it } from 'vitest'
import { isoDate, merge, parseGoodreadsCsv, readStatusOf } from '@shared/records'

const CSV = [
  'Book Id,Title,Author,My Rating,Date Read,Bookshelves,Exclusive Shelf,Owned Copies',
  '1,Spy,Danielle Steel,5,2021/03/14,"favorites, owned",read,1',
  '2,Royal,Danielle Steel,0,,,currently-reading,0',
  '3,Blue,Danielle Steel,0,,,to-read,0'
].join('\n')

describe('Goodreads reader signals', () => {
  const [spy, royal, blue] = parseGoodreadsCsv(CSV).books
  it('maps the exclusive shelf to a reading status separate from ownership', () => {
    expect([spy.status, spy.readStatus]).toEqual(['owned', 'read'])
    expect([royal.status, royal.readStatus]).toEqual(['reading', 'reading'])
    expect([blue.status, blue.readStatus]).toEqual(['wishlist', 'unread'])
  })
  it('imports the date read, rating and a favourites shelf', () => {
    expect(spy).toMatchObject({ dateRead: '2021-03-14', rating: 5, favorite: true })
    expect(royal.favorite).toBeUndefined()
  })
})

describe('reading status helpers', () => {
  it('falls back to the legacy combined status', () => {
    expect(readStatusOf({ status: 'read' })).toBe('read')
    expect(readStatusOf({ status: 'owned' })).toBe('unread')
    expect(readStatusOf({ status: 'owned', readStatus: 'reading' })).toBe('reading')
  })
  it('normalises Goodreads dates', () => {
    expect(isoDate('2021/3/4')).toBe('2021-03-04')
    expect(isoDate('')).toBe('')
  })
  it('merging never moves reading progress backwards and keeps favourites', () => {
    const existing = [{ title: 'Spy', author: 'Danielle Steel', status: 'owned' as const, readStatus: 'read' as const, favorite: true }]
    const result = merge(existing, [{ title: 'Spy', author: 'Danielle Steel', status: 'owned', readStatus: 'unread', favorite: false }])
    expect(result.books[0]).toMatchObject({ readStatus: 'read', favorite: true })
    const upgraded = merge([{ title: 'Royal', author: 'Danielle Steel', status: 'owned' }], [{ title: 'Royal', author: 'Danielle Steel', status: 'owned', readStatus: 'reading' }])
    expect(upgraded.books[0].readStatus).toBe('reading')
  })
})
