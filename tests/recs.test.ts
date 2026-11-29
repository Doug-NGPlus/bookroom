import { describe, expect, it } from 'vitest'
import {
  authorChecklist,
  buildProfile,
  isForeignScript,
  isOmnibus,
  LibraryIndex,
  matchTitle,
  mergeCandidates,
  rankRecommendations,
  recKey,
  scoreCandidate,
  type Candidate
} from '@shared/recs'
import type { Book } from '@shared/types'

const book = (title: string, author: string, extra: Partial<Book> = {}): Book => ({ title, author, status: 'owned', ...extra })
const cand = (title: string, author: string, extra: Partial<Candidate> = {}): Candidate => ({ title, author, sources: ['test'], ...extra })

describe('matchTitle', () => {
  it('ignores series tags, subtitles, articles and edition words', () => {
    expect(matchTitle('Outlander (Outlander, #1)')).toBe('outlander')
    expect(matchTitle('The Nightingale: A Novel')).toBe('nightingale')
    expect(matchTitle('Spy [Large Print Edition]')).toBe('spy')
    expect(matchTitle('The Apartment - Deluxe Edition')).toBe('apartment')
    expect(matchTitle('Pride & Prejudice')).toBe(matchTitle('Pride and Prejudice'))
    expect(matchTitle('Café Society')).toBe('cafe society')
  })
})

describe('isOmnibus / isForeignScript', () => {
  it('spots box sets and omnibus editions', () => {
    for (const t of ['Outlander Boxed Set', 'The Hunger Games Trilogy Set', 'Books 1-3', 'Jack Reacher Novels 4 to 6', '3 Books in 1', 'Three-Book Collection', 'The Complete Series'])
      expect(isOmnibus(t), t).toBe(true)
    for (const t of ['The Gown', 'Five Days at Memorial', 'Book Lovers']) expect(isOmnibus(t), t).toBe(false)
  })
  it('flags titles in another script', () => {
    expect(isForeignScript('間諜')).toBe(true)
    expect(isForeignScript('Шпион')).toBe(true)
    expect(isForeignScript('Tödliche Liebe')).toBe(false)
  })
})

describe('LibraryIndex', () => {
  const lib = new LibraryIndex([
    book('Spy', 'Danielle Steel', { isbn: '9780593168189' }),
    book('Outlander', 'Diana Gabaldon', { workKey: '/works/OL123W' }),
    book('Harry Potter and the Philosopher’s Stone', 'J.K. Rowling')
  ])
  it('matches by ISBN (10 or 13), work id, and normalised title + author', () => {
    expect(lib.has(cand('Something else', 'X', { isbn: '0593168186' }))).toBe(true)
    expect(lib.has(cand('Outlander: 25th anniversary', 'Someone', { workKey: 'OL123W' }))).toBe(true)
    expect(lib.has(cand('Spy: A Novel', 'Steel, Danielle'))).toBe(true)
    expect(lib.has(cand('Outlander (Outlander, #1)', 'Diana Gabaldon'))).toBe(true)
  })
  it('tolerates differently written author names with the same surname', () => {
    expect(lib.has(cand('Harry Potter and the Philosopher’s Stone', 'Joanne Rowling'))).toBe(true)
  })
  it('does not confuse different books', () => {
    expect(lib.has(cand('Royal', 'Danielle Steel'))).toBe(false)
    expect(lib.has(cand('Spy', 'Ian Fleming'))).toBe(false)
  })
  it('treats hidden keys as known', () => {
    const hidden = new LibraryIndex([], [recKey(cand('Royal', 'Danielle Steel'))])
    expect(hidden.has(cand('Royal: A Novel', 'Danielle Steel'))).toBe(true)
  })
})

describe('mergeCandidates', () => {
  it('merges the same work from several sources and drops omnibus/foreign titles', () => {
    const merged = mergeCandidates([
      cand('The Gown', 'Jennifer Robson', { sources: ['openlibrary'], subjects: ['Royalty'] }),
      cand('The Gown: A Novel of the Royal Wedding', 'Jennifer Robson', { sources: ['google'], coverUrl: 'https://x', subjects: ['Weddings'] }),
      cand('Outlander Boxed Set', 'Diana Gabaldon'),
      cand('間諜', 'Someone')
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].sources).toEqual(['openlibrary', 'google'])
    expect(merged[0].subjects).toEqual(['Royalty', 'Weddings'])
    expect(merged[0].coverUrl).toBe('https://x')
  })
})

describe('buildProfile', () => {
  it('weights owned, wished, rated and favourite books', () => {
    const p = buildProfile([
      book('A', 'Danielle Steel', { rating: 5, favorite: true }),
      book('B', 'Danielle Steel'),
      book('C', 'Kristin Hannah', { status: 'wishlist' }),
      book('D', 'Bad Author', { rating: 1 })
    ])
    const ds = p.authors.get('danielle steel')!
    expect(ds.owned).toBe(2)
    expect(ds.avgRating).toBe(5)
    expect(ds.affinity).toBeGreaterThan(p.authors.get('kristin hannah')!.affinity)
    expect(p.authors.get('bad author')!.affinity).toBeLessThan(0)
  })
  it('lowers affinity for hidden recommendations', () => {
    const books = [book('A', 'Lisa See')]
    const before = buildProfile(books).authors.get('lisa see')!.affinity
    const after = buildProfile(books, [{ author: 'Lisa See' }, { author: 'Lisa See' }]).authors.get('lisa see')!.affinity
    expect(after).toBeLessThan(before)
  })
})

