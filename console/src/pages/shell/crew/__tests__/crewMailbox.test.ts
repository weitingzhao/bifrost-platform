// LANE-UIDESIGN 2026-12-03, Owner walk of Crew: letters showed as one stream with no inbox, sent or read state.
import { describe, expect, it } from 'vitest'
import { addressBook, crewOf, lettersOf } from '../crewModel'
import { inBox, readWords } from '../CrewPage'
import { LETTERS, WF } from './fixture'

const people = crewOf(WF, LETTERS, [], []).flatMap(d => d.people)
const ui = people.find(p => p.seat === '8-ui')!
const book = addressBook(people)
const mine = new Set([ui.seat, ui.thread, ...ui.addresses].filter(Boolean) as string[])
const rows = lettersOf(ui, LETTERS)

describe('Crew mailbox', () => {
  it('splits letters into inbox and sent, and keeps platform notices out of both', () => {
    for (const l of rows) {
      const inbox = inBox('inbox', l, mine, book), sent = inBox('sent', l, mine, book), sys = inBox('system', l, mine, book)
      expect([inbox, sent, sys].filter(Boolean)).toHaveLength(1)
    }
  })
  it('says read state from the addressee side', () => {
    const now = Date.parse('2026-12-03T18:00:00Z')
    const l = { ...rows[0], read_at: null }
    expect(readWords(l, false, now)).toMatch(/^Unread/)
    expect(readWords(l, true, now)).toBe('Not read by them yet')
    expect(readWords({ ...l, read_at: '2026-12-03T17:00:00Z' }, true, now)).toMatch(/^Read by them/)
  })
})
