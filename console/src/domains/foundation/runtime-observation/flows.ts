import type { ControlRoomModel, ReadEvidence, SignalItem } from '@bifrost/ui/city/observation'
import type { StatusWord } from '@bifrost/ui/city/world'
import { movedWithoutEvidence, problemProofText, type BusContract, type BusNextgen } from '@/domains/foundation/bus/busNextgen'
import { ageText, countsLine, openCases, type BusProblems, type ProblemCase } from '@/domains/foundation/bus/busProblems'
import type { BusEffect } from '@/domains/foundation/bus/busEffect'
import { isDeaf, type BusObserve } from '@/domains/foundation/bus/busNerve'
import type { BusClientsResponse } from '@/domains/foundation/bus/useBusStream'
import { traceTimeline, type BusTraceResponse } from '@/domains/foundation/bus/busTrace'
import type { SeatRow } from '@/domains/coordination/communication/seatRoster'
import { unreadPlain } from './plain'

type Get = (path: string) => Promise<unknown>
/** A topic's newest event of the window as bus/observe gives it (listening.topics[].last_event). */
type LastEvent = { id: string; at: string }
const lastOf = (t: unknown): LastEvent | undefined => (t as { last_event?: LastEvent }).last_event
export type FlowsRaw = { contract?: BusContract; clients?: BusClientsResponse; observe?: BusObserve; seats?: { seats?: SeatRow[] }; nextgen?: BusNextgen; problems?: BusProblems; effect?: BusEffect; traces?: Record<string, BusTraceResponse | string> }
/** At most this many journeys are read per refresh: only topics that need a look are traced. */
export const MAX_TRACES = 8
const SOURCES = { contract: '/api/v1/bus/contract', clients: '/api/v1/bus/clients?hours=24', observe: '/api/v1/bus/observe?hours=24', seats: '/api/v1/catalog/seats', nextgen: '/api/v1/bus/nextgen', problems: '/api/v1/bus/problems', effect: '/api/v1/bus/effect' } as const

/** Flows' reads: the communication line's bus routes and the seat roster, each read as answered (a failed one stays unknown). */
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
  const pick = (raw.observe?.listening?.topics ?? []).filter(t => lastOf(t) && (isDeaf(t) || (readers.get(t.type) ?? []).some(r => bad.has(r)))).slice(0, MAX_TRACES)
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
    // A display-only topic (published to be watched) is never called unheard.
    const unheard = isDeaf(heard)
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
  items.push(...generationItems(f.raw.nextgen, ev('nextgen')), ...problemItems(f.raw.problems, ev('problems')), ...effectItems(f.raw.effect, ev('effect')))
  return { stages: [{ id: 'look', label: 'Needs a look' }, { id: 'topics', label: 'Topics', folded: true }, { id: 'readers', label: 'Readers', folded: true },
    { id: 'generation', label: 'Generation', folded: true }, { id: 'problems', label: 'Problem loop', folded: true }, { id: 'effect', label: 'Effect', folded: true }], items, trends: [], notes, notesWhy }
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

type Ev = readonly ReadEvidence[]
const unread = (id: string, name: string, what: string, e: Ev): SignalItem => ({ id, stage: 'look', name, word: 'unknown', plain: unreadPlain(what, e), source: e[0]?.detail, evidence: [...e] })

/**
 * The bus's change of generation (bus/nextgen): one group per step of the switch (cut over, proven running here, old
 * roads retired), the problem channels, and every reader the register calls moved with no recent run on its new
 * source (yellow, in "Needs a look": not finished, whatever the register says).
 */
