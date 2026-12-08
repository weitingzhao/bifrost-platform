import { describe, expect, it } from 'vitest'
import { mailBlock } from '../mailBlocks'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

const now = Date.parse('2026-12-08T05:00:00Z')
const member = (seat: string, thread: string, unread: number | null, oldest: string | null = null) =>
  ({ seat, thread, kind: 'owner', awake: { value: 'asleep', unread, oldest_unread_at: oldest, last_read: '2026-12-08T01:00:00Z' } })

const sources = {
  workforce: { ok: true, data: { domains: [
    { domain: 'a', members: [member('8-2-comm-desk', 'thread:local_aaaa', 4, '2026-12-07T22:00:00Z'), member('2-lineage', 'thread:local_bbbb', 1, '2026-12-08T02:00:00Z')] },
    // One thread sits two seats: its mail counts once.
    { domain: 'b', members: [member('7-payload', 'thread:local_bbbb', 1, '2026-12-08T02:00:00Z'), member('6-compute', 'thread:local_cccc', 0), member('11-station', 'thread:local_dddd', null)] },
  ] } },
  mailboxes: { ok: true, data: {
    read_at: '2026-12-08T05:00:00Z',
    totals: { mailboxes_with_unread: 3, unread: 9, oldest_unread_at: '2026-12-06T12:00:00Z' },
    boxes: [
      { actor: 'thread:local_bbbb', seat: '2-lineage', title: 'Base · Lineage', unread: 1, oldest_unread_at: '2026-12-08T02:00:00Z', last_read_at: '2026-12-08T01:00:00Z' },
      { actor: 'thread:local_aaaa', seat: '8-2-comm-desk', title: 'Base · Bus', unread: 4, oldest_unread_at: '2026-12-07T22:00:00Z', last_read_at: '2026-12-08T01:00:00Z' },
    ],
    off_roster: { mailboxes: 1, unread: 4, oldest_unread_at: '2026-12-06T12:00:00Z' },
  } },
  busObserve: { ok: true, data: {
    hours: 168, generated_at: '2026-12-08T05:00:00Z',
    seats: [
      { id: 'thread:local_aaaa', letters_in: 5, letters_out: 1, unacked: 4 },
      { id: 'thread:local_9999eeee-1', letters_in: 2, letters_out: 0, unacked: 2 },
    ],
    links: [
      { from: 'thread:local_cccc', to: 'thread:local_aaaa', kind: 'letter', count: 3, unacked: 3, open_asks: 2, oldest_ask: '2026-12-07T23:00:00Z' },
      { from: 'thread:local_aaaa', to: 'thread:local_9999eeee-1', kind: 'letter', count: 2, unacked: 2, oldest_open: '2026-12-06T12:00:00Z' },
    ],
    unmeasured: [{ what: 'backlog per subscription', why: 'in Prometheus only' }],
    rate: { minutes: 60, events: 120, per_minute: 2, by_type: {} },
    listening: { hours: 24, heard_share: 0.9, topics: [
      { type: 'a.b.c', published: 5, readers: [], heard: 0, followed: 0 },
      { type: 'd.e.f', published: 50, readers: ['x'], heard: 50, followed: 1 },
    ] },
  } },
} as unknown as BriefSources

const spec = (hash: string) => parseBriefHash(hash)
const text = (b: ReturnType<typeof mailBlock>) => b.rows.map(r => r.map(c => c.text).join(' | '))

describe('mail-backlog', () => {
  const b = mailBlock('mail-backlog', spec('#brief?b=mail-backlog'), sources, now)

  it('takes the platform\'s totals, lists each mailbox oldest first by its seats, then the mail off the roster', () => {
    expect(b.card?.main).toMatchObject({ value: '9', unit: 'unread in 3 mailboxes' })
    expect(b.card?.say).toBe('oldest arrived Dec 6, 06:00 CT: off the roster')
    expect(text(b).map(r => r.split(' | ').slice(0, 3))).toEqual([
      ['8-2-comm-desk', '4', 'Dec 7, 16:00 CT'],
      ['2-lineage, 7-payload', '1', 'Dec 7, 20:00 CT'],
      ['Off the roster', '4', 'Dec 6, 06:00 CT'],
    ])
    expect(b.card?.side?.[0]).toBe('Off the roster: 1 mailbox with 4 unread letters, the oldest from Dec 6, 06:00 CT')
  })

  it('never reads a failed source as zero', () => {
    const failed = mailBlock('mail-backlog', spec('#brief?b=mail-backlog'), { ...sources, mailboxes: { ok: false, reason: 'HTTP 503' } }, now)
    expect(failed.card).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
    const noMap = mailBlock('mail-backlog', spec('#brief?b=mail-backlog'), { ...sources, workforce: { ok: false, reason: 'HTTP 503' } }, now)
    expect(noMap.card?.main.value).toBe('9')
    expect(noMap.rows[0]?.[4]?.text).toBe('not read')
  })

  it('keeps one line with line=', () => {
    const one = mailBlock('mail-backlog', spec('#brief?b=mail-backlog&line=7-payload'), sources, now)
    expect(one.rows).toHaveLength(1)
    expect(one.card?.main.value).toBe('1')
  })
})

describe('mail-asks', () => {
  it('names both ends by seat and counts the asks', () => {
    const b = mailBlock('mail-asks', spec('#brief?b=mail-asks'), sources, now)
    expect(text(b)).toEqual(['6-compute | 8-2-comm-desk | 2 | Dec 7, 17:00 CT'])
    expect(b.card?.main.value).toBe('2')
  })
})

describe('bus-traffic', () => {
  it('lists the unheard topic first and names what is not measured', () => {
    const b = mailBlock('bus-traffic', spec('#brief?b=bus-traffic'), sources, now)
    expect(text(b)[0]).toContain('a.b.c')
    expect(b.card?.main.value).toBe('120')
    expect(b.card?.say).toBe('1 topic published and nobody heard')
    expect(b.card?.side?.[0]).toContain('backlog per subscription')
  })
})

describe('bus-conclusion', () => {
  it('keeps the format: unread as its number, the Interface line first, exceptions to their rows', () => {
    const caps = { ok: true, data: { lines: [{ seat: '8-2-comm-desk', counts: { routes: 6, tools: 4, actions: 0, events: 0, storage: 0, flagged: 0, tiers: {} }, probes: {} }] } }
    const b = mailBlock('bus-conclusion', spec('#brief?b=bus-conclusion'), { ...sources, capabilities: caps } as unknown as BriefSources, now)
    expect(b.card?.size).toBe('hero')
    expect(b.card?.main.value).toBe('9')
    expect(b.card?.side?.[0]).toMatch(/^Interface: 6 routes · 4 MCP tools · 0 actions/)
    expect(b.card?.exceptions[0]?.href).toBe('#brief?b=mail-backlog&row=8-2-comm-desk')
    expect(b.rows).toHaveLength(3)
  })

  it('says the Interface line is not read when the map is not', () => {
    const b = mailBlock('bus-conclusion', spec('#brief?b=bus-conclusion'), sources, now)
    expect(b.card?.side?.[0]).toBe('Interface: not read')
  })
})
