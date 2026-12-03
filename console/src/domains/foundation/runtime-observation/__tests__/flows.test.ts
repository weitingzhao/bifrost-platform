import { expect, it } from 'vitest'
import { flowsOf, readFlows } from '../flows'

// 决定 2026-12-02 (Bus joins Signals as Flows): every lamp comes from bus/contract, bus/clients and bus/observe;
// only what needs a look is open (lost or undeclared readers, topics nobody heard, unanswered letters, oldest
// first); per-topic latency is said unknown. Shapes as PROD answered on 2026-12-02.
it('opens only what needs a look and says the latency it cannot read', () => {
  const at = '2026-12-02T05:26:19Z'
  const ev = { 'flows:contract': [{ source: '/api/v1/bus/contract', outcome: 'read' as const, receivedAt: at }] }
  const m = flowsOf({ evidence: ev, raw: {
    contract: { topics: [
      { tenant: 'rocket', type: 'card.decided', version: 1, publisher: 'approvals', domain: 'approvals', guarantee: 'at-least-once', consumers: ['card-conclusions'] },
      { tenant: 'rocket', type: 'ci.verdict.changed', version: 1, publisher: 'ci', domain: 'verification', guarantee: 'at-least-once', consumers: ['sub-verdict-red-to-committer'] },
      { tenant: 'rocket', type: 'plan.noted', version: 1, publisher: 'plan', guarantee: 'at-least-once', consumers: [] },
    ], subscriptions: [], clients: [] },
    clients: { tenant: 'rocket', env: 'prod', hours: 24, clients: [
      { name: 'card-conclusions', kind: 'durable', declared: true, lost_after: '168h', receipts: 0, status: 'lost' },
      { name: 'sub-verdict-red-to-committer', kind: 'durable', declared: true, receipts: 262, status: 'active', last_seen: at },
      { name: 'sub-regression-to-introducer', kind: 'durable', declared: true, receipts: 0, status: 'idle' },
      { name: 'gate:events:mcp-wait', declared: false, receipts: 8, status: 'new', last_seen: at },
    ] },
    observe: { hours: 24, generated_at: at, seats: [], unmeasured: [], links: [
      { from: 'controller', to: 'thread:local_accccb4e-410c', kind: 'letter', count: 34, unacked: 3, oldest_open: '2026-12-02T02:24:46Z' },
      { from: 'seats', to: 'owner', kind: 'card', count: 7, unacked: 2, oldest_open: '2026-12-01T15:13:01Z' },
      { from: 'controller', to: 'thread:local_7de640c4', kind: 'letter', count: 25, unacked: 0 },
    ], listening: { hours: 24, topics: [{ type: 'plan.noted', published: 4, readers: [], heard: 0, followed: 0 }] } },
  } })!
  const stage = (id: string) => m.items.find(i => i.id === id)?.stage
  const word = (id: string) => m.items.find(i => i.id === id)?.word
  expect(m.stages.map(s => [s.id, !!s.folded])).toEqual([['look', false], ['topics', true], ['readers', true]])
  expect([stage('flows:client:card-conclusions'), word('flows:client:card-conclusions')]).toEqual(['look', 'fail'])
  expect([stage('flows:client:gate:events:mcp-wait'), word('flows:client:gate:events:mcp-wait')]).toEqual(['look', 'warn'])
  expect([stage('flows:client:sub-regression-to-introducer'), word('flows:client:sub-regression-to-introducer')]).toEqual(['readers', 'boundary'])
  expect([stage('flows:topic:card.decided'), word('flows:topic:card.decided')]).toEqual(['look', 'fail'])     // its reader is lost
  expect([stage('flows:topic:plan.noted'), m.items.find(i => i.id === 'flows:topic:plan.noted')?.plain]).toEqual(['look', 'Published 4 in 24h, nobody heard'])
  expect(stage('flows:topic:ci.verdict.changed')).toBe('topics')
  const letters = m.items.filter(i => i.id.startsWith('flows:to:')).map(i => i.name)
  expect(letters).toEqual(['→ owner', '→ accccb4e'])                                                     // oldest first; answered links stay out
  expect(m.notesWhy?.some(n => /latency per topic: no route offers it/.test(n))).toBe(true)
  expect(m.notes?.some(n => /not measured$/.test(n))).toBe(true)
})

