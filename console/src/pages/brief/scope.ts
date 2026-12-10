import { CLASS_IDS, type BandKind, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { DOMAINS, DOMAIN_BY_ID } from './scopeDomains'
import { parseBriefHash } from './briefSpec'

/*
 * One page, the lobby, opened by two choices: whose (a domain) and what (a class); one left out is all. The address holds
 * both, and a widget opened alone, so an agent opens any of them directly: #brief, #brief?preset=ci, #brief?lead=health,
 * #brief?preset=ci&lead=health, #brief?preset=ci&lead=health&w=ci-issues.
 */

/** every: no class chosen, so all of them; kind then names nothing. */
export type Scope = { kind: BandKind; dom: string | null; wid: string | null; every?: true }

/** A domain's page in the registry keeps its address; a domain without one is named by at=. */
export function scopeAddress({ kind, dom, wid, every }: Scope): string {
  const d = dom ? DOMAIN_BY_ID.get(dom) : undefined
  const p = d?.preset ? UI_PRESETS.find(x => x.id === d.preset) : undefined
  const line = p ? /[?&]line=([^&<]+)(?:&|$)/.exec(p.url)?.[1] : undefined
  const at = [p ? `preset=${p.id}` : '', line ? `line=${line}` : '', every ? '' : `lead=${kind}`, d && !p ? `at=${d.id}` : '', wid ? `w=${encodeURIComponent(wid)}` : ''].filter(Boolean).join('&')
  return at ? `#brief?${at}` : '#brief'
}

const KEYS = new Set(['lead', 'at', 'w', 'by', 'line', 'preset', 'as', 'days', 'proposal'])
/** The scope an address opens, null when it opens something else: a page with its own blocks named, or a Board. */
export function scopeOf(hash: string): Scope | null {
  if (!/^#brief(\?|$)/.test(hash)) return null
  const q = new URLSearchParams(hash.split('?')[1] ?? '')
  if ([...q.keys()].some(k => !KEYS.has(k)) || (q.get('proposal') && !q.get('lead'))) return null
  const preset = q.get('preset')
  const dom = preset ? DOMAINS.find(d => d.preset === preset)?.id : DOMAINS.find(d => d.id === q.get('at'))?.id ?? null
  if (dom === undefined || (!preset && !parseBriefHash(hash).lobby)) return null
  const wid = q.get('w'), lead = CLASS_IDS.find(k => k === q.get('lead')) ?? UI_BLOCKS.find(b => b.id === wid)?.class
  return lead ? { kind: lead, dom, wid } : { kind: CLASS_IDS[0]!, dom, wid: null, every: true }
}
/** The proposed arrangement an address previews (proposal=<sha256 hex>). */
export const proposalIn = (hash: string): string | null => { const p = new URLSearchParams(hash.split('?')[1] ?? '').get('proposal'); return p && /^[0-9a-f]{64}$/.test(p) ? p : null }
/** Whether an address asks for the words an agent reads. */
export const asText = (hash: string): boolean => new URLSearchParams(hash.split('?')[1] ?? '').get('as') === 'text'
export const textAddress = (s: Scope): string => { const a = scopeAddress(s); return `${a}${a.includes('?') ? '&' : '?'}as=text` }
/** The classes as they stand in their row: all of them, then each. */
export const stepOf = (s: Scope, by: 1 | -1): Scope => { const n = CLASS_IDS.length + 1, i = ((s.every ? 0 : CLASS_IDS.indexOf(s.kind) + 1) + by + n) % n; return { kind: CLASS_IDS[i - 1] ?? CLASS_IDS[0]!, dom: s.dom, wid: null, ...(i ? {} : { every: true as const }) } }
