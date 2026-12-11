import { type Change, connectionsAfter, formsAfter, type Host, HOST, hostWith, pluggedAfter, type Read, type Reading, start, taken, unplugged, type WidgetForm } from 'bifrost-sdk/agents'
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
export function standWith(changes: readonly Change[]): readonly WidgetForm[] {
  const bare = HOST.unplugged, all = bare ? connectionsAfter(changes) : pluggedAfter(changes), now = JSON.stringify(all)
  // Between two calls of one server's, a call of another's may have stood it on its own (bifrost-sdk, standOn).
  if (on?.host !== HOST || now !== on.of) { start(hostWith(bare ? unplugged(HOST_OF, bare) : HOST_OF, all)); on = { host: HOST, of: now } }
  return bare ? [] : formsAfter(changes)
}
/** What these forms show, out of a readout that was or was not read. */
export const shownBy = (forms: readonly WidgetForm[], e: Answered<Evaluation> | undefined): ReadonlyMap<string, Read> => new Map(e ? forms.map(f => [f.reading, readIn(f.reading, e, e.ok ? readingsIn(e.data) : [])] as const) : [])
function readIn(id: string, e: Answered<Evaluation>, all: readonly Reading[]): Read {
  const of = all.find(r => r.id === id)
  if (!e.ok) return { ok: false, why: e.reason }
  try { const x = answerIn(id, e.data); return of ? taken(of, x) : { ok: true, answer: x } } catch (x) { return { ok: false, why: x instanceof Error ? x.message : String(x) } }
}
