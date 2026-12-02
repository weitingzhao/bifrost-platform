import type { ControlRoomModel, ReadEvidence, SignalItem } from '@bifrost/ui/city/observation'
import type { StatusWord } from '@bifrost/ui/city/world'
import type { BusContract } from '@/domains/foundation/bus/busNextgen'
import type { BusObserve } from '@/domains/foundation/bus/busNerve'
import type { BusClientsResponse } from '@/domains/foundation/bus/useBusStream'

type Get = (path: string) => Promise<unknown>
export type FlowsRaw = { contract?: BusContract; clients?: BusClientsResponse; observe?: BusObserve }
const SOURCES = { contract: '/api/v1/bus/contract', clients: '/api/v1/bus/clients?hours=24', observe: '/api/v1/bus/observe?hours=24' } as const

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
  return { raw, evidence }
}

/** A client's status as the bus roster says it: lost is red, a name that came undeclared is yellow, idle (nothing yet) is quiet. */
const CLIENT_WORD: Record<string, StatusWord> = { active: 'ok', lost: 'fail', new: 'warn', idle: 'boundary' }
const clientWord = (s: string | undefined): StatusWord => (s && CLIENT_WORD[s]) || 'unknown'
/** A seat's id as the board can show it: a thread's first 8 characters, any other id as it is. */
const seat = (id: string) => id.startsWith('thread:local_') ? id.slice(13, 21) : id
const ago = (iso?: string) => { const t = Date.parse(iso ?? ''); if (!Number.isFinite(t)) return 'unknown'; const m = Math.round((Date.now() - t) / 60000); return m < 120 ? `${m} min` : `${Math.round(m / 60)} h` }

/**
 * Flows (Signals' second layer): who publishes, who listens, where it breaks. Everything is from the three bus
 * routes; only "Needs a look" is open (lost or undeclared readers, topics published with nobody hearing, letters
 * left unanswered, oldest first), the rest is folded. Publish→receipt latency per topic is not offered by any
 * route and is said so in the notes.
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
  if (!clients) items.push({ id: 'flows:@clients', stage: 'look', name: 'Bus clients', word: 'unknown', plain: 'Who listens could not be read', source: ev('clients')[0]?.detail, evidence: ev('clients') })

  for (const t of contract?.topics ?? []) {
    const heard = listen.get(t.type)
    const readers = t.consumers.map(r => ({ label: r, word: status.has(r) ? clientWord(status.get(r)!.status) : 'unknown' as StatusWord, detail: status.get(r)?.status ?? 'not on the client roster' }))
    const published = heard?.published
    const unheard = published != null && published > 0 && heard!.heard === 0
    const lamps = [{ label: 'published 24h', word: (published == null ? 'unknown' : published > 0 ? 'ok' : 'boundary') as StatusWord, detail: published == null ? 'not counted' : String(published) },
      ...(unheard ? [{ label: 'heard', word: 'warn' as StatusWord, detail: 'nobody heard it' }] : []), ...readers]
    const word: StatusWord = unheard ? 'warn' : readers.some(r => r.word === 'fail') ? 'fail' : 'ok'
    items.push({ id: 'flows:topic:' + t.type, stage: word === 'ok' ? 'topics' : 'look', name: t.type, word, lamps,
      plain: unheard ? `Published ${published} in 24h, nobody heard` : word === 'fail' ? 'A reader of it is lost' : `From ${t.publisher}${t.domain ? ' (' + t.domain + ')' : ''} to ${t.consumers.length} reader(s)`,
      source: `${t.type} v${t.version} · publisher ${t.publisher} · domain ${t.domain ?? 'not declared'} · readers ${t.consumers.join(', ') || 'none declared'} · published ${published ?? 'not counted'} · heard ${heard?.heard ?? 'not counted'}`,
      evidence: [...ev('contract'), ...ev('observe')] })
  }
  if (!contract) items.push({ id: 'flows:@contract', stage: 'look', name: 'Bus contract', word: 'unknown', plain: 'Who publishes what could not be read', source: ev('contract')[0]?.detail, evidence: ev('contract') })

  const open = (observe?.links ?? []).filter(l => l.unacked > 0 || (l.open_asks ?? 0) > 0).sort((a, b) => (a.oldest_open ?? a.oldest_ask ?? '').localeCompare(b.oldest_open ?? b.oldest_ask ?? ''))
  for (const l of open) items.push({ id: `flows:link:${l.from}>${l.to}:${l.kind}`, stage: 'look', name: `→ ${seat(l.to)}`, word: 'warn',
    lamps: [{ label: 'unanswered', word: 'warn', detail: `${l.unacked} of ${l.count} ${l.kind}s` }, ...(l.open_asks ? [{ label: 'asks open', word: 'warn' as StatusWord, detail: `${l.open_asks}, oldest ${ago(l.oldest_ask)}` }] : [])],
    plain: `${l.unacked} unanswered from ${seat(l.from)}, oldest ${ago(l.oldest_open ?? l.oldest_ask)} ago`,
    source: `${l.from} → ${l.to} (${l.kind}): ${l.count} in ${observe?.hours ?? '?'}h · unanswered ${l.unacked} · oldest ${l.oldest_open ?? 'none'} · reply p50 ${l.ack_p50_s ?? 'not measured'} s`, evidence: ev('observe') })
  if (!observe) items.push({ id: 'flows:@observe', stage: 'look', name: 'Bus observe', word: 'unknown', plain: 'Waits and listening could not be read', source: ev('observe')[0]?.detail, evidence: ev('observe') })

  const notes = ['publish→receipt latency per topic: unknown (no route offers it)', ...(observe?.unmeasured ?? []).map(u => `${u.what}: unmeasured (${u.why})`)]
  if (observe?.rate) notes.unshift(`${observe.rate.per_minute.toFixed(1)} events a minute over ${observe.rate.minutes} min`)
  return { stages: [{ id: 'look', label: 'Needs a look' }, { id: 'topics', label: 'Topics', folded: true }, { id: 'readers', label: 'Readers', folded: true }], items, trends: [], notes }
}
