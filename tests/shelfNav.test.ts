import { describe, expect, it } from 'vitest'
import { newSectionName, newShelfName, nextSection, nextShelf, previousShelf, sectionNames } from '@shared/shelfNav'

const p = (section: string, shelf: string) => ({ section, shelf })
// Already in the user's order: Bedroom first even though "Living room" sorts later alphabetically.
const shelves = [p('Living room', 'Top'), p('Living room', 'Middle'), p('Living room', 'Bottom'), p('Bedroom', 'Shelf 1'), p('Bedroom', 'Shelf 2')]

describe('shelf navigation', () => {
  it('moves to the next shelf in bookcase order', () => {
    expect(nextShelf(p('Living room', 'Top'), shelves)).toEqual({ kind: 'shelf', point: p('Living room', 'Middle') })
  })
  it('crosses into the next section at the end of one', () => {
    expect(nextShelf(p('Living room', 'Bottom'), shelves)).toEqual({ kind: 'shelf', point: p('Bedroom', 'Shelf 1') })
  })
  it('reports the end of the last shelf so the UI can prompt', () => {
    expect(nextShelf(p('Bedroom', 'Shelf 2'), shelves)).toEqual({ kind: 'end' })
    expect(nextShelf(null, [])).toEqual({ kind: 'end' })
  })
  it('starts at the first shelf when nothing is active', () => {
    expect(nextShelf(null, shelves)).toEqual({ kind: 'shelf', point: p('Living room', 'Top') })
  })
  it('goes back, and reports the start', () => {
    expect(previousShelf(p('Bedroom', 'Shelf 1'), shelves)).toEqual({ kind: 'shelf', point: p('Living room', 'Bottom') })
    expect(previousShelf(p('Living room', 'Top'), shelves)).toEqual({ kind: 'start' })
  })
  it('jumps to the first shelf of the next section', () => {
    expect(nextSection(p('Living room', 'Top'), shelves)).toEqual({ kind: 'shelf', point: p('Bedroom', 'Shelf 1') })
    expect(nextSection(p('Bedroom', 'Shelf 1'), shelves)).toEqual({ kind: 'end' })
  })
  it('matches names case-insensitively', () => {
    expect(nextShelf(p('living ROOM', 'top'), shelves)).toEqual({ kind: 'shelf', point: p('Living room', 'Middle') })
  })
})

describe('auto names', () => {
  it('names new sections without a keyboard', () => {
    expect(newSectionName([])).toBe('Section 1')
    expect(newSectionName(shelves)).toBe('Section 3')
    expect(newSectionName([p('Section 1', 'a'), p('Section 2', 'a')])).toBe('Section 3')
    expect(newSectionName([p('Hall', 'a'), p('Section 2', 'a')])).toBe('Section 3')
  })
  it('names new shelves after the last one', () => {
    expect(newShelfName('Bedroom', shelves)).toBe('Shelf 3')
    expect(newShelfName('Living room', shelves)).toBe('Shelf 4')
    expect(newShelfName('Attic', shelves)).toBe('Shelf 1')
  })
  it('lists sections in order', () => {
    expect(sectionNames(shelves)).toEqual(['Living room', 'Bedroom'])
  })
})
