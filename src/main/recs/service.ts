/**
 * Runs recommendation sources in the background, caches the candidate pool
 * in SQLite, and ranks it against the *current* library on every read — so a
 * book that was just added disappears from suggestions immediately, and the
 * app works offline from the last pool.
 */
import { buildProfile, checklistCounts, mergeCandidates, rankRecommendations, type Candidate, type ChecklistCounts, type Recommendation } from '@shared/recs'
import type { RecsState, SourceStatus } from '@shared/api'
import type { LibraryDb } from '../db'
import type { CachedHttp } from '../http'
import { applyRerank, claudeErrorMessage, RERANK_MODEL, rerankWithClaude } from './claude'
import { ALL_SOURCES, authorBibliography, type KeyName, type RecommendationSource } from './sources'

interface StoredPool {
  candidates: Candidate[]
  collectedAt: string
  offline: boolean
}

interface StoredRerank {
  order: { key: string; reason: string }[]
  at: string
}

interface SourceRun {
  count?: number
  error?: string
  at?: string
}

export interface KeyStore {
  get(name: KeyName): string | null
  has(name: KeyName): boolean
  set(name: KeyName, value: string | null): void
}

const STALE_AFTER = 24 * 3600_000
export const CLAUDE_SOURCE = { id: 'claude-rerank', label: 'Claude re-ranking', description: `Lets Claude (${RERANK_MODEL}) re-order the top picks and explain each one. Needs an Anthropic API key; costs a few cents per refresh.`, requiresKey: 'anthropic' as KeyName }

export class RecommendationService {
  private refreshing: Promise<void> | null = null
  private message = ''

  constructor(
    private db: LibraryDb,
    private http: CachedHttp,
    private keys: KeyStore,
    private emit: () => void,
    private sources: RecommendationSource[] = ALL_SOURCES
  ) {}

  private enabledMap(): Record<string, boolean> {
    return this.db.getSetting<Record<string, boolean>>('recsSources') ?? {}
  }

  private isEnabled(id: string, fallback: boolean): boolean {
    return this.enabledMap()[id] ?? fallback
  }

  setSourceEnabled(id: string, on: boolean): void {
    this.db.setSetting('recsSources', { ...this.enabledMap(), [id]: on })
  }

  setKey(name: KeyName, value: string | null): void {
    const key = value && value.trim() ? value.trim() : null
    this.keys.set(name, key)
    // Key-based sources are off by default; saving a key switches its source on,
    // removing the key switches it off. The reader can still toggle it afterwards.
    const ids = name === 'anthropic' ? [CLAUDE_SOURCE.id] : this.sources.filter((s) => s.requiresKey === name).map((s) => s.id)
    for (const id of ids) this.setSourceEnabled(id, Boolean(key))
  }

  private runs(): Record<string, SourceRun> {
    return this.db.getSetting<Record<string, SourceRun>>('recsRuns') ?? {}
  }

  sourceStatus(): SourceStatus[] {
    const runs = this.runs()
    const list = [...this.sources.map((s) => ({ ...s, defaultEnabled: s.defaultEnabled })), { ...CLAUDE_SOURCE, defaultEnabled: false }]
    return list.map((s) => ({
      id: s.id,
      label: s.label,
      description: s.description,
      requiresKey: s.requiresKey,
      hasKey: s.requiresKey ? this.keys.has(s.requiresKey) : true,
      enabled: this.isEnabled(s.id, s.defaultEnabled),
      lastCount: runs[s.id]?.count,
      lastError: runs[s.id]?.error,
      lastRun: runs[s.id]?.at
    }))
  }

  /** Current recommendations, ranked against the library as it is right now. */
  state(): RecsState {
    const pool = this.db.getSetting<StoredPool>('recsPool')
    const books = this.db.allBooks()
    const hidden = this.db.hiddenRecs()
    let items: Recommendation[] = pool ? rankRecommendations(pool.candidates, books, hidden, { limit: 200 }) : []
    const rerank = this.db.getSetting<StoredRerank>('recsRerank')
    if (rerank && this.isEnabled(CLAUDE_SOURCE.id, false) && this.keys.has('anthropic')) items = applyRerank(items, rerank.order)
    return {
      refreshing: Boolean(this.refreshing),
      updatedAt: pool?.collectedAt ?? null,
      offline: pool?.offline ?? false,
      items,
      sources: this.sourceStatus(),
      hidden,
      message: this.message,
      librarySize: books.length
    }
  }

  isStale(now = Date.now()): boolean {
    const pool = this.db.getSetting<StoredPool>('recsPool')
    return !pool || now - Date.parse(pool.collectedAt) > STALE_AFTER
  }

