import { CLASS_IDS, type BandKind, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { DOMAINS, DOMAIN_BY_ID } from './scopeDomains'
import { parseBriefHash } from './briefSpec'

/*
 * One page, the lobby, opened by two choices: whose (a domain) and what (a class); one left out is all. The address holds
 * both, and the widgets picked out of them (w=), so an agent opens any of them directly: #brief, #brief?preset=ci, #brief?lead=health,
 * #brief?preset=ci&lead=health, #brief?preset=ci&lead=health&w=ci-issues,ci-rhythm.
 */

/** every: no class chosen, so all of them; kind then names nothing. only: the widgets picked out of it: they alone are
 *  shown and counted; none: all of them. */
export type Scope = { kind: BandKind; dom: string | null; every?: true; only?: readonly string[] }

/** A domain's page in the registry keeps its address; a domain without one is named by at=. */
export function scopeAddress({ kind, dom, only, every }: Scope): string {
  const d = dom ? DOMAIN_BY_ID.get(dom) : undefined
  const p = d?.preset ? UI_PRESETS.find(x => x.id === d.preset) : undefined
  const line = p ? /[?&]line=([^&<]+)(?:&|$)/.exec(p.url)?.[1] : undefined
  const at = [p ? `preset=${p.id}` : '', line ? `line=${line}` : '', every ? (only?.length ? 'lead=all' : '') : `lead=${kind}`, d && !p ? `at=${d.id}` : '', only?.length ? `w=${only.map(encodeURIComponent).join(',')}` : ''].filter(Boolean).join('&')
  return at ? `#brief?${at}` : '#brief'
}

const KEYS = new Set(['lead', 'at', 'w', 'by', 'line', 'preset', 'as', 'days', 'proposal'])
/** The scope an address opens, null when it opens something else: a page with its own blocks named, or a Board. */
export function scopeOf(hash: string): Scope | null {
  if (!/^#brief(\?|$)/.test(hash)) return null
  const q = new URLSearchParams(hash.split('?')[1] ?? '')
  const preset = q.get('preset') === 'lobby' ? null : q.get('preset')
  // A proposal for a page with its own blocks; without a page there is nothing to preview, and the lobby opens.
  if ([...q.keys()].some(k => !KEYS.has(k)) || (preset && q.get('proposal') && !q.get('lead'))) return null
  const dom = preset ? DOMAINS.find(d => d.preset === preset)?.id : DOMAINS.find(d => d.id === q.get('at'))?.id ?? null
  if (dom === undefined || (!preset && !parseBriefHash(hash).lobby)) return null
  const only = [...new Set((q.get('w') ?? '').split(',').filter(Boolean))], lead = q.get('lead') === 'all' ? undefined : CLASS_IDS.find(k => k === q.get('lead')) ?? UI_BLOCKS.find(b => b.id === only[0])?.class
  return lead ? { kind: lead, dom, ...(only.length ? { only } : {}) } : { kind: CLASS_IDS[0]!, dom, every: true, ...(only.length ? { only } : {}) }
}
/** The proposed arrangement an address previews (proposal=<sha256 hex>). */
export const proposalIn = (hash: string): string | null => { const p = new URLSearchParams(hash.split('?')[1] ?? '').get('proposal'); return p && /^[0-9a-f]{64}$/.test(p) ? p : null }
/** Whether an address asks for the words an agent reads. */
export const asText = (hash: string): boolean => new URLSearchParams(hash.split('?')[1] ?? '').get('as') === 'text'
export const textAddress = (s: Scope): string => { const a = scopeAddress(s); return `${a}${a.includes('?') ? '&' : '?'}as=text` }
/** The classes as they stand in their row: all of them, then each. */
export const stepOf = (s: Scope, by: 1 | -1): Scope => { const n = CLASS_IDS.length + 1, i = ((s.every ? 0 : CLASS_IDS.indexOf(s.kind) + 1) + by + n) % n; return { kind: CLASS_IDS[i - 1] ?? CLASS_IDS[0]!, dom: s.dom, ...(i ? {} : { every: true as const }) } }
