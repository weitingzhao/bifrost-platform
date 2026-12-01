import type { ContextAdapter, WorldContext } from '@/lib/shell/sharedContext'
import { communicationHref, readCommunicationLook } from './looks'
import { domainOfMember } from './seatRoster'

/*
 * Agents' adapter for the shared context:
 * - the selected letter (exchange=message:<id>) is the focus letter:<id>;
 * - the member in focus, a thread (member=thread:<session>), is the focus line:<session>;
 * - the scope is that member's domain, from the live seat roster last read on the page (seatRoster.ts). A member the
 *   roster has no domain for, or a roster not read, gives no scope: nothing is guessed.
 * Back the other way:
 * - a letter opens Agents on that letter, a line on that member;
 * - another kind of focus (a lane, a node…) is not shown here and travels as from=;
 * - a scope alone is not a place in Agents: the frame keeps its own link.
 */
export { domainOfMember }

export const agentsContext: ContextAdapter = {
  toContext(hash: string): WorldContext {
    const [route, query = ''] = hash.replace(/^#/, '').split('?')
    if (route !== 'collaboration') return {}
    const { exchange, member } = readCommunicationLook(query)
    const scope = domainOfMember(member)
    const letter = exchange?.startsWith('message:') ? exchange.slice('message:'.length) : undefined
    const line = member?.startsWith('thread:') ? member.slice('thread:'.length) : undefined
    const focus = letter ? { kind: 'letter' as const, id: letter } : line ? { kind: 'line' as const, id: line } : undefined
    return { ...(scope ? { scope } : {}), ...(focus ? { focus } : {}) }
  },
  hrefFor(ctx: WorldContext) {
    if (ctx.focus?.kind === 'letter') return { href: communicationHref('agents', 'message:' + ctx.focus.id), shown: true }
    if (ctx.focus?.kind === 'line') return { href: communicationHref('agents', null, 'thread:' + ctx.focus.id), shown: true }
    if (ctx.focus) return { href: communicationHref('agents'), shown: false }
    return null
  },
}
