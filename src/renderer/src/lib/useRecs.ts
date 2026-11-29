import { useCallback, useEffect, useState } from 'react'
import type { RecsState } from '@shared/api'
import { api } from './api'

/** Live recommendation state from the main process; re-ranks when the library changes. */
export function useRecs(libraryVersion: unknown): { state: RecsState | null; reload(): Promise<void> } {
  const [state, setState] = useState<RecsState | null>(null)
  const reload = useCallback(async () => {
    setState(await api.recs.state())
  }, [])
  useEffect(() => {
    void reload()
  }, [reload, libraryVersion])
  useEffect(() => window.bookroom.events.on((e) => e.type === 'recs-updated' && void reload()), [reload])
  return { state, reload }
}

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never'
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.round(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}
