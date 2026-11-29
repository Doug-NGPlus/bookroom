/**
 * Moving through shelves while scanning, in the user's own bookcase order.
 * `shelves` must already be sorted (section order, then shelf order) — the
 * database returns them that way.
 */
import { locationKey, nextName } from './records'
import type { ShelfPoint } from './types'

export type ShelfStep = { kind: 'shelf'; point: ShelfPoint } | { kind: 'end' } | { kind: 'start' }

const sectionKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

function indexOf(current: ShelfPoint | null, shelves: ShelfPoint[]): number {
  if (!current) return -1
  const key = locationKey(current)
  return shelves.findIndex((s) => locationKey(s) === key)
}

/** The next shelf in order, crossing into the next section at the end of one. */
export function nextShelf(current: ShelfPoint | null, shelves: ShelfPoint[]): ShelfStep {
  if (!shelves.length) return { kind: 'end' }
  const i = indexOf(current, shelves)
  if (i < 0) return { kind: 'shelf', point: pick(shelves[0]) }
  return i + 1 < shelves.length ? { kind: 'shelf', point: pick(shelves[i + 1]) } : { kind: 'end' }
}

export function previousShelf(current: ShelfPoint | null, shelves: ShelfPoint[]): ShelfStep {
  const i = indexOf(current, shelves)
  return i > 0 ? { kind: 'shelf', point: pick(shelves[i - 1]) } : { kind: 'start' }
}

/** First shelf of the following section. */
export function nextSection(current: ShelfPoint | null, shelves: ShelfPoint[]): ShelfStep {
  if (!current) return shelves.length ? { kind: 'shelf', point: pick(shelves[0]) } : { kind: 'end' }
  const here = sectionKey(current.section)
  const i = indexOf(current, shelves)
  const from = i < 0 ? 0 : i
  const found = shelves.slice(from).find((s) => sectionKey(s.section) !== here)
  return found ? { kind: 'shelf', point: pick(found) } : { kind: 'end' }
}

export function sectionNames(shelves: ShelfPoint[]): string[] {
  const names: string[] = []
  for (const s of shelves) if (!names.some((n) => sectionKey(n) === sectionKey(s.section))) names.push(s.section)
  return names
}

export function shelvesIn(section: string, shelves: ShelfPoint[]): string[] {
  return shelves.filter((s) => sectionKey(s.section) === sectionKey(section)).map((s) => s.shelf)
}

/** "Section 3" — a name that needs no keyboard and can be renamed later. */
export function newSectionName(shelves: ShelfPoint[]): string {
  const taken = new Set(sectionNames(shelves).map(sectionKey))
  let n = taken.size + 1
  while (taken.has(`section ${n}`)) n++
  return `Section ${n}`
}

/** The next free shelf name in a section ("Shelf 4", or "Shelf 1" for a new section). */
export function newShelfName(section: string, shelves: ShelfPoint[]): string {
  const names = shelvesIn(section, shelves)
  if (!names.length) return 'Shelf 1'
  const taken = new Set(names.map((n) => n.toLowerCase()))
  let candidate = nextName(names[names.length - 1], names, 'Shelf')
  let n = names.length + 1
  while (taken.has(candidate.toLowerCase())) candidate = `Shelf ${n++}`
  return candidate
}

const pick = (p: ShelfPoint): ShelfPoint => ({ section: p.section, shelf: p.shelf })
