import type { ControlRoomModel, ReadEvidence, SignalItem } from '@bifrost/ui/city/observation'
import type { StatusWord } from '@bifrost/ui/city/world'
import type { BusContract } from '@/domains/foundation/bus/busNextgen'
import type { BusObserve } from '@/domains/foundation/bus/busNerve'
import type { BusClientsResponse } from '@/domains/foundation/bus/useBusStream'
import { traceTimeline, type BusTraceResponse } from '@/domains/foundation/bus/busTrace'
import type { SeatRow } from '@/domains/coordination/communication/seatRoster'
import { unreadPlain } from './plain'

type Get = (path: string) => Promise<unknown>
/** A topic's newest event of the window as bus/observe gives it (listening.topics[].last_event). */
type LastEvent = { id: string; at: string }
const lastOf = (t: unknown): LastEvent | undefined => (t as { last_event?: LastEvent }).last_event
export type FlowsRaw = { contract?: BusContract; clients?: BusClientsResponse; observe?: BusObserve; seats?: { seats?: SeatRow[] }; traces?: Record<string, BusTraceResponse | string> }
/** At most this many journeys are read per refresh: only topics that need a look are traced. */
export const MAX_TRACES = 8
const SOURCES = { contract: '/api/v1/bus/contract', clients: '/api/v1/bus/clients?hours=24', observe: '/api/v1/bus/observe?hours=24', seats: '/api/v1/catalog/seats' } as const

/** Flows' reads: the communication line's three bus routes, each read as answered (a failed one stays unknown). */
export async function readFlows(get: Get): Promise<{ raw: FlowsRaw; evidence: Record<string, ReadEvidence[]> }> {
  const evidence: Record<string, ReadEvidence[]> = {}, raw: FlowsRaw = {}
  await Promise.all((Object.keys(SOURCES) as (keyof typeof SOURCES)[]).map(async k => {
    const receivedAt = new Date().toISOString()
    try {
      const v = await get(SOURCES[k]) as { generated_at?: string }
      ;(raw as Record<string, unknown>)[k] = v
      evidence['flows:' + k] = [{ source: SOURCES[k], outcome: 'read', receivedAt, evaluatedAt: v.generated_at, detail: 'Bus route, read as answered' }]
    } catch (e) {
      evidence['flows:' + k] = [{ source: SOURCES[k], outcome: 'error', receivedAt, detail: String(e) }]
    }
  }))
  // The newest event's journey (bus/trace) for each topic that needs a look: published with nobody hearing it, or
  // read by a client the roster calls lost or undeclared.
  const bad = new Set((raw.clients?.clients ?? []).filter(c => c.status === 'lost' || c.status === 'new').map(c => c.name))
  const readers = new Map((raw.contract?.topics ?? []).map(t => [t.type, t.consumers]))
  const pick = (raw.observe?.listening?.topics ?? []).filter(t => lastOf(t) && ((t.published > 0 && t.heard === 0) || (readers.get(t.type) ?? []).some(r => bad.has(r)))).slice(0, MAX_TRACES)
  if (pick.length) raw.traces = {}
  await Promise.all(pick.map(async t => {
    const id = lastOf(t)!.id, source = '/api/v1/bus/trace?id=' + encodeURIComponent(id), receivedAt = new Date().toISOString()
    try {
      raw.traces![t.type] = await get(source) as BusTraceResponse
      evidence['flows:trace:' + t.type] = [{ source, outcome: 'read', receivedAt, detail: `Journey of ${id}` }]
    } catch (e) {
      raw.traces![t.type] = String(e)
      evidence['flows:trace:' + t.type] = [{ source, outcome: 'error', receivedAt, detail: String(e) }]
    }
  }))
  return { raw, evidence }
}

/** A client's status as the bus roster says it: lost is red, a name that came undeclared is yellow, idle (nothing yet) is quiet. */
const CLIENT_WORD: Record<string, StatusWord> = { active: 'ok', lost: 'fail', new: 'warn', idle: 'boundary' }
const clientWord = (s: string | undefined): StatusWord => (s && CLIENT_WORD[s]) || 'unknown'
/** Worst first, as the board ranks them; quiet-by-design sits just above ok. */
const RANK: Record<StatusWord, number> = { fail: 5, warn: 4, unknown: 3, pending: 2, info: 1, boundary: 0.5, ok: 0 }
const worstOf = (ws: StatusWord[]): StatusWord => ws.reduce<StatusWord>((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok')
/** A time on the operator's clock (America/Chicago); the text as given when it does not parse. */
const clock = (iso: string) => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? iso : t.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }) }
/**
 * A seat's id as the board can show it: the seat roster's short name for the thread sitting it (catalog/seats), else
 * a thread's first 8 characters, any other id as it is.
 */
