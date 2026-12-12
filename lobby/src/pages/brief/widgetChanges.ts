import { type Change, connectionsAfter, formsAfter, type Host, HOST, hostWith, pluggedAfter, sysIn, type Read, type Reading, sourcesAfter, start, taken, unplugged, type WidgetForm } from 'bifrost-sdk/agents'
import type { Evaluation, Read as Answered } from './briefCells'
import type { ReadDef } from './briefReadList'
import { HOST_OF } from './plugged'
import { answerIn, readingsIn } from './systemReadings'

/*
 * The widgets agents put in by a call (widgetSystem.ts), and the applications they connected: the Lobby keeps the
 * changes itself (bifrost-sdk/serve), and what they leave is plugged in beside the blocks', on the page and in what
 * get_brief says.
 */

export const CHANGES_PATH = '/own/changes'
export const CHANGES_READ: ReadDef<Change[]> = {
  label: 'widget changes', path: CHANGES_PATH,
  // Who made one, as the map calls everyone.
  parse: body => { const c = (body as { changes?: Change[] } | null)?.changes; if (!Array.isArray(c)) throw new Error('widget changes: unexpected answer'); return c.map(x => ({ ...x, by: x.by.replace(/^thread:/, '') })) },
}

let on: { host: Host; of: string } | null = null
/** The engine standing on this Console's own widgets and what the changes left; nothing is done again for the same ones. */
export function standWith(changes: readonly Change[], on_?: string | null): readonly WidgetForm[] {
  // Which system the page is on: another plugged in is seen as its own whole (sys=; sdk-audit m_01M9KRBP5S).
  const sys = on_ !== undefined ? on_ : typeof location === 'undefined' ? null : sysIn(location.hash)
  const bare = HOST.unplugged, all = bare ? connectionsAfter(changes) : pluggedAfter(changes), now = JSON.stringify([sys, all])
  // Between two calls of one server's, a call of another's may have stood it on its own (bifrost-sdk, standOn).
  if (on?.host !== HOST || now !== on.of) { start(hostWith(bare ? unplugged(HOST_OF, bare) : HOST_OF, all, sys)); on = { host: HOST, of: now } }
  return bare ? [] : formsAfter(changes)
}
/** Numbers read now by the Lobby's server, by id: those sources put in here bring, which the platform does not keep. */
export const NUMBERS_PATH = '/own/gives/read'
/** The readings these forms show that a source put in here brings: a number made here, or one of another system's. */
export function sourced(changes: readonly Change[], forms: readonly WidgetForm[]): string[] {
  const src = sourcesAfter(changes)
  return [...new Set(forms.map(f => f.reading).filter(id => src.some(s => (s.source === 'number' && s.id === id) || ((s.source === 'openapi' || s.source === 'system') && id.startsWith(`${s.id}/`)))))]
}
/** The last change of a source: what they bring is another thing after it. */
export const sourcedAt = (changes: readonly Change[]): number => changes.filter(c => c.did !== 'right' && [c.before, c.after].some(f => f && 'source' in f)).at(-1)?.n ?? 0
/** The readings these forms show that a source brought and a change took out: dark, saying which change, until it is put back. */
export function takenOut(changes: readonly Change[], forms: readonly WidgetForm[]): Record<string, Read> {
  const now = new Set(sourced(changes, forms)), out: Record<string, Read> = {}
  const brought = (f: unknown, id: string) => { const s = f as { source?: string; id?: string } | null; return !!s && ((s.source === 'number' && s.id === id) || ((s.source === 'openapi' || s.source === 'system') && id.startsWith(`${s.id}/`))) }
  for (const id of new Set(forms.map(f => f.reading))) {
    if (now.has(id)) continue
    const c = [...changes].reverse().find(x => brought(x.before, id) || brought(x.after, id))
    if (c && !c.after) out[id] = { ok: false, why: `what gave it, ${c.id}, was taken out by change ${c.n}; put back, it is read again` }
  }
  return out
}
export const numbersRead = (ids: readonly string[]): ReadDef<Record<string, Read>> => ({
  label: 'numbers of the sources put in here', path: `${NUMBERS_PATH}?id=${ids.map(encodeURIComponent).join(',')}`,
  parse: body => { if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('numbers of the sources: unexpected answer'); return body as Record<string, Read> },
})
/** What these forms show, out of a readout that was or was not read, and what the Lobby's server read of the sources. */
export const shownBy = (forms: readonly WidgetForm[], e: Answered<Evaluation> | undefined, more: Readonly<Record<string, Read>> = {}): ReadonlyMap<string, Read> => new Map(forms.flatMap(f => (more[f.reading] ? [[f.reading, more[f.reading]!] as const] : e ? [[f.reading, readIn(f.reading, e, e.ok ? readingsIn(e.data) : [])] as const] : [])))
function readIn(id: string, e: Answered<Evaluation>, all: readonly Reading[]): Read {
  const of = all.find(r => r.id === id)
  if (!e.ok) return { ok: false, why: e.reason }
  try { const x = answerIn(id, e.data); return of ? taken(of, x) : { ok: true, answer: x } } catch (x) { return { ok: false, why: x instanceof Error ? x.message : String(x) } }
}
