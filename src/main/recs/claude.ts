/**
 * Optional re-ranking with Claude. Off unless the reader saves an Anthropic
 * API key in Settings. Claude sees the top candidates plus a short summary of
 * the library and returns an ordering with one-sentence, library-based reasons.
 * Any failure falls back to the built-in ranking — the app never depends on it.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { Profile, Recommendation } from '@shared/recs'
import { readStatusOf } from '@shared/records'
import type { SavedBook } from '@shared/types'

export const RERANK_MODEL = 'claude-sonnet-5-5'

export interface RerankResult {
  order: { key: string; reason: string }[]
}

const SCHEMA = {
  type: 'object',
  properties: {
    ranking: {
      type: 'array',
      items: {
        type: 'object',
        properties: { key: { type: 'string' }, reason: { type: 'string' } },
        required: ['key', 'reason'],
        additionalProperties: false
      }
    }
  },
  required: ['ranking'],
  additionalProperties: false
}

const SYSTEM = `You recommend books for one reader based on the books already in their personal library.
Rank the candidate books from most to least likely to delight this reader, using the library summary: favourite and highly rated authors, the subjects they collect, series they have started, and books they rated poorly.
For each book you rank, write one warm, plain-English sentence (under 25 words) explaining the choice in terms of their library, e.g. "Because you have 12 books by Danielle Steel…" or "Because “Spy” is in your library…".
The reader's library is the only basis: never say they scanned, imported or recently added anything.
Leave out books that clearly don't fit. Use only keys from the candidate list.`

export function librarySummary(books: SavedBook[], profile: Profile): string {
  const authors = [...profile.authors.values()]
    .sort((a, b) => b.affinity - a.affinity)
    .slice(0, 20)
    .map((a) => `${a.name}: ${a.owned} owned${a.wished ? `, ${a.wished} wished` : ''}${a.rated ? `, avg ${a.avgRating.toFixed(1)}★` : ''}${a.favorites ? `, ${a.favorites} favourite` : ''}`)
  const subjects = [...profile.subjects.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 15)
    .map((s) => s.label)
  const favourites = books.filter((b) => b.favorite || Number(b.rating) >= 5).slice(0, 12).map((b) => `“${b.title}” by ${b.author}`)
  const disliked = books.filter((b) => Number(b.rating) > 0 && Number(b.rating) <= 2).slice(0, 8).map((b) => `“${b.title}” by ${b.author}`)
  const reading = books.filter((b) => readStatusOf(b) === 'reading').slice(0, 5).map((b) => `“${b.title}”`)
  return [
    `Library size: ${books.length} books.`,
    `Authors: ${authors.join('; ')}`,
    `Subjects: ${subjects.join(', ') || 'none recorded'}`,
    favourites.length ? `Favourites / 5★: ${favourites.join('; ')}` : '',
    disliked.length ? `Rated poorly: ${disliked.join('; ')}` : '',
    reading.length ? `Reading now: ${reading.join('; ')}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export async function rerankWithClaude(apiKey: string, recs: Recommendation[], books: SavedBook[], profile: Profile): Promise<RerankResult> {
  const candidates = recs.slice(0, 40).map((r) => ({
    key: r.key,
    title: r.title,
    author: r.author,
    year: r.year || undefined,
    series: r.series ? `${r.series.name} #${r.series.position ?? '?'}` : undefined,
    subjects: (r.subjects || []).slice(0, 6),
    why: r.reasons.slice(0, 2)
  }))
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 90_000 })
  const response = await client.beta.messages.create({
    model: RERANK_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Library summary:\n${librarySummary(books, profile)}\n\nCandidates (JSON):\n${JSON.stringify(candidates)}`
      }
    ]
  })
  if (response.stop_reason === 'refusal') throw new Error('Claude declined to rank these books.')
  if (response.stop_reason === 'max_tokens') throw new Error('Claude’s answer was cut short.')
  const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
  const parsed = JSON.parse(text) as { ranking?: { key: string; reason: string }[] }
  const valid = new Set(candidates.map((c) => c.key))
  const seen = new Set<string>()
  const order = (parsed.ranking ?? []).filter((r) => valid.has(r.key) && !seen.has(r.key) && seen.add(r.key) && typeof r.reason === 'string')
  return { order: order.map((r) => ({ key: r.key, reason: r.reason.replace(/\bscan(?:ned|ning)?\b/gi, 'have').trim() })) }
}

/** Human-readable failure, using the SDK's typed errors. */
export function claudeErrorMessage(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was rejected.'
  if (error instanceof Anthropic.PermissionDeniedError) return 'This Anthropic API key can’t use the model.'
  if (error instanceof Anthropic.RateLimitError) return 'Claude is busy (rate limited); will try again later.'
  if (error instanceof Anthropic.APIConnectionError) return 'Couldn’t reach Claude (offline?).'
  if (error instanceof Anthropic.APIError) return `Claude returned an error (${error.status ?? 'unknown'}).`
  return error instanceof Error ? error.message : 'Claude re-ranking failed.'
}

/** Apply a Claude ordering: ranked keys first with Claude's reason, everything else after in original order. */
export function applyRerank(recs: Recommendation[], order: { key: string; reason: string }[]): Recommendation[] {
  const byKey = new Map(recs.map((r) => [r.key, r]))
  const out: Recommendation[] = []
  for (const o of order) {
    const r = byKey.get(o.key)
    if (!r) continue
    byKey.delete(o.key)
    out.push({ ...r, reason: o.reason, reasons: [o.reason, ...r.reasons], sources: [...new Set([...r.sources, 'claude-rerank'])] })
  }
  return [...out, ...recs.filter((r) => byKey.has(r.key))]
}