export function generationItems(n: BusNextgen | undefined, e: Ev): SignalItem[] {
  if (!n) return [unread('flows:@nextgen', 'Bus generation', 'The change of generation', e)]
  const p = n.progress, items: SignalItem[] = []
  items.push({ id: 'flows:gen:progress', stage: 'generation', name: 'Switch', word: 'info',
    plain: `${p.retired} retired, ${p.to_go} to go (${p.now} of ${p.start} channels left, target ${p.target})`,
    source: `start ${p.start} · now ${p.now} · target ${p.target} · retired ${p.retired} · to go ${p.to_go}` + p.counts.map(c => ` · ${c.disposition} ${c.retired}/${c.total} retired`).join('')
      + n.baselines.map(b => ` · baseline ${b.label} ${b.value ?? b.unmeasured ?? 'not measured'} at ${clock(b.at)}`).join(''), evidence: [...e] })
  for (const st of p.steps ?? []) {
    const unproven = st.unproven ?? []
    const lamps = [{ label: 'cut over', word: (st.cut >= st.total ? 'ok' : 'pending') as StatusWord, detail: `${st.cut} of ${st.total}` },
      { label: 'proven here', word: (st.proven >= st.cut ? (st.cut > 0 ? 'ok' : 'pending') : 'warn') as StatusWord, detail: `${st.proven} of ${st.cut} cut over${unproven.length ? '; not proven: ' + unproven.join(', ') : ''}` },
      { label: 'old roads retired', word: (st.retired > 0 ? 'ok' : 'pending') as StatusWord, detail: String(st.retired) },
      ...(st.unmeasured ? [{ label: 'unmeasured', word: 'unknown' as StatusWord, detail: String(st.unmeasured) }] : [])]
    const word = worstOf(lamps.map(l => l.word))
    items.push({ id: 'flows:gen:step:' + st.step, stage: word === 'warn' ? 'look' : 'generation', name: st.label, word, lamps,
      plain: unproven.length ? `${unproven.length} cut over, not proven running here` : `${st.cut} of ${st.total} cut over, ${st.proven} proven`,
      source: `${st.step}: total ${st.total} · cut ${st.cut} · proven ${st.proven} · unmeasured ${st.unmeasured} · retired ${st.retired}`, evidence: [...e] })
  }
  if (n.problems) {
    const q = n.problems
    items.push({ id: 'flows:gen:problems', stage: 'generation', name: 'Problem channels', word: q.done ? 'ok' : 'pending',
      plain: `${q.connected} of ${q.live} connected · ${problemProofText(q)}`,
      source: `live ${q.live} · connected ${q.connected} · proven ${q.proven} · drilled ${q.drilled ?? 0} · unmeasured ${q.unmeasured} · pending ${q.pending} · to do ${q.todo} · deleted ${q.deleted}`
        + (q.open.length ? ` · open: ${q.open.join(', ')}` : '') + (q.unproven.length ? ` · not proven: ${q.unproven.join(', ')}` : ''), evidence: [...e] })
  }
  for (const g of n.readers) for (const r of g.readers) {
    if (!movedWithoutEvidence(r)) continue
    items.push({ id: 'flows:gen:reader:' + r.id, stage: 'look', name: r.id, word: 'warn',
      plain: `Marked moved, ${r.evidence?.last_seen ? 'last ran ' + ago(r.evidence.last_seen) + ' ago' : 'no run in 7 days'} on the new source`,
      source: `${g.title}: ${r.what} · status ${r.status}${r.owner ? ' · owner ' + r.owner : ''} · evidence ${r.evidence?.state} · runs 7d ${r.evidence?.runs_7d ?? 0}${r.note ? ' · ' + r.note : ''}`, evidence: [...e] })
  }
  return items
}

/** A case's state as the Bus page drew it: not acknowledged is red, seen or judged and not closed is yellow. */
const CASE_WORD: Record<ProblemCase['state'], StatusWord> = { sent: 'fail', seen: 'warn', judged: 'warn', closed: 'ok' }

/**
 * The problem loop (bus/problems): the counts in one group, then the open cases one group per receiver (oldest letter
 * first), one lamp per case; a receiver with a case not acknowledged goes to "Needs a look". Each letter the loop
 * could not read as a problem is yellow in "Needs a look".
 */
