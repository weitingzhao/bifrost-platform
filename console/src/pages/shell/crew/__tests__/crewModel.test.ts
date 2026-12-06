// LANE-UIDESIGN 2026-12-03: the Crew page joins people to letters by every address they use; these pin that join.
import { describe, expect, it } from 'vitest'
import type { AgentThread } from '@/api/agentThreads'
import { addressBook, chainOf, crewOf, initials, lettersOf, nameAt, pairCounts, partners, sessionNames, type Person } from '../crewModel'
import { LETTERS, WF } from './fixture'

const depts = crewOf(WF, LETTERS, [], [])
const people = depts.flatMap(d => d.people)
const ui = people.find(p => p.seat === '8-ui')!

describe('crewOf', () => {
  it('orders domains and puts people under the lead who brought them in', () => {
    expect(depts.map(d => d.id)).toEqual(['plan', 'ops'])
    expect(depts[1].people.map(p => [p.seat, p.depth])).toEqual([['8-ui', 0], ['tmp-a', 1]])
    expect(depts[1].awake).toBe(1)
  })
  it('counts an open ask by any address, the thread included', () => {
    expect(ui.asksWaiting.map(x => x.message_id)).toEqual(['a'])
    expect(people.find(p => p.seat === '1-plan')!.asksOut).toHaveLength(1)
  })
  // STG walk 2026-12-03 of 4a8044349: seats with no domain came as "outside" with no name, and the sidebar showed the raw id.
  it('names the no-domain group in words', () => {
    const wf = { ...WF, domains: [...WF.domains, { ...WF.domains[0], domain: 'outside', name: null }] }
    expect(crewOf(wf, [], [], []).find(d => d.id === 'outside')?.name).toBe('No domain')
  })
  // Owner walk 2026-12-03: Crew named people by seat id while the sidebar names them by session title; nothing matched.
  it('names a person by its session title, and tells apart seats one thread sits', () => {
    const [ops, plan] = WF.domains
    const wf = {
      ...WF,
      domains: [
        { ...ops, members: [{ ...ops.members[0], thread_title: 'Plan desk', title: 'ui' }, { ...ops.members[1], thread_title: undefined }] },
        { ...plan, members: plan.members.map(m => ({ ...m, thread_title: 'Plan desk' })) },
      ],
    }
    const names = crewOf(wf, [], [], []).flatMap(d => d.people.map(p => p.name))
    expect(names).toEqual(['Plan desk · Legislation', 'Plan desk · ui', 'Helper'])
  })
  it('takes the roster display name over the session title', () => {
    const [ops, plan] = WF.domains
    const wf = { ...WF, domains: [ops, { ...plan, members: plan.members.map(m => ({ ...m, thread_title: 'Plan desk', display_name: '0 Legislation 立法', display_from: 'roster' })) }] }
    expect(crewOf(wf, [], [], [])[0].people[0].name).toBe('0 Legislation 立法')
  })
  // PROD #crew 12-06 15:25 CT (I7 check): five temporary seats read as the bare local_<uuid> in the person list.
  it('never names a person by a bare session id', () => {
    const [ops] = WF.domains
    const seat = 'local_183b6bd5-82ce-4675-9ff0-71f5294f442b'
    const bare = { ...ops.members[0], seat, title: undefined, thread_title: undefined, display_name: undefined, thread: `thread:${seat}` }
    const wf = { ...WF, domains: [{ ...ops, members: [bare] }] }
    expect(crewOf(wf, [], [], [])[0].people[0].name).toBe('session 183b6bd5')
    const beat = { thread: seat, title: 'Console audit page', status: 'idle', at: '2026-12-06T21:00:00Z' } as never
    expect(crewOf(wf, [], [beat], [])[0].people[0].name).toBe('Console audit page')
  })
  // Negative control: a seat id that is not a session id keeps its name.
  it('keeps a seat id that is not a session id', () => {
    const [ops] = WF.domains
    const wf = { ...WF, domains: [{ ...ops, members: [{ ...ops.members[0], title: undefined, thread_title: undefined, display_name: undefined }] }] }
    expect(crewOf(wf, [], [], [])[0].people[0].name).toBe(ops.members[0].seat)
  })
})

