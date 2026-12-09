import { authedFetch } from '@/api/client'
import { engineUnreachableText, readEngine } from '@/api/engine'
import { notServedText } from '@/api/engineGroupRead'
import { engineServes, type EngineLive } from '@/api/engineLive'

/*
 * Each user's own summaries (BRIEF-SPEC 5f; platform briefpages): which widgets a summary shows, in order, kept on the
 * platform so another device signed in as the same user shows the same. A page is a preset id (the user's list for that
 * summary; the registry's list is its default) or my-<name> (a summary the user made). Read through the engine
 * (agents?read=brief-pages, the viewer's own sign-in passed on); written to the platform.
 */

/** A group (BRIEF-SPEC 5i): one place on a page, named group-<n> in its blocks, drawn L or XL, holding widgets of its own. */
export type BriefGroup = { title?: string; size: 'L' | 'XL'; blocks: string[] }
export type BriefPageDef = { title?: string; blocks: string[]; groups?: Record<string, BriefGroup> }
export type PageMap = Record<string, BriefPageDef>
export type BriefPages = { pages: PageMap; version: number }

export const PAGES_PATH = '/api/v1/agentrt/brief/pages'
export const ENGINE_PAGES_PATH = '/engine/v1/agents'
export const ENGINE_PAGES_READ = 'brief-pages'
export const OWN_PREFIX = 'my-'
export const pagesOnEngine = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_PAGES_PATH, ENGINE_PAGES_READ)

const KEY = /^[a-z0-9][a-z0-9-]{0,63}$/
export const GROUP_KEY = /^group-[0-9]{1,3}$/
export const isGroupKey = (id: string): boolean => GROUP_KEY.test(id)
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && KEY.test(x)) : [])

/** The map an answer carries; a malformed page or block id is left out. */
export function pagesOf(body: unknown): BriefPages {
  const b = (body ?? {}) as { pages?: Record<string, { title?: unknown; blocks?: unknown; groups?: unknown }>; version?: number }
  const pages: PageMap = {}
  for (const [k, p] of Object.entries(b.pages ?? {})) {
    if (!KEY.test(k) || p == null) continue
    const blocks = ids(p.blocks)
    const groups: Record<string, BriefGroup> = {}
    for (const [g, v] of Object.entries((p.groups ?? {}) as Record<string, { title?: unknown; size?: unknown; blocks?: unknown }>)) {
      if (!GROUP_KEY.test(g) || v == null || (v.size !== 'L' && v.size !== 'XL')) continue
      groups[g] = { ...(typeof v.title === 'string' && v.title ? { title: v.title } : {}), size: v.size, blocks: ids(v.blocks) }
    }
    pages[k] = { ...(typeof p.title === 'string' && p.title ? { title: p.title } : {}), blocks, ...(Object.keys(groups).length ? { groups } : {}) }
  }
  return { pages, version: typeof b.version === 'number' ? b.version : 0 }
}

/** The viewer's pages through the engine; `viaEngine` false fails as not served (never a quiet read of the platform). */
export async function fetchBriefPages(viaEngine: boolean, signal?: AbortSignal): Promise<BriefPages> {
  if (!viaEngine) throw new Error(notServedText(ENGINE_PAGES_READ))
  const a = await readEngine<unknown>(ENGINE_PAGES_PATH, { query: { read: ENGINE_PAGES_READ }, ...(signal ? { signal } : {}) })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (a.data == null) throw new Error('brief pages (engine): ' + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
  return pagesOf(a.data)
}

/** Keep one page's whole list (title for a page of the user's own); reset takes the page back. Answers the map after it. */
export async function putBriefPage(page: string, change: { title?: string; blocks: string[]; groups?: Record<string, BriefGroup> } | { reset: true }): Promise<BriefPages> {
  const r = await authedFetch('Summary', PAGES_PATH, { method: 'PUT', body: JSON.stringify({ page, ...change }) })
  return pagesOf(await r.json())
}

/** The key of a new summary of the user's own from its title: my-<words>, unique among keys. */
export function ownKey(title: string, taken: readonly string[]): string {
  const base = OWN_PREFIX + (title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'summary')
  let k = base
  for (let i = 2; taken.includes(k); i++) k = `${base}-${i}`
  return k
}
