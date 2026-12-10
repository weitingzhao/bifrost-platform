import { type Data, dayOf, plural, type Slot, slot, type Widget } from 'bifrost-sdk/agents'
import { domainOfSeat } from './scopeDomains'
import { type ScopeData, read } from './widgets/widget'

/*
 * What the ledgers and the audit know of a class that no widget of it does: whether rounds go faster, which lines have
 * none, and how this week's verdicts stand beside last week's. Each takes the place of the engine's own word.
 */

const day = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export function buildAside(ws: readonly Widget[], dom: string | null, of: Data): Slot[] {
  const d = of as ScopeData, rs = ws.flatMap(w => w.rounds ?? [])
  // A domain's: its lines with a round going on, added up by day. Today is not over, so it is left out.
  const own = dom == null ? [read(d.lines)?.daily ?? []] : rs.flatMap(r => (d.rounds.get(r.line)?.daily ? [d.rounds.get(r.line)!.daily!] : []))
  const daily = new Map<string, number>()
  for (const x of own.flat() as { day: string; items_done?: number }[]) if (x.items_done != null) daily.set(x.day, (daily.get(x.day) ?? 0) + x.items_done)
  const [prev, last] = [...daily].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-3, -1).map(([at, items_done]) => ({ day: at, items_done }))
  const none = (read(d.lines)?.lines ?? []).filter(l => !l.current_round).length
  return [
    ...(prev && last ? [slot('Better or worse', last.items_done === prev.items_done ? 'As fast' : last.items_done > prev.items_done ? 'Faster' : 'Slower', `${last.items_done} done on ${day(last.day)}, ${prev.items_done} the day before`)] : []),
    ...(dom == null && d.lines?.ok && !rs.some(r => r.delivered >= r.total) ? [slot('Who moves it', plural(none, 'line'), 'have no round, so nothing there has a date')] : []),
  ]
}

/** Fewer judged than this in either week and the two shares say nothing about each other. */
const ENOUGH = 5
/** The audit's verdicts of this week beside those of the week before. */
function weekOnWeek(dom: string | null, d: ScopeData): Slot {
  const all = (read(d.verdicts)?.readings ?? []).filter(r => r.name === 'audit_conclusions')
  if (!d.verdicts?.ok || all.some(r => r.value == null)) return slot('Better or worse', null, 'the verdicts were not read')
  const rows = all.filter(r => (dom == null || domainOfSeat(r.labels?.line ?? '') === dom))
  const week = (of: 'value' | 'prev') => { const n = (...said: string[]) => rows.filter(r => said.includes((of === 'prev' ? r.prev_labels ?? r.labels : r.labels)?.verdict ?? '')).reduce((a, r) => a + (r[of] ?? 0), 0); return { met: n('达到'), of: n('达到', '部分', '没达到') } }
  const now = week('value'), was = week('prev'), few = (n: number) => (n ? `only ${n}` : 'nothing was')
  if (was.of < ENOUGH || now.of < ENOUGH) return slot('Better or worse', null, was.of < ENOUGH ? `${few(was.of)} judged the week before` : `${few(now.of)} judged this week`)
  const a = now.met * was.of, b = was.met * now.of
  return slot('Better or worse', a === b ? 'The same' : a > b ? 'Better' : 'Worse', `${now.met} of ${now.of} came true, ${was.met} of ${was.of} the week before`)
}

export function historyAside(_ws: readonly Widget[], dom: string | null, of: Data): Slot[] {
  const d = of as ScopeData
  const lines = (read(d.lines)?.lines ?? []).filter(l => dom == null || domainOfSeat(l.id) === dom).map(l => l.acceptance as { verify_overdue?: number; next_verify_due?: string | null } | undefined)
  const over = lines.reduce((n, a) => n + (a?.verify_overdue ?? 0), 0), next = lines.map(a => a?.next_verify_due).filter((x): x is string => !!x).sort()[0]
  return [weekOnWeek(dom, d), !d.lines?.ok ? slot('Who moves it', null, 'the ledger was not read') : slot('Who moves it', 'Audit', over ? `${plural(over, 'check')} overdue${next ? `, the next due ${dayOf(next)}` : ''}` : next ? `next check due ${dayOf(next)}` : 'no check is booked')]
}
