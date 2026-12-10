import type { Told } from './agents/carry.ts'
import { CLASSES, CLASS_BY_ID } from './classes'
import { DOMAINS, HOST, type Plug, PLUGS, PLUG_BY_ID } from './host'
import { type Scope, scopeAddress } from './scope'
import { scopeText } from './scopeBoard'
import { pageOf, widgetsOf } from './scopeWidgets'
import { type Data, nameOf } from './widget'

/*
 * The widgets plugged in as an agent is told of them (agents/carry.ts): the list the skill, the hook and the tool all
 * stand on. Each is the widget's own form and nothing beside it.
 */

const alone = (p: Plug): Scope => ({ kind: p.class, dom: p.home, only: [p.id] })
/** read: the call that gives a widget's numbers. at: what an address stands under, for a person. */
export const toldOf = (p: Plug, read: (id: string) => string, at = ''): Told => ({ id: p.id, name: p.name, class: CLASS_BY_ID[p.class]?.name ?? '', domain: p.home ? nameOf(p.home) : null, ask: p.ask, answers: p.answers, open: at + scopeAddress(alone(p)), read: read(p.id) })
/** The pages a question may be of: each class's, and each domain's of it. page: the call that gives its numbers. */
const pagesTold = (page: (s: Scope) => string, at: string): Told[] => CLASSES.flatMap(c => {
  const heard = HOST.heard?.[c.id]
  return heard ? [null, ...DOMAINS.filter(d => d.heard?.length)].map(d => {
    const s: Scope = { kind: c.id, dom: d?.id ?? null }
    return { id: [d?.id, c.id].filter(Boolean).join('.'), name: [d?.name, c.name].filter(Boolean).join(', '), class: c.name, domain: d?.name ?? null, ask: [], answers: c.asks, open: at + scopeAddress(s), read: page(s), heard: [heard, ...(d ? [d.heard!] : [])] }
  }) : []
})
export const toldAll = (read: (id: string) => string = id => `read_widget id=${id}`, at = '', page: (s: Scope) => string = s => read([s.dom, s.kind].filter(Boolean).join('.'))): Told[] => [...PLUGS.map(p => toldOf(p, read, at)), ...pagesTold(page, at)]
/** One widget in the words its page has, or a page of them (health, harbour.health); null: none is called that. */
export function wordsOf(id: string, d: Data): string | null {
  const [kind, dom] = id.split('.').reverse(), c = CLASSES.find(x => x.id === kind)
  if (c && (!dom || DOMAINS.some(x => x.id === dom))) { const s: Scope = { kind: c.id, dom: dom ?? null }, all = widgetsOf(d, PLUGS, []); return scopeText(all, s, pageOf(all, s, d), null, d.now) }
  const p = PLUG_BY_ID.get(id)
  if (!p || p.spare) return null
  const s = alone(p), all = widgetsOf(d, [p], [])
  return scopeText(all, s, pageOf(all, s, d), null, d.now) + (p.tools?.length ? `\n\nTo act on it: ${p.tools.join(', ')}.` : '')
}