// F3 (决定 2026-12-02): bus/observe gives each topic's newest event (last_event); a topic that needs a look shows that
// event's journey from bus/trace, a missing step yellow with the gate's reason. Shapes as PROD answered on 2026-12-02.
it('traces only topics that need a look and shows the newest event journey with its missing steps', async () => {
  const at = '2026-12-02T06:30:00Z'
  const reads: Record<string, unknown> = {
    '/api/v1/bus/contract': { topics: [
      { tenant: 'rocket', type: 'plan.noted', version: 1, publisher: 'plan', guarantee: 'at-least-once', consumers: [] },
      { tenant: 'rocket', type: 'ci.verdict.changed', version: 1, publisher: 'ci', guarantee: 'at-least-once', consumers: ['sub-verdict-red-to-committer'] },
    ], subscriptions: [], clients: [] },
    '/api/v1/bus/clients?hours=24': { tenant: 'rocket', env: 'prod', hours: 24, clients: [{ name: 'sub-verdict-red-to-committer', declared: true, receipts: 9, status: 'active' }] },
    '/api/v1/bus/observe?hours=24': { hours: 24, generated_at: at, seats: [], links: [], unmeasured: [], listening: { hours: 24, topics: [
      { type: 'plan.noted', published: 4, readers: [], heard: 0, followed: 0, last_event: { id: 'ev-257300', at } },
      { type: 'ci.verdict.changed', published: 9, readers: ['sub-verdict-red-to-committer'], heard: 9, followed: 9, last_event: { id: 'ev-257310', at } },
    ] } },
    '/api/v1/bus/trace?id=ev-257300': { id: 'ev-257300', type: 'plan.noted', subject: 's', actor: 'plan', cursor: '1.1', ref: '',
      steps: [{ step: 'ledger', at }, { step: 'stream', at: '2026-12-02T06:30:00.4Z', seq: 7 }] },
  }
  const asked: string[] = []
  const f = await readFlows(async path => { asked.push(path); if (!(path in reads)) throw new Error('HTTP 404'); return reads[path] })
  expect(asked.filter(p => p.includes('/bus/trace'))).toEqual(['/api/v1/bus/trace?id=ev-257300'])   // the heard topic is not traced
  const lamp = flowsOf(f)!.items.find(i => i.id === 'flows:topic:plan.noted')?.lamps?.find(l => l.label === 'last event')
  expect(lamp?.word).toBe('warn')
  expect(lamp?.detail).toMatch(/^ev-257300 at Dec 2, 00:30:00 CST: Ledger written, Published to NATS \+0\.400s, Receipt missing \(no consumer has received it yet\)$/)
})

// 决定 2026-12-02 (design review of Flows): two senders to one recipient read as one group with a lamp each, and a
// thread shows as its seat's short name from catalog/seats; a thread no seat names keeps its first 8 characters.
it('groups unanswered letters by recipient and names threads by their seat', () => {
  const at = '2026-12-02T23:00:00Z'
  const m = flowsOf({ evidence: {}, raw: {
    seats: { seats: [{ seat: '8-3-metrics', name: 'Metrics', thread: 'local_3361afbd-aaaa' }, { seat: 'coordinator', name: 'Coordinator', thread: 'local_6ab1ad67-bbbb' }] },
    observe: { hours: 24, generated_at: at, seats: [], unmeasured: [], links: [
      { from: 'controller', to: 'thread:local_3361afbd-aaaa', kind: 'letter', count: 11, unacked: 2, oldest_open: '2026-12-01T06:59:08Z' },
      { from: 'thread:local_6ab1ad67-bbbb', to: 'thread:local_3361afbd-aaaa', kind: 'letter', count: 5, unacked: 1, oldest_open: '2026-12-01T06:49:05Z' },
      { from: 'controller', to: 'thread:local_514e47d1-cccc', kind: 'letter', count: 8, unacked: 3, oldest_open: '2026-12-01T16:26:49Z' },
    ] },
  } })!
  const groups = m.items.filter(i => i.id.startsWith('flows:to:'))
  expect(groups.map(g => [g.name, g.lamps?.map(l => l.label)])).toEqual([
    ['→ Metrics', ['from controller', 'from Coordinator']],
    ['→ 514e47d1', ['from controller']],
  ])
  expect(groups[0].plain).toMatch(/^3 unanswered from 2 senders, oldest /)
})
