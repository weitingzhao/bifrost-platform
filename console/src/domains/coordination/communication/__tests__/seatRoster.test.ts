// 2026-11-25: Agents read a frozen copy of seats.yaml, so every session opened after it showed as a raw thread id
// "Not in the seat roster" (事故 2026-11-24, phone review). The map line now serves the roster
// (GET /api/v1/catalog/seats, platform 3f804e06; the engine's read=seats). Rows below are STG's, 2026-11-25 19:37Z.
import { expect, it } from 'vitest'
import { domainOfMember, membersOfRoster, noteRosterMembers, seatSource, withToolAndMailbox, type SeatRoster } from '../seatRoster'

const roster: SeatRoster = {
  commit: 'e4f93c0d0000', at: '2026-11-25T19:28:00Z',
  seats: [
    { seat: 'company-coordinator', thread: 'thread:local_accc', kind: 'owner', harness: 'claude', mailbox: 'registered' },
    { seat: '8-1-duty', thread: 'thread:local_accc', kind: 'temporary', domain: 'coordination' },
    { seat: '0-foundation-decouple', thread: 'thread:local_c00f', kind: 'owner', domain: 'foundation', domain_name: 'Foundation' },
    { seat: 'codex-owner-td287', thread: 'codex-01a204b7', kind: 'temporary', domain: 'compute', harness: 'codex' },
    { seat: 'vacant-seat', kind: 'owner', domain: 'audit' },
    { seat: 'old-visit', thread: 'thread:local_old', kind: 'temporary', domain: 'plan', ended: '2026-11-23' },
  ],
  humans: [{ id: 'owner', role: 'lawgiver' }],
}

it('makes one member per session with every seat it sits, the owner seat first and naming it', () => {
  const members = membersOfRoster(roster)
  expect(members.map(m => m.id)).toEqual(['thread:local_accc', 'thread:local_c00f', 'codex-01a204b7', 'owner'])
  // The people come from the roster's humans (the Owner), with no domain.
  expect(members[3].memberships).toEqual([expect.objectContaining({ role: 'human', domain: null })])
  const coord = members[0]
  expect(coord.label).toBe('company-coordinator')
  expect(coord.memberships.map(m => [m.seat, m.domain, m.role])).toEqual([['company-coordinator', null, 'owner'], ['8-1-duty', 'coordination', 'temporary']])
  // Another tool's session keeps its own id (no thread: prefix), as its letters name it.
  expect(members[2].memberships[0]).toEqual(expect.objectContaining({ domain: 'compute', role: 'temporary' }))
  // Controls: a seat nobody sits, and a temporary seat that ended, are no member.
  expect(members.some(m => m.label === 'vacant-seat')).toBe(false)
  expect(members.some(m => m.id === 'thread:local_old')).toBe(false)
})

// 2026-11-25 (the workshop's ledger C8): the hand-exported copy is gone; a roster not read is unknown, never the copy.
it('says where the seats come from, and unknown with the reason when the roster is not read', () => {
  expect(seatSource(roster, null).note).toContain('read 2026-11-25T19:28:00Z, infra e4f93c0d')
  const unread = seatSource(undefined, new Error('Seat roster: HTTP 404'))
  expect(unread.members).toEqual([])
  expect(unread.note).toBe('Seats unknown: the seat roster is not read (Seat roster: HTTP 404). Members show as their thread ids, with no domain.')
})

it('gives the shared context a member’s domain from the roster last read, none before it is read', () => {
  noteRosterMembers([])
  expect(domainOfMember('thread:local_c00f')).toBeUndefined()
  noteRosterMembers(membersOfRoster(roster))
  expect(domainOfMember('thread:local_c00f')).toBe('foundation')
  expect(domainOfMember('thread:local_accc')).toBe('coordination')
  noteRosterMembers([])
})

// 2026-12-01 the Owner asked to see, per member, the tool it runs in (Claude Code, Codex) and its mailbox.
it('carries each session’s tool and mailbox from the roster, and fills them onto members read elsewhere', () => {
  const members = membersOfRoster(roster)
  expect(members.find(m => m.id === 'thread:local_accc')).toEqual(expect.objectContaining({ tool: 'claude', mailbox: 'registered' }))
  expect(members.find(m => m.id === 'codex-01a204b7')?.tool).toBe('codex')
  // Control: a seat that says nothing of its mailbox gives none (never a guess).
  expect(members.find(m => m.id === 'thread:local_c00f')?.mailbox).toBeUndefined()
  const engine = [{ id: 'thread:local_accc', label: 'Coordinator (title)', memberships: [] }, { id: 'thread:local_zzz', label: 'z', memberships: [] }]
  const filled = withToolAndMailbox(engine, members)
  expect(filled[0]).toEqual({ id: 'thread:local_accc', label: 'Coordinator (title)', memberships: [], tool: 'claude', mailbox: 'registered' })
  expect(filled[1]).toEqual(engine[1])
})
