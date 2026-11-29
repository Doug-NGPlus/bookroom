/**
 * A polite, cached JSON client for the public book APIs used by
 * recommendations. Every response is cached in SQLite with a TTL; each host
 * gets its own request spacing; 429s back off for the server's Retry-After;
 * and when the network is down the last cached copy is used instead.
 */
import type { FetchLike, LookupCache } from './lookup'
import { NetworkError } from './lookup'

export interface JsonResult<T> {
  data: T
  /** Served from cache because the network failed. */
  stale: boolean
  fromCache: boolean
}

/** Minimum milliseconds between requests to each host. */
export const DEFAULT_SPACING: Record<string, number> = {
  'openlibrary.org': 1000,
  'www.googleapis.com': 400,
  'query.wikidata.org': 1500,
  'api.nytimes.com': 12_500 // NYT allows 5 requests a minute
}

const USER_AGENT = 'Bookroom/2.0 (personal library desktop app)'

export class CachedHttp {
  private queues = new Map<string, Promise<void>>()
  private nextStart = new Map<string, number>()
  private blockedUntil = new Map<string, number>()
  private now: () => number

  constructor(
    private opts: {
      fetch: FetchLike
      cache: LookupCache
      now?: () => number
      offline?: boolean
      spacing?: Record<string, number>
      timeoutMs?: number
    }
  ) {
    this.now = opts.now ?? Date.now
  }

  private async slot(host: string): Promise<void> {
    const spacing = (this.opts.spacing ?? DEFAULT_SPACING)[host] ?? 300
    const previous = this.queues.get(host) ?? Promise.resolve()
    const mine = previous.then(async () => {
      const wait = Math.max(0, (this.nextStart.get(host) ?? 0) - this.now())
      if (wait) await new Promise((r) => setTimeout(r, wait))
      this.nextStart.set(host, this.now() + spacing)
    })
    this.queues.set(
      host,
      mine.catch(() => {})
    )
    await mine
  }

  /**
   * GET a JSON document, cached for `ttlMs`. `cacheKey` lets callers hide
   * secrets (API keys) from the cache key.
   */
  async json<T>(url: string, options: { ttlMs: number; headers?: Record<string, string>; cacheKey?: string; cacheOnly?: boolean }): Promise<JsonResult<T>> {
    const key = `http:${options.cacheKey ?? url}`
    const hit = this.opts.cache.getCached<T>(key)
    if (hit && this.now() - hit.fetchedAt < options.ttlMs) return { data: hit.data, stale: false, fromCache: true }
    // Cache-only reads never touch the network (used to show counts instantly).
    if (options.cacheOnly) {
      if (hit) return { data: hit.data, stale: true, fromCache: true }
      throw Object.assign(new Error('Not downloaded yet.'), { notCached: true })
    }
    const host = new URL(url).hostname
    try {
      if (this.opts.offline) throw new NetworkError('You appear to be offline.', true)
      if ((this.blockedUntil.get(host) ?? 0) > this.now()) throw new NetworkError(`${host} asked us to slow down.`, false, 429)
      await this.slot(host)
      let response
      try {
        response = await this.opts.fetch(url, {
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...options.headers }
        })
      } catch (error) {
        const name = (error as Error)?.name
        throw new NetworkError(name === 'TimeoutError' || name === 'AbortError' ? `${host} took too long to respond.` : 'No internet connection.', name !== 'TimeoutError' && name !== 'AbortError')
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'))
        this.blockedUntil.set(host, this.now() + Math.max(60, Number.isFinite(seconds) ? seconds : 0) * 1000)
        throw new NetworkError(`${host} is limiting requests.`, false, 429)
      }
      if (response.status === 404) {
        this.opts.cache.setCached(key, null, this.now())
        return { data: null as T, stale: false, fromCache: false }
      }
      if (!response.ok) throw new NetworkError(`${host} returned an error (${response.status}).`, false, response.status)
      const data = (await response.json()) as T
      this.opts.cache.setCached(key, data, this.now())
      return { data, stale: false, fromCache: false }
    } catch (error) {
      if (hit) return { data: hit.data, stale: true, fromCache: true }
      throw error
    }
  }
}
