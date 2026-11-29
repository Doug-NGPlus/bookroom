import { useId, useMemo, useState } from 'react'
import { locationKey, normalizeLocation } from '@shared/records'
import type { ShelfPoint } from '@shared/types'
import { useApp } from '../store'

const NEW = '__new__'
const NONE = '__none__'

/**
 * Choose a known shelf (grouped by section, in the user's order) or name a
 * new one. `value: null` means "no location".
 */
export function ShelfPicker({
  value,
  onChange,
  allowNone = true,
  noneLabel = 'No shelf',
  label = 'Shelf',
  compact
}: {
  value: ShelfPoint | null
  onChange(point: ShelfPoint | null): void
  allowNone?: boolean
  noneLabel?: string
  label?: string
  compact?: boolean
}) {
  const { shelves } = useApp()
  const id = useId()
  const [creating, setCreating] = useState(false)
  const [section, setSection] = useState(value?.section ?? shelves[0]?.section ?? '')
  const [shelf, setShelf] = useState('')

  const groups = useMemo(() => {
    const map = new Map<string, ShelfPoint[]>()
    for (const s of shelves) {
      const key = s.section.toLowerCase()
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(s)
    }
    return [...map.values()]
  }, [shelves])

  const submitNew = () => {
    const point = normalizeLocation({ section, shelf })
    if (!point) return
    setCreating(false)
    setShelf('')
    onChange(point)
  }

  const known = value && shelves.some((s) => locationKey(s) === locationKey(value))
  const current = creating ? NEW : value ? locationKey(value) : NONE
  const sections = groups.map((g) => g[0].section)

  return (
    <div className={compact ? 'shelfpicker compact' : 'shelfpicker'}>
      <label className="field" htmlFor={id}>
        {!compact && <span>{label}</span>}
        <select
          id={id}
          aria-label={compact ? label : undefined}
          value={current}
          onChange={(e) => {
            const v = e.target.value
            if (v === NEW) {
              setCreating(true)
              return
            }
            setCreating(false)
            if (v === NONE) onChange(null)
            else {
              const point = shelves.find((s) => locationKey(s) === v)
              if (point) onChange({ section: point.section, shelf: point.shelf })
            }
          }}
        >
          {allowNone && <option value={NONE}>{noneLabel}</option>}
          {value && !known && !creating && <option value={locationKey(value)}>{`${value.section} · ${value.shelf}`}</option>}
          {groups.map((group) => (
            <optgroup key={group[0].section} label={group[0].section}>
              {group.map((s) => (
                <option key={locationKey(s)} value={locationKey(s)}>
                  {`${s.section} · ${s.shelf}`}
                </option>
              ))}
            </optgroup>
          ))}
          <option value={NEW}>New shelf…</option>
        </select>
      </label>
      {creating && (
        <div
          className="newshelf"
          role="group"
          aria-label="New shelf"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              submitNew()
            }
          }}
        >
          <input
            list={`${id}-sections`}
            placeholder="Section, e.g. Living room"
            value={section}
            onChange={(e) => setSection(e.target.value)}
            aria-label="Section name"
            maxLength={100}
            autoFocus
          />
          <datalist id={`${id}-sections`}>
            {sections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <input placeholder="Shelf, e.g. Top shelf" value={shelf} onChange={(e) => setShelf(e.target.value)} aria-label="Shelf name" maxLength={100} />
          <button type="button" className="btn small" disabled={!section.trim() || !shelf.trim()} onClick={submitNew}>
            Use shelf
          </button>
          <button type="button" className="minor" onClick={() => setCreating(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}