function seatNamer(rows: readonly SeatRow[] = []) {
  const byThread = new Map(rows.filter(r => r.thread).map(r => [r.thread!.replace(/^thread:/, ''), r.name || r.seat]))
  return (id: string) => byThread.get(id.replace(/^thread:/, '')) ?? (id.startsWith('thread:local_') ? id.slice(13, 21) : id)
}
const ago = (iso?: string) => { const t = Date.parse(iso ?? ''); if (!Number.isFinite(t)) return 'unknown'; const m = Math.round((Date.now() - t) / 60000); return m < 120 ? `${m} min` : `${Math.round(m / 60)} h` }

/**
 * Flows (Signals' second layer): who publishes, who listens, where it breaks. Everything is from the three bus
 * routes; only "Needs a look" is open (lost or undeclared readers, topics published with nobody hearing, letters
 * left unanswered, oldest first), the rest is folded. Publish→receipt latency per topic is not offered by any
 * route and is said so in the notes. A topic that needs a look also shows its newest event's journey (bus/trace).
 */
export function flowsOf(f: { raw: FlowsRaw; evidence: Record<string, readonly ReadEvidence[]> } | undefined): ControlRoomModel | undefined {
  if (!f) return undefined
  const { contract, clients, observe } = f.raw, ev = (k: string) => f.evidence['flows:' + k] ?? []
  const items: SignalItem[] = []
  const status = new Map((clients?.clients ?? []).map(c => [c.name, c]))
  const listen = new Map((observe?.listening?.topics ?? []).map(t => [t.type, t]))

  for (const c of clients?.clients ?? []) {
    const word = clientWord(c.status)
    const lamps = [{ label: 'status', word, detail: `${c.status}${c.declared ? '' : ' (not declared)'}` }, { label: 'receipts 24h', word: c.receipts > 0 ? 'ok' as StatusWord : 'boundary' as StatusWord, detail: String(c.receipts) }]
    const bad = word === 'fail' || word === 'warn'
    items.push({ id: 'flows:client:' + c.name, stage: bad ? 'look' : 'readers', name: c.name, word, lamps,
      plain: c.status === 'lost' ? `Lost: nothing read within ${c.lost_after ?? 'its limit'}` : c.status === 'new' ? 'Reads without being declared' : c.status === 'idle' ? 'Declared, nothing to read yet' : `Last seen ${ago(c.last_seen)} ago`,
      source: `${c.name}: ${c.status} · kind ${c.kind ?? 'unknown'} · last seen ${c.last_seen ?? 'never'} · ${c.receipts} receipts in ${clients?.hours ?? '?'}h${c.note ? ' · ' + c.note : ''}`, evidence: ev('clients') })
  }
  if (!clients) items.push({ id: 'flows:@clients', stage: 'look', name: 'Bus clients', word: 'unknown', plain: unreadPlain('Who listens', ev('clients')), source: ev('clients')[0]?.detail, evidence: ev('clients') })

  for (const t of contract?.topics ?? []) {
    const heard = listen.get(t.type)
    const readers = t.consumers.map(r => ({ label: r, word: status.has(r) ? clientWord(status.get(r)!.status) : 'unknown' as StatusWord, detail: status.get(r)?.status ?? 'not on the client roster' }))
    const published = heard?.published
    const unheard = published != null && published > 0 && heard!.heard === 0
    const last = heard ? lastOf(heard) : undefined, trace = f.raw.traces?.[t.type]
    const lamps = [{ label: 'published 24h', word: (published == null ? 'unknown' : published > 0 ? 'ok' : 'boundary') as StatusWord, detail: published == null ? 'not counted' : String(published) },
      ...(unheard ? [{ label: 'heard', word: 'warn' as StatusWord, detail: 'nobody heard it' }] : []), ...readers,
      ...(trace ? [journeyLamp(last!, trace)] : [])]
    const word = worstOf(lamps.map(l => l.word))
    items.push({ id: 'flows:topic:' + t.type, stage: word === 'fail' || word === 'warn' ? 'look' : 'topics', name: t.type, word, lamps,
      plain: readers.some(r => r.word === 'fail') ? 'A reader of it is lost' : unheard ? `Published ${published} in 24h, nobody heard` : readers.some(r => r.word === 'warn') ? 'A reader of it is not declared' : `From ${t.publisher}${t.domain ? ' (' + t.domain + ')' : ''} to ${t.consumers.length} reader(s)`,
      source: `${t.type} v${t.version} · publisher ${t.publisher} · domain ${t.domain ?? 'not declared'} · readers ${t.consumers.join(', ') || 'none declared'} · published ${published ?? 'not counted'} · heard ${heard?.heard ?? 'not counted'}${last ? ` · last event ${last.id} at ${clock(last.at)}` : ''}`,
      evidence: [...ev('contract'), ...ev('observe'), ...ev('trace:' + t.type)] })
  }
  if (!contract) items.push({ id: 'flows:@contract', stage: 'look', name: 'Bus contract', word: 'unknown', plain: unreadPlain('Who publishes what', ev('contract')), source: ev('contract')[0]?.detail, evidence: ev('contract') })

  // Unanswered letters and asks, one group per recipient (oldest first), one lamp per sender.
  const seat = seatNamer(f.raw.seats?.seats)
  const open = (observe?.links ?? []).filter(l => l.unacked > 0 || (l.open_asks ?? 0) > 0)
  const oldest = (l: (typeof open)[number]) => l.oldest_open ?? l.oldest_ask ?? ''
  const byTo = new Map<string, typeof open>()
  for (const l of open) byTo.set(l.to, [...(byTo.get(l.to) ?? []), l])
  const firstOf = (ls: typeof open) => ls.reduce((x, y) => (oldest(y) < oldest(x) ? y : x))
  for (const [to, ls] of [...byTo].sort((a, b) => oldest(firstOf(a[1])).localeCompare(oldest(firstOf(b[1]))))) {
    const first = firstOf(ls), unanswered = ls.reduce((n, l) => n + l.unacked, 0)
    items.push({ id: `flows:to:${to}`, stage: 'look', name: `→ ${seat(to)}`, word: 'warn',
      lamps: ls.map(l => ({ label: `from ${seat(l.from)}`, word: 'warn' as StatusWord, detail: `${l.unacked} of ${l.count} ${l.kind}s unanswered${l.open_asks ? `, ${l.open_asks} asks open` : ''}, oldest ${ago(oldest(l))} ago` })),
      plain: `${unanswered} unanswered from ${ls.length === 1 ? seat(first.from) : `${ls.length} senders`}, oldest ${ago(oldest(first))} ago`,
      source: ls.map(l => `${l.from} → ${l.to} (${l.kind}): ${l.count} in ${observe?.hours ?? '?'}h · unanswered ${l.unacked} · oldest ${l.oldest_open ?? 'none'} · reply p50 ${l.ack_p50_s ?? 'not measured'} s`).join(' · '),
      evidence: [...ev('observe'), ...ev('seats')] })
  }
  if (!observe) items.push({ id: 'flows:@observe', stage: 'look', name: 'Bus observe', word: 'unknown', plain: unreadPlain('Waits and listening', ev('observe')), source: ev('observe')[0]?.detail, evidence: ev('observe') })

  // The page keeps the numbers; why each one is missing sits behind the "?" (notesWhy).
  const unmeasured = [{ what: 'publish→receipt latency per topic', why: 'no route offers it' }, ...(observe?.unmeasured ?? [])]
  const notes = [...(observe?.rate ? [`${observe.rate.per_minute.toFixed(1)} events a minute over ${observe.rate.minutes} min`] : []), `${unmeasured.length} not measured`]
  const notesWhy = unmeasured.map(u => `${u.what}: ${u.why}`)
  return { stages: [{ id: 'look', label: 'Needs a look' }, { id: 'topics', label: 'Topics', folded: true }, { id: 'readers', label: 'Readers', folded: true }], items, trends: [], notes, notesWhy }
}

/**
 * The newest event's journey as one lamp: ledger written, published to the stream, each receipt (bus/trace, drawn by
 * traceTimeline). Green when every step was found, yellow when one is missing (its reason in the detail), unknown when
 * the journey could not be read.
 */
function journeyLamp(last: LastEvent, trace: BusTraceResponse | string): NonNullable<SignalItem['lamps']>[number] {
  if (typeof trace === 'string') return { label: 'last event', word: 'unknown', detail: `${last.id}: journey not read (${trace})` }
  const rows = traceTimeline(trace)
  const steps = rows.map(r => r.missing ? `${r.consumer ?? r.label} missing${r.note ? ' (' + r.note + ')' : ''}` : `${r.consumer ?? r.label}${r.delta ? ' ' + r.delta : ''}`)
  return { label: 'last event', word: rows.some(r => r.missing) ? 'warn' : 'ok', detail: `${last.id} at ${clock(last.at)}: ${steps.join(', ')}` }
}
