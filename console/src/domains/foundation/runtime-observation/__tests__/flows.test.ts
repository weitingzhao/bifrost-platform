import { expect, it } from 'vitest'
import { flowsOf } from '../flows'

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
  const letters = m.items.filter(i => i.id.startsWith('flows:link:')).map(i => i.name)
  expect(letters).toEqual(['→ owner', '→ accccb4e'])                                                     // oldest first; answered links stay out
  expect(m.notes?.some(n => /latency per topic: unknown/.test(n))).toBe(true)
})
