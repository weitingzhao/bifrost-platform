import { type Change, formsAfter, hostWith } from '../../sdk/agents/calls'
import type { WidgetForm } from '../../sdk/form'
import { start } from '../../sdk/host'
import type { Read, Reading } from '../../sdk/reading'
import type { Evaluation, Read as Answered } from './briefCells'
import type { ReadDef } from './briefReadList'
import { HOST_OF } from './plugged'
import { answerIn, readingsIn } from './systemReadings'

/*
 * The widgets agents put in by a call (widgetSystem.ts): the platform keeps the changes, and what they leave is plugged
 * in beside the blocks', on the page and in what get_brief says.
 */

export const CHANGES_PATH = '/api/v1/agentrt/brief/widgets'
export const CHANGES_READ: ReadDef<Change[]> = {
  label: 'widget changes', engine: { group: 'agents', name: 'brief-widgets', params: {} },
  parse: body => { const c = (body as { changes?: Change[] } | null)?.changes; if (!Array.isArray(c)) throw new Error('widget changes: unexpected answer'); return c },
}

let on = '[]'
/** The engine standing on this Console's own widgets and what the changes left; nothing is done again for the same ones. */
export function standWith(changes: readonly Change[]): readonly WidgetForm[] {
  const forms = formsAfter(changes.map(c => ({ ...c, by: c.by.replace(/^thread:/, '') }))), now = JSON.stringify(forms)
  if (now !== on) { on = now; start(hostWith(HOST_OF, forms)) }
  return forms
}
/** What these forms show, out of a readout that was or was not read. */
export const shownBy = (forms: readonly WidgetForm[], e: Answered<Evaluation> | undefined): ReadonlyMap<string, Read> => new Map(e ? forms.map(f => [f.reading, readIn(f.reading, e, e.ok ? readingsIn(e.data) : [])] as const) : [])
function readIn(id: string, e: Answered<Evaluation>, all: readonly Reading[]): Read {
  const of = all.find(r => r.id === id)
  if (!e.ok) return { ok: false, why: e.reason }
  try { return { ok: true, answer: answerIn(id, e.data), ...(of ? { of } : {}) } } catch (x) { return { ok: false, why: x instanceof Error ? x.message : String(x) } }
}