const CASE_STATES = ['sent', 'seen', 'judged'] as const
const CASE_LABEL: Record<(typeof CASE_STATES)[number], string> = { sent: 'not seen', seen: 'seen', judged: 'judged' }
export function problemItems(p: BusProblems | undefined, e: Ev, now = Date.now()): SignalItem[] {
  if (!p) return [unread('flows:@problems', 'Problem loop', 'The problem loop', e)]
  const items: SignalItem[] = [{ id: 'flows:problems', stage: 'problems', name: 'Problem loop', word: p.counts.open > 0 ? 'pending' : 'ok',
    plain: `${p.counts.open} open, ${p.counts.closed} closed since ${clock(p.since)}`, source: countsLine(p.counts), evidence: [...e] }]
  const byReceiver = new Map<string, ProblemCase[]>()
  for (const c of openCases(p.cases)) byReceiver.set(c.receiver, [...(byReceiver.get(c.receiver) ?? []), c])
  for (const [receiver, cs] of byReceiver) {
    const word = worstOf(cs.map(c => CASE_WORD[c.state]))
    const n = (st: ProblemCase['state']) => cs.filter(c => c.state === st).length
    items.push({ id: 'flows:problems:to:' + receiver, stage: word === 'fail' ? 'look' : 'problems', name: `Problems → ${seatShort(receiver)}`, word,
      // One lamp per state a case is in, not one per case: a receiver with 160 open cases would stretch the board.
      // Each case stays in source (opened).
      lamps: CASE_STATES.filter(st => n(st) > 0).map(st => {
        const oldest = cs.find(c => c.state === st)!
        return { label: `${CASE_LABEL[st]} ×${n(st)}`, word: CASE_WORD[st], detail: `oldest letter ${ageText(oldest.letter_at, now)} ago (${oldest.kind}: ${oldest.subject}, ${oldest.event})` }
      }),
      plain: `${cs.length} open: ${n('sent')} not seen, ${n('seen')} seen, ${n('judged')} judged; oldest ${ageText(cs[0].letter_at, now)} ago`,
      source: cs.map(c => `${c.kind} ${c.subject} · ${c.event} · row ${c.row} · letter ${clock(c.letter_at)} · seen ${c.acked_at ? clock(c.acked_at) : 'no'} · ${c.state}${c.verdict ? ` ${c.verdict}/${c.outcome} by ${c.verdict_by}` : ''}${c.ref ? ' · ' + c.ref : ''}`).join(' · '), evidence: [...e] })
  }
  for (const i of p.invalid) {
    items.push({ id: 'flows:problem:invalid:' + i.message_id, stage: 'look', name: `Problem letter from ${seatShort(i.sender)}`, word: 'warn',
      plain: `Not counted: ${i.problem}`, source: `${i.message_id} at ${clock(i.at)}${i.summary ? ' · ' + i.summary : ''} · ${i.problem}`, evidence: [...e] })
  }
  return items
}
/** A thread's first 8 characters, any other id as it is (the roster is not read for these). */
const seatShort = (id: string) => id.startsWith('thread:local_') ? id.slice(13, 21) : id

/** What the bus's work does (bus/effect): one group per reading, the engine's words for its value; not taken is unknown with why. */
export function effectItems(f: BusEffect | undefined, e: Ev): SignalItem[] {
  if (!f) return [unread('flows:@effect', 'Bus effect', 'What the bus does', e)]
  return f.rows.map(r => ({ id: 'flows:effect:' + r.key, stage: 'effect', name: r.label, word: (r.unmeasured ? 'unknown' : 'info') as StatusWord,
    plain: r.unmeasured ? `Not measured: ${r.unmeasured}` : (r.value ?? r.how) + (r.before ? ` (before: ${r.before})` : ''),
    source: `${r.how}${r.items?.length ? ' · ' + r.items.map(i => `${i.what}${i.when ? ' ' + i.when : ''}${i.n != null ? ' ×' + i.n : ''}${i.ref ? ' (' + i.ref + ')' : ''}`).join(' · ') : ''}`, evidence: [...e] }))
}
