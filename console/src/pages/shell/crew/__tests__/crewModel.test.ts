// LANE-UIDESIGN 2026-12-03: the Crew page joins people to letters by every address they use; these pin that join.
import { describe, expect, it } from 'vitest'
import { addressBook, chainOf, crewOf, initials, lettersOf, pairCounts, partners } from '../crewModel'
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
