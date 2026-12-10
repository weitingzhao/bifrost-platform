import type { Told } from './agents/carry.ts'
import { CLASS_BY_ID } from './classes'
import { type Plug, PLUGS, PLUG_BY_ID } from './host'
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
export const toldAll = (read: (id: string) => string = id => `read_widget id=${id}`, at = ''): Told[] => PLUGS.map(p => toldOf(p, read, at))
/** One widget in the words its page has; null: none is called that. */
export function wordsOf(id: string, d: Data): string | null {
  const p = PLUG_BY_ID.get(id)
  if (!p || p.spare) return null
  const s = alone(p), all = widgetsOf(d, [p], [])
  return scopeText(all, s, pageOf(all, s, d), null, d.now)
}
