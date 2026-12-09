import { describe, expect, it } from 'vitest'
import { needsOwnerBlock, type OwnerQuestion, type OwnerRequest } from '../ownerBlocks'
import { lineAliveBlock, type AliveMap } from '../aliveBlocks'
import { linesPlanBlock, type LedgerLines } from '../linesBlocks'
import type { SeatEntry } from '../briefCells'
import { cardText, sideText } from '../cards/cardTypes'
import { briefDigest } from '../briefModel'

// 2026-12-09, UI 秘书's task (m_01M9CRGJ5E): the 12 blocks without a card get their own under ADDING-A-BLOCK v2.0
// step 4: main, say, state, exceptions in the six state words; a read that failed is unmeasured, never 0 (LAW-8).
const NOW = Date.parse('2026-12-09T12:00:00Z')
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString()
const later = (h: number) => new Date(NOW + h * 3_600_000).toISOString()
const seats = { ok: true as const, data: [{ seat: '10-cockpit', thread: 'thread:local_a' }, { seat: '8-5-ci-brief', thread: 'thread:local_b' }] as SeatEntry[] }
const request = (n: number, h: number, thread: string): OwnerRequest => ({ id: `r${n}`, number: n, action: 'release', summary: `release ${n}`, status: 'pending', created_at: ago(h), expires_at: later(5), requester: thread, requester_thread: `thread:${thread}` }) as OwnerRequest
const question = (n: number, h: number): OwnerQuestion => ({ id: `q${n}`, number: n, status: 'open', requester: 'local_b', requester_thread: 'thread:local_b', title: `question ${n}`, created_at: ago(h), expires_at: later(5) }) as OwnerQuestion

describe('needs-owner card', () => {
  it('counts what waits on the Owner, red, the oldest three named first', () => {
    const b = needsOwnerBlock({ requests: { ok: true, data: [request(1, 2, 'local_a'), request(2, 30, 'local_a')] }, questions: { ok: true, data: [question(7, 5), question(8, 1)] } }, seats, null, NOW)
    expect([b.card?.main.value, b.card?.main.tone, b.card?.state]).toEqual(['4', 'you', 'watch'])
    expect(b.card?.exceptions.map(e => e.text)).toEqual(['release 2', 'question 7', 'release 1'])
    expect(b.card?.exceptions.every(e => e.key === 'you')).toBe(true)
  })
  it('folds into All clear when nothing waits, and is unmeasured when neither read answered', () => {
    const none = needsOwnerBlock({ requests: { ok: true, data: [] }, questions: { ok: true, data: [] } }, seats, null, NOW)
    expect([none.card?.main.value, none.card?.state, none.card?.zero]).toEqual(['0', 'clear', true])
    const off = needsOwnerBlock({ requests: { ok: false, reason: 'HTTP 401' }, questions: { ok: false, reason: 'HTTP 401' } }, seats, null, NOW)
    expect([off.card?.main.value, off.card?.state]).toEqual(['–', 'unmeasured'])
  })
})

// 2026-12-09, UI 秘书 (m_01M9E4253Y): 15 ledger items said they waited on the Owner with no card, and a reader of
// needs-owner could not answer "is anything waiting for me" whole. They are listed apart and never counted.
describe('needs-owner, items that say they wait with no card', () => {
  const empty = { requests: { ok: true as const, data: [] }, questions: { ok: true as const, data: [] } }
  const waits = { ok: true as const, data: { owner_waits: [
    { line: '10-cockpit', id: '10-cockpit/I111', title: 'move 35 items', what: 'owner restarts', since: ago(23), by: 'words' },
    { line: '1-plan', id: '1-plan/I9', title: 'the law', what: 'owner', by: 'on', until: ago(1) },
    { line: '6-compute', id: '6-compute/I48', title: 'the node', by: 'on' },
  ] } }
  it('leaves the number alone, says how many on the card, and lists each by line and id', () => {
    const b = needsOwnerBlock(empty, seats, null, NOW, waits)
    expect([b.card?.main.value, b.card?.main.tone, b.card?.state, b.card?.zero]).toEqual(['0', undefined, 'clear', undefined])
    expect(b.card?.side?.map(sideText)).toEqual(['2 say they wait on the Owner, with no card ›'])
    expect(b.rows.slice(1).map(r => [r[0]!.sub, r[1]?.text, r[3]?.text])).toEqual([['1-plan/I9', '1-plan', 'overdue'], ['6-compute/I48', '6-compute', '–'], [undefined, undefined, undefined], ['10-cockpit/I111', '10-cockpit', '–']])
    expect(b.lead).toContain('2 say they wait on the Owner, with no card (not counted) · 1 more mentions the Owner')
    const text = briefDigest('head', [b])
    expect(text).toContain('move 35 items (10-cockpit/I111)')
    expect(text).toContain('the law (1-plan/I9)')
    expect(cardText(b.card!)).toContain('2 say they wait on the Owner')
  })
  // UI 秘书 12-09 (m_01M9E4NPBR): only an item whose wait names the Owner is on the card; one that mentions him is not.
  it('keeps an item that only mentions the Owner off the card', () => {
    const b = needsOwnerBlock(empty, seats, '10-cockpit', NOW, waits)
    expect([b.card?.side, b.card?.zero]).toEqual([undefined, true])
    expect(b.rows.map(r => r[0]!.sub ?? r[0]!.text)).toEqual(['Mention the Owner (1): the words of their wait mention him; he may not be needed', '10-cockpit/I111'])
  })
  it('keeps one line with line=, and counts cards alone beside them', () => {
    const b = needsOwnerBlock({ ...empty, requests: { ok: true, data: [request(1, 2, 'local_a')] } }, seats, '1-plan', NOW, waits)
    expect(b.card?.side?.map(sideText)).toEqual(['1 says it waits on the Owner, with no card ›'])
    expect(needsOwnerBlock({ ...empty, requests: { ok: true, data: [request(1, 2, 'local_a')] } }, seats, null, NOW, waits).card?.main.value).toBe('1')
  })
  it('says not read where the platform does not serve them, never none', () => {
    const b = needsOwnerBlock(empty, seats, null, NOW, { ok: true, data: {} })
    expect([b.card?.side, b.rows.length]).toEqual([undefined, 0])
    expect(b.notes?.join(' ')).toContain('not read, this platform\'s ledger does not serve owner_waits')
  })
})

