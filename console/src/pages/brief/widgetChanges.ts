import { type Change, formsAfter, hostWith, pluggedAfter, type Read, type Reading, start, taken, type WidgetForm } from 'bifrost-sdk/agents'
import type { Evaluation, Read as Answered } from './briefCells'
import type { ReadDef } from './briefReadList'
import { HOST_OF } from './plugged'
import { answerIn, readingsIn } from './systemReadings'

/*
 * The widgets agents put in by a call (widgetSystem.ts), and the applications they connected: the platform keeps the
 * changes, and what they leave is plugged in beside the blocks', on the page and in what get_brief says.
 */

export const CHANGES_PATH = '/api/v1/agentrt/brief/widgets'
export const CHANGES_READ: ReadDef<Change[]> = {
  label: 'widget changes', engine: { group: 'agents', name: 'brief-widgets', params: {} },
  // Who made one, as the map calls everyone.
  parse: body => { const c = (body as { changes?: Change[] } | null)?.changes; if (!Array.isArray(c)) throw new Error('widget changes: unexpected answer'); return c.map(x => ({ ...x, by: x.by.replace(/^thread:/, '') })) },
}

let on = '[]'
/** The engine standing on this Console's own widgets and what the changes left; nothing is done again for the same ones. */
export function standWith(changes: readonly Change[]): readonly WidgetForm[] {
  const all = pluggedAfter(changes), now = JSON.stringify(all)
  if (now !== on) { on = now; start(hostWith(HOST_OF, all)) }
  return formsAfter(changes)
}
/** What these forms show, out of a readout that was or was not read. */
export const shownBy = (forms: readonly WidgetForm[], e: Answered<Evaluation> | undefined): ReadonlyMap<string, Read> => new Map(e ? forms.map(f => [f.reading, readIn(f.reading, e, e.ok ? readingsIn(e.data) : [])] as const) : [])
function readIn(id: string, e: Answered<Evaluation>, all: readonly Reading[]): Read {
  const of = all.find(r => r.id === id)
  if (!e.ok) return { ok: false, why: e.reason }
  try { const x = answerIn(id, e.data); return of ? taken(of, x) : { ok: true, answer: x } } catch (x) { return { ok: false, why: x instanceof Error ? x.message : String(x) } }
}
