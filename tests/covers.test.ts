import { describe, expect, it } from 'vitest'
import { coverCandidates, coverKey, isAllowedCoverUrl, isPlaceholderImage, localCoverUrl, upgradeGoogleCover } from '@shared/covers'

const GOOGLE = 'http://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1&edge=curl&source=gbs_api'

describe('coverCandidates', () => {
  it('prefers large Open Library covers, then ISBN, then smaller fallbacks', () => {
    expect(coverCandidates({ coverId: 9181150, isbn: '0593168186' })).toEqual([
      'https://covers.openlibrary.org/b/id/9181150-L.jpg?default=false',
      'https://covers.openlibrary.org/b/isbn/9780593168189-L.jpg?default=false',
      'https://covers.openlibrary.org/b/id/9181150-M.jpg?default=false'
    ])
  })
  it('upgrades Google thumbnails to high zoom without the page curl', () => {
    const list = coverCandidates({ coverUrl: GOOGLE })
    expect(list[0]).toContain('zoom=3')
    expect(list[1]).toContain('zoom=2')
    expect(list[list.length - 1]).toContain('zoom=1')
    expect(list.every((u) => u.startsWith('https://') && !u.includes('edge='))).toBe(true)
  })
  it('ignores untrusted hosts and bad cover ids', () => {
    expect(coverCandidates({ coverUrl: 'https://evil.example/x.jpg', coverId: 'abc' })).toEqual([])
    expect(coverCandidates({})).toEqual([])
  })
})

describe('upgradeGoogleCover', () => {
  it('sets zoom and keeps the volume id', () => {
    const url = upgradeGoogleCover(GOOGLE, 2)
    expect(url).toMatch(/^https:\/\/books\.google\.com\/books\/content\?id=abc/)
    expect(new URL(url).searchParams.get('zoom')).toBe('2')
  })
})

describe('isPlaceholderImage', () => {
  it('rejects Open Library’s 1×1 pixel and tiny images', () => {
    expect(isPlaceholderImage({ width: 1, height: 1, bytes: 43 })).toBe(true)
    expect(isPlaceholderImage({ width: 300, height: 450, bytes: 600 })).toBe(true)
    expect(isPlaceholderImage({ width: 30, height: 45, bytes: 5000 })).toBe(true)
  })
  it('rejects shapes that are not book covers', () => {
    expect(isPlaceholderImage({ width: 400, height: 200, bytes: 20000 })).toBe(true)
    expect(isPlaceholderImage({ width: 100, height: 400, bytes: 20000 })).toBe(true)
  })
  it('accepts real covers', () => {
    expect(isPlaceholderImage({ width: 318, height: 500, bytes: 48000 })).toBe(false)
    expect(isPlaceholderImage({ width: 128, height: 192, bytes: 9000 })).toBe(false)
  })
})

describe('helpers', () => {
  it('changes the cover key when cover inputs change', () => {
    expect(coverKey({ coverId: 1, isbn: '0593168186' })).toBe(coverKey({ coverId: 1, isbn: '9780593168189' }))
    expect(coverKey({ coverId: 1 })).not.toBe(coverKey({ coverId: 2 }))
  })
  it('allows only known https cover hosts', () => {
    expect(isAllowedCoverUrl('https://covers.openlibrary.org/b/id/1-L.jpg')).toBe(true)
    expect(isAllowedCoverUrl('https://ia800.us.archive.org/x.jpg')).toBe(true)
    expect(isAllowedCoverUrl('http://covers.openlibrary.org/b/id/1-L.jpg')).toBe(false)
    expect(isAllowedCoverUrl('file:///C:/x.jpg')).toBe(false)
  })
  it('builds cache-busting local URLs', () => {
    expect(localCoverUrl('a b', 'thumb', 3)).toBe('bookroom-cover://book/a%20b/thumb?v=3')
  })
})