// Owner walk 2026-12-03: no dot ever said working; the workforce's thread:local_… never matched the beats' bare id.
describe('live turn', () => {
  it('joins a person to its beats with or without the thread: prefix, newest row first', () => {
    const t = (thread: string, status: string, at: string) => ({ thread, status, at }) as never
    const ps = crewOf(WF, [], [t('local_ui', 'idle', '2026-12-03T16:00:00Z'), t('local_ui', 'in_turn', '2026-12-03T17:00:00Z')], []).flatMap(d => d.people)
    expect(ps.find(p => p.seat === '8-ui')!.live?.status).toBe('in_turn')
  })
  it('joins by the sessions the map lists, before any title', () => {
    const wf = { ...WF, domains: WF.domains.map(d => ({ ...d, members: d.members.map(m => (m.seat === '8-ui' ? { ...m, thread_title: 'Console', sessions: [{ vendor: 'claude', thread: 'tx-1' }] } : m)) })) }
    const beats = [{ thread: 'tx-1', title: 'Other', status: 'waiting_owner', at: '2026-12-03T17:00:00Z' }, { thread: 'tx-2', title: 'Console', status: 'in_turn', at: '2026-12-03T17:00:00Z' }] as never[]
    expect(crewOf(wf, [], beats, []).flatMap(d => d.people).find(p => p.seat === '8-ui')!.live?.status).toBe('waiting_owner')
  })
  it('joins by the session title when the ids differ (desktop id against transcript id)', () => {
    const wf = { ...WF, domains: WF.domains.map(d => ({ ...d, members: d.members.map(m => (m.seat === '8-ui' ? { ...m, thread_title: 'Console' } : m)) })) }
    const ps = crewOf(wf, [], [{ thread: 'e4f9-transcript', title: 'Console', status: 'in_turn', at: '2026-12-03T17:00:00Z' } as never], []).flatMap(d => d.people)
    expect(ps.find(p => p.seat === '8-ui')!.live?.status).toBe('in_turn')
  })
})

describe('letters and partners', () => {
  const book = addressBook(people)
  it('lists a person\'s letters oldest first', () => {
    expect(lettersOf(ui, LETTERS).map(x => x.message_id)).toEqual(['a', 'bb', 'ccc', 'dddd'])
  })
  it('leaves system senders out of who they work with', () => {
    const rows = partners(ui, LETTERS, book)
    expect(rows.map(r => [r.address, r.got, r.sent])).toEqual([['1-plan', 1, 1], ['tmp-a', 1, 0]])
  })
  it('counts each pair once across addresses', () => {
    expect(pairCounts(LETTERS, book)).toEqual([{ a: '1-plan', b: '8-ui', n: 2 }, { a: '8-ui', b: 'tmp-a', n: 1 }])
  })
  it('walks the chain of leads and makes initials', () => {
    expect(chainOf(people.find(p => p.seat === 'tmp-a')!, people).map(p => p.seat)).toEqual(['8-ui'])
    expect(initials('Console desk')).toBe('CD')
  })
})

// 2026-12-05: on PROD Crew's "Asks waiting" showed two Codex task sessions as bare thread:<uuid>, names that match
// no session in the sidebar (owner_said 2630530f). An address off the roster reads as its session's name.
describe('nameAt', () => {
  const thread = (over: Partial<AgentThread>) => ({ thread: 'x', vendor: 'codex', at: '2026-12-05T03:00:00Z', ...over }) as AgentThread
  it('names an address off the roster by its heartbeat title, else harness and short id, else a short form', () => {
    const names = sessionNames([
      thread({ thread: '01a24429-a98f-74b3-a2d8-49d749f45612' }),
      thread({ thread: 'local_abc', vendor: 'claude', title: 'UI / Console' }),
    ])
    const book = new Map<string, Person>()
    expect(nameAt('thread:01a24429-a98f-74b3-a2d8-49d749f45612', book, names)).toBe('codex 01a24429')
    expect(nameAt('thread:local_abc', book, names)).toBe('UI / Console')
    expect(nameAt('thread:local_deadbeefcafe', book, names)).toBe('session deadbeef')
    expect(nameAt('roster:11-station', book, names)).toBe('11-station')
    expect(nameAt('platform', book, names)).toBe('platform')
  })
  it('keeps the roster name first', () => {
    const p = { name: 'Station' } as Person
    expect(nameAt('thread:local_abc', new Map([['thread:local_abc', p]]), sessionNames([thread({ thread: 'local_abc', title: 'other' })]))).toBe('Station')
  })
})