describe('line-alive card', () => {
  const map: AliveMap = { rule: { awake_within_minutes: 30 }, domains: [{ domain: 'ui', members: [
    { seat: '10-cockpit', kind: 'owner', awake: { value: 'awake', last_beat: ago(0.1), unread: 0 } },
    { seat: '8-5-ci-brief', kind: 'owner', awake: { value: 'asleep', last_beat: ago(5), unread: 3, oldest_unread_at: ago(4) } },
    { seat: 'sdk-widget-shell', kind: 'owner', awake: { value: 'unknown' } },
  ] }] }
  it('says how many lines are awake, and names the ones with unread mail', () => {
    const c = lineAliveBlock({ ok: true, data: map }, null, NOW).card!
    expect([c.main.value, c.main.unit, c.state]).toEqual(['1', 'of 3 awake', 'watch'])
    expect(c.exceptions.map(e => [e.key, e.text])).toEqual([['idle', '8-5-ci-brief']])
    expect(c.legend?.map(p => [p.label, p.value])).toEqual([['awake', 1], ['asleep', 1], ['unknown', 1]])
  })
  it('is unmeasured when the workforce is not read', () => {
    expect(lineAliveBlock({ ok: false, reason: 'HTTP 502' }, null, NOW).card?.state).toBe('unmeasured')
  })
})

describe('lines-plan card', () => {
  const ledger: LedgerLines = {
    rollup: { percent_done: 40, items_done: 4, items_open: 6, by_state: { ok: 4, pending: 5, warn: 1 } } as LedgerLines['rollup'],
    lines: [{ id: '10-cockpit', goal: 'the cockpit', counts: { warn: 1 } }, { id: '8-5-ci-brief', goal: 'CI' }],
  }
  it('says the done share over all lines and names a line with something on the Owner or overdue', () => {
    const c = linesPlanBlock({ ok: true, data: ledger }, { requests: { ok: true, data: [] }, questions: { ok: true, data: [] } }, seats, NOW).card!
    expect(c.main.value.endsWith('%')).toBe(true)
    expect([c.state, c.exceptions.map(e => e.text)]).toEqual(['watch', ['10-cockpit']])
    expect(c.chart?.kind).toBe('segments')
  })
  // PROD 2026-12-09: 24 items stayed unread 9 hours after a release, the ledger served no share, and the card dropped
  // the 388 done it had read.
  it('says the items done when some items are not read, the share left out', () => {
    const part: LedgerLines = { ...ledger, rollup: { ...ledger.rollup, percent_done: null, items_unread: 24 } as LedgerLines['rollup'] }
    const c = linesPlanBlock({ ok: true, data: part }, {}, seats, NOW).card!
    expect([c.main.value, c.state]).toEqual(['4', 'watch'])
    expect(c.say).toContain('24 items not read yet, so no done share')
  })
  it('is unmeasured when the ledger is not read', () => {
    expect(linesPlanBlock({ ok: false, reason: 'HTTP 401' }, {}, undefined, NOW).card?.state).toBe('unmeasured')
  })
})
