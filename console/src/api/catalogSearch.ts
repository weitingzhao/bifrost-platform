import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * The map's search (GET /api/v1/catalog/search, read through the engine as catalog?read=search; ISSUE-114): every
 * domain, the tasks it is for, its contract's entries, each seat, and each page and block of the UI registry, matched
 * on the platform. A hit leads to its url when it has one (pages and blocks); the others are said, not linked.
 */

export type MapSearchHit = { kind: string; id: string; title?: string; domain?: string; url?: string; text?: string }
export type MapSearch = { q: string; hits: MapSearchHit[]; total: number; limit: number; note?: string }

/** The query the engine takes: printable, 1 to 200 characters. */
export const mapSearchText = (text: string): string => text.trim().slice(0, 200)

export async function fetchMapSearch(text: string, limit = 50, signal?: AbortSignal): Promise<MapSearch> {
  const body = await readThroughEngine<Partial<MapSearch>>('catalog', 'search', { q: mapSearchText(text), limit: String(limit) }, signal)
  return { q: body.q ?? text, hits: Array.isArray(body.hits) ? body.hits : [], total: body.total ?? 0, limit: body.limit ?? limit, ...(body.note ? { note: body.note } : {}) }
}