describe('scoreCandidate reasons use library framing', () => {
  const profile = buildProfile([
    book('Spy', 'Danielle Steel', { subjects: ['World War II'], rating: 5 }),
    book('Royal', 'Danielle Steel', { subjects: ['World War II'], rating: 4 }),
    book('Outlander', 'Diana Gabaldon')
  ])
  it('explains author picks by how many books are in the library', () => {
    const r = scoreCandidate(cand('Palazzo', 'Danielle Steel'), profile)!
    expect(r.category).toBe('author')
    expect(r.reason).toMatch(/^Because you have 2 books by Danielle Steel in your library\. You rate them 4\.5★/)
  })
  it('explains subject picks with a library book', () => {
    const r = scoreCandidate(cand('The Nightingale', 'Kristin Hannah', { subjects: ['World War II'] }), profile)!
    expect(r.category).toBe('library')
    expect(r.reason).toMatch(/^Because it’s in your library: “Spy”/)
  })
  it('explains series gaps', () => {
    const r = scoreCandidate(cand('Dragonfly in Amber', 'Diana Gabaldon', { series: { name: 'Outlander', position: 2, ownedPositions: [1] } }), profile)!
    expect(r.category).toBe('series')
    expect(r.reason).toBe('Next in the Outlander series — you have book 1.')
    const gap = scoreCandidate(cand('Voyager', 'Diana Gabaldon', { series: { name: 'Outlander', position: 3, ownedPositions: [1, 2, 4, 5] } }), profile)!
    expect(gap.reason).toBe('Missing from your Outlander series — you have books 1–2 and 4–5.')
  })
  it('never says “scanned”', () => {
    for (const c of [cand('Palazzo', 'Danielle Steel'), cand('X', 'Y', { subjects: ['World War II'] }), cand('Z', 'Q', { trending: { list: 'Hardcover Fiction', rank: 2 } })]) {
      expect(scoreCandidate(c, profile)!.reasons.join(' ')).not.toMatch(/scan/i)
    }
  })
  it('returns null for candidates with no tie to the library', () => {
    expect(scoreCandidate(cand('Unrelated', 'Nobody'), profile)).toBeNull()
  })
  it('skips authors the reader rates poorly', () => {
    const p = buildProfile([book('Meh', 'Bad Author', { rating: 1 }), book('Worse', 'Bad Author', { rating: 2 })])
    expect(scoreCandidate(cand('Another', 'Bad Author'), p)).toBeNull()
  })
})

describe('rankRecommendations', () => {
  const library = [
    book('Spy', 'Danielle Steel', { isbn: '9780593168189', rating: 5, subjects: ['World War II'] }),
    book('Royal', 'Danielle Steel', { subjects: ['World War II'] }),
    book('Outlander', 'Diana Gabaldon'),
    book('Blue', 'Danielle Steel', { status: 'wishlist' })
  ]
  const pool: Candidate[] = [
    cand('Spy', 'Danielle Steel', { isbn: '0593168186' }), // owned, other edition
    cand('Blue: A Novel', 'Danielle Steel'), // on the wish list
    cand('Palazzo', 'Danielle Steel', { popularity: 0.5 }),
    cand('Dragonfly in Amber', 'Diana Gabaldon', { series: { name: 'Outlander', position: 2, ownedPositions: [1] } }),
    cand('The Nightingale', 'Kristin Hannah', { subjects: ['World War II'] }),
    cand('Random Thriller', 'Somebody', { trending: { list: 'Hardcover Fiction', rank: 1 } }),
    cand('No Tie', 'Stranger')
  ]
  const ranked = rankRecommendations(pool, library)

  it('removes owned and wish-list books in any edition', () => {
    expect(ranked.map((r) => r.title)).not.toContain('Spy')
    expect(ranked.map((r) => r.title)).not.toContain('Blue: A Novel')
  })
  it('puts series continuations first and drops unconnected books', () => {
    expect(ranked[0].title).toBe('Dragonfly in Amber')
    expect(ranked.map((r) => r.title)).not.toContain('No Tie')
  })
  it('keeps trending books in their own category', () => {
    expect(ranked.find((r) => r.title === 'Random Thriller')?.category).toBe('trending')
  })
  it('drops hidden books and caps books per author', () => {
    const hidden = [{ key: recKey(cand('Palazzo', 'Danielle Steel')), author: 'Danielle Steel' }]
    expect(rankRecommendations(pool, library, hidden).map((r) => r.title)).not.toContain('Palazzo')
    const many = Array.from({ length: 10 }, (_, i) => cand(`DS Book ${i}`, 'Danielle Steel'))
    expect(rankRecommendations(many, library, [], { perAuthor: 4 })).toHaveLength(4)
  })
  it('is deterministic', () => {
    expect(rankRecommendations(pool, library).map((r) => r.title)).toEqual(ranked.map((r) => r.title))
  })
})

describe('authorChecklist', () => {
  it('marks owned, wished and missing titles, including library-only books', () => {
    const list = authorChecklist(
      [
        { title: 'Spy', author: 'Danielle Steel', year: 2019 },
        { title: 'Royal: A Novel', author: 'Danielle Steel', year: 2020 },
        { title: 'Palazzo', author: 'Danielle Steel', year: 2021 },
        { title: 'Palazzo (Large Print)', author: 'Danielle Steel', year: 2021 }
      ],
      [
        { id: '1', ...book('Spy', 'Danielle Steel') },
        { id: '2', ...book('Royal', 'Danielle Steel', { status: 'wishlist' }) },
        { id: '3', ...book('Zoya', 'Danielle Steel', { year: 1988 }) }
      ],
      'Danielle Steel'
    )
    expect(list.map((e) => [e.title, e.state])).toEqual([
      ['Zoya', 'owned'],
      ['Spy', 'owned'],
      ['Royal: A Novel', 'wishlist'],
      ['Palazzo', 'missing']
    ])
  })
})