  /** Start a background refresh (no-op if one is running). */
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing
    this.message = 'Looking for books that fit your library…'
    this.refreshing = this.run().finally(() => {
      this.refreshing = null
      this.emit()
    })
    this.emit()
    return this.refreshing
  }

  private async run(): Promise<void> {
    const books = this.db.allBooks()
    const hidden = this.db.hiddenRecs()
    const profile = buildProfile(books, hidden)
    const workKeys = new Map<string, string>()
    const runs = this.runs()
    const candidates: Candidate[] = []
    let offline = false
    for (const source of this.sources) {
      if (!this.isEnabled(source.id, source.defaultEnabled)) continue
      if (source.requiresKey && !this.keys.has(source.requiresKey)) continue
      try {
        const found = await source.collect({ books, profile, http: this.http, key: (n) => this.keys.get(n), workKeys })
        candidates.push(...found)
        runs[source.id] = { count: found.length, at: new Date().toISOString() }
      } catch (error) {
        const e = error as { offline?: boolean; message?: string }
        if (e.offline) offline = true
        runs[source.id] = { ...runs[source.id], error: e.message || 'Failed', at: new Date().toISOString() }
      }
      this.emit()
    }
    // Keep the previous pool's candidates when sources fail, so offline stays useful.
    const previous = this.db.getSetting<StoredPool>('recsPool')
    const failedIds = new Set(Object.entries(runs).filter(([, r]) => r.error).map(([id]) => id))
    const carried = (previous?.candidates ?? []).filter((c) => c.sources.some((s) => failedIds.has(s) || (s === 'google-authors' && failedIds.has('openlibrary-authors'))))
    const pool = mergeCandidates([...candidates, ...carried])
    this.db.setSetting('recsPool', { candidates: pool, collectedAt: new Date().toISOString(), offline } satisfies StoredPool)

    // Optional Claude pass over the top of the ranked list.
    const apiKey = this.keys.get('anthropic')
    if (apiKey && this.isEnabled(CLAUDE_SOURCE.id, false) && !offline) {
      try {
        const ranked = rankRecommendations(pool, books, hidden, { limit: 40 })
        if (ranked.length >= 3) {
          const result = await rerankWithClaude(apiKey, ranked, books, profile)
          this.db.setSetting('recsRerank', { order: result.order, at: new Date().toISOString() } satisfies StoredRerank)
          runs[CLAUDE_SOURCE.id] = { count: result.order.length, at: new Date().toISOString() }
        }
      } catch (error) {
        runs[CLAUDE_SOURCE.id] = { ...runs[CLAUDE_SOURCE.id], error: claudeErrorMessage(error), at: new Date().toISOString() }
      }
    }
    this.db.setSetting('recsRuns', runs)
    const errors = Object.values(runs).filter((r) => r.error).length
    this.message = offline
      ? 'You’re offline — showing suggestions saved earlier.'
      : errors
        ? 'Some sources didn’t answer; showing what was found.'
        : ''
  }

  hide(rec: { key: string; title: string; author: string }): void {
    this.db.hideRec(rec.key, rec.title, rec.author)
  }

  unhide(key: string): void {
    this.db.unhideRec(key)
  }

  private prefetching = false
  private prefetchQueue: string[] = []
  prefetchProgress = { running: false, done: 0, total: 0 }

  /** Counts for each author from bibliographies already downloaded (no network). */
  async checklistSummaries(authors: string[]): Promise<Record<string, ChecklistCounts>> {
    const books = this.db.allBooks()
    const out: Record<string, ChecklistCounts> = {}
    for (const author of authors.slice(0, 2000)) {
      const bib: Candidate[] | null = await authorBibliography(this.http, author, 150, true).catch(() => null)
      out[author] = checklistCounts(author, bib, books)
    }
    return out
  }

  /** Download missing bibliographies in the background, politely, one author at a time. */
  prefetchBibliographies(authors: string[], onProgress: () => void): void {
    for (const a of authors) if (!this.prefetchQueue.includes(a)) this.prefetchQueue.push(a)
    if (this.prefetching) return
    this.prefetching = true
    void (async () => {
      let done = 0
      while (this.prefetchQueue.length) {
        const author = this.prefetchQueue.shift()!
        this.prefetchProgress = { running: true, done, total: done + this.prefetchQueue.length + 1 }
        try {
          await authorBibliography(this.http, author, 150, true)
        } catch (error) {
          if ((error as { notCached?: boolean }).notCached) {
            try {
              await authorBibliography(this.http, author, 150)
            } catch (e) {
              const err = e as { offline?: boolean; status?: number }
              if (err.offline || err.status === 429) {
                this.prefetchQueue = []
                break
              }
            }
          }
        }
        done++
        this.prefetchProgress = { running: this.prefetchQueue.length > 0, done, total: done + this.prefetchQueue.length }
        onProgress()
      }
      this.prefetching = false
      this.prefetchProgress = { running: false, done, total: done }
      onProgress()
    })()
  }

  /** An author's bibliography for checklists (cached; works offline after the first load). */
  async bibliography(author: string): Promise<{ items: Candidate[]; offline: boolean; error?: string }> {
    try {
      return { items: await authorBibliography(this.http, author, 150), offline: false }
    } catch (error) {
      const e = error as { offline?: boolean; message?: string }
      return { items: [], offline: Boolean(e.offline), error: e.message }
    }
  }
}
