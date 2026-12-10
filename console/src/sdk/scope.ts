import { type BandKind, CLASS_IDS } from './classes'
import { DOMAINS, DOMAIN_BY_ID, HOST, PLUGS, PLUG_BY_ID } from './host'

/*
 * One page, the lobby, opened by two choices: whose (a domain) and what (a class); one left out is all. The address holds
 * both, and the widgets picked out of them, so an agent opens any of them directly: lead= the class, at= the domain (or
 * what that domain's own address begins with), w= the widgets.
 */

/** every: no class chosen, so all of them; kind then names nothing. only: the widgets picked out of it: they alone are
 *  shown and counted; none: all of them. */
export type Scope = { kind: BandKind; dom: string | null; every?: true; only?: readonly string[]; /** The page a person made, by its key: what they put on it, of every class. */ own?: string; /** The page of what is plugged in, instead of any of these. */ plugs?: Plugs }

export const PLUG_TABS = ['widgets', 'domains', 'themes'] as const
export type PlugTab = (typeof PLUG_TABS)[number]
/** What of the Plugins page is open: one of its tabs, and a widget's passport. */
export type Plugs = { tab: PlugTab; id?: string }
export const plugsAddress = ({ tab, id }: Plugs = { tab: 'widgets' }): string => `${HOST.root}?settings=plugins${tab === 'widgets' ? '' : `&tab=${tab}`}${id ? `&w=${encodeURIComponent(id)}` : ''}`

export function scopeAddress({ kind, dom, only, every, own, plugs }: Scope): string {
  if (plugs) return plugsAddress(plugs)
  if (own) return `${HOST.root}?own=${own}`
  const d = dom ? DOMAIN_BY_ID.get(dom) : undefined
  const at = [d?.page ?? '', every ? (only?.length ? 'lead=all' : '') : `lead=${kind}`, d && !d.page ? `at=${d.id}` : '', only?.length ? `w=${only.map(encodeURIComponent).join(',')}` : ''].filter(Boolean).join('&')
  return at ? `${HOST.root}?${at}` : HOST.root
}

/** A page a person made. */
export const ownScope = (own: string): Scope => ({ kind: CLASS_IDS[0]!, dom: null, every: true, own })
export const OWN = /^my-[a-z0-9][a-z0-9-]{0,60}$/
const KEYS = new Set(['lead', 'at', 'w', 'as', 'proposal', 'own'])
/** The scope an address opens, null when it opens something else: a page with its own blocks named, or a Board. */
export function scopeOf(hash: string): Scope | null {
  if (hash !== HOST.root && !hash.startsWith(`${HOST.root}?`)) return null
  const q = new URLSearchParams(hash.split('?')[1] ?? '')
  if (q.get('settings') === 'plugins') { const id = q.get('w'); return { kind: CLASS_IDS[0]!, dom: null, every: true, plugs: { tab: PLUG_TABS.find(t => t === q.get('tab')) ?? 'widgets', ...(id ? { id } : {}) } } }
  const dom = HOST.opens ? HOST.opens(hash, q) : [...q.keys()].some(k => !KEYS.has(k)) ? undefined : DOMAINS.find(d => d.id === q.get('at'))?.id ?? null
  if (dom === undefined) return null
  const own = q.get('own')
  if (own && OWN.test(own)) return ownScope(own)
  const only = [...new Set((q.get('w') ?? '').split(',').filter(Boolean).map(id => PLUG_BY_ID.get(id)?.id ?? PLUGS.find(p => p.was?.includes(id))?.id ?? id))], lead = q.get('lead') === 'all' ? undefined : CLASS_IDS.find(k => k === q.get('lead')) ?? PLUG_BY_ID.get(only[0] ?? '')?.class
  return lead ? { kind: lead, dom, ...(only.length ? { only } : {}) } : { kind: CLASS_IDS[0]!, dom, every: true, ...(only.length ? { only } : {}) }
}
/** The proposed arrangement an address previews (proposal=<sha256 hex>). */
export const proposalIn = (hash: string): string | null => { const p = new URLSearchParams(hash.split('?')[1] ?? '').get('proposal'); return p && /^[0-9a-f]{64}$/.test(p) ? p : null }
/** Whether an address asks for the words an agent reads. */
export const asText = (hash: string): boolean => new URLSearchParams(hash.split('?')[1] ?? '').get('as') === 'text'
export const textAddress = (s: Scope): string => { const a = scopeAddress(s); return `${a}${a.includes('?') ? '&' : '?'}as=text` }
/** The classes as they stand in their row: all of them, then each. */
export const stepOf = (s: Scope, by: 1 | -1): Scope => { const n = CLASS_IDS.length + 1, i = ((s.every ? 0 : CLASS_IDS.indexOf(s.kind) + 1) + by + n) % n; return { kind: CLASS_IDS[i - 1] ?? CLASS_IDS[0]!, dom: s.dom, ...(i ? {} : { every: true as const }) } }
