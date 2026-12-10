import { CLASS_IDS, type BandKind, UI_PRESETS } from './blockRegistry'
import { DOMAINS, DOMAIN_BY_ID } from './scopeDomains'
import { parseBriefHash } from './briefSpec'

/*
 * A page is a class and a scope. The scope is every domain (the lobby), one domain (a summary) or one widget of it; the
 * address holds all three, so an agent opens any of them directly: #brief?lead=health, #brief?preset=ci&lead=health,
 * #brief?preset=ci&lead=health&w=ci-issues.
 */

export type Scope = { kind: BandKind; dom: string | null; wid: string | null }

/** A domain's page in the registry keeps its address; a domain without one is named by at=. */
export function scopeAddress({ kind, dom, wid }: Scope): string {
  const d = dom ? DOMAIN_BY_ID.get(dom) : undefined
  const p = d?.preset ? UI_PRESETS.find(x => x.id === d.preset) : undefined
  const line = p ? /[?&]line=([^&<]+)(?:&|$)/.exec(p.url)?.[1] : undefined
  const at = !d ? `lead=${kind}` : p ? `preset=${p.id}${line ? `&line=${line}` : ''}&lead=${kind}` : `lead=${kind}&at=${d.id}`
  return `#brief?${at}${wid ? `&w=${encodeURIComponent(wid)}` : ''}`
}

const KEYS = new Set(['lead', 'at', 'w', 'by', 'line', 'preset', 'as', 'days', 'proposal'])
/** The scope an address opens, null when it opens something else: a page with its own blocks named, a Board, the text
 *  face, or every widget of a page at once (lead=all). */
export function scopeOf(hash: string): Scope | null {
  if (!/^#brief(\?|$)/.test(hash)) return null
  const q = new URLSearchParams(hash.split('?')[1] ?? '')
  if ([...q.keys()].some(k => !KEYS.has(k)) || q.get('as') === 'text' || q.get('lead') === 'all' || (q.get('proposal') && !q.get('lead'))) return null
  const preset = q.get('preset')
  const dom = preset ? DOMAINS.find(d => d.preset === preset)?.id : DOMAINS.find(d => d.id === q.get('at'))?.id ?? null
  if (dom === undefined || (!preset && !parseBriefHash(hash).lobby)) return null
  const lead = CLASS_IDS.find(k => k === q.get('lead'))
  // A page opened with no class opens on the one its domain is mostly asked about: Now on the lobby, Health on a page.
  return { kind: lead ?? (dom ? 'health' : 'now'), dom, wid: q.get('w') }
}
/** The proposed arrangement an address previews (proposal=<sha256 hex>). */
export const proposalIn = (hash: string): string | null => { const p = new URLSearchParams(hash.split('?')[1] ?? '').get('proposal'); return p && /^[0-9a-f]{64}$/.test(p) ? p : null }
/** One level out: a widget's domain, a domain's lobby; null on the lobby. */
export const outOf = (s: Scope): Scope | null => (s.wid ? { ...s, wid: null } : s.dom ? { ...s, dom: null } : null)
