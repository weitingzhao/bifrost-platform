// LANE-UIDESIGN 2026-12-03: Crew's Saying now column reads the coordination line's transcript stream (8-2-comm-desk/I26).
import { describe, expect, it } from 'vitest'
import { mergeSaid, saidKind, SAID_KEEP, type SaidLine } from '../saidStream'

const l = (seq: number, role = 'assistant', kind = 'text'): SaidLine => ({ seq, id: String(seq), at: '2026-12-03T00:00:00Z', role, kind, text: '' })

describe('said stream', () => {
  it('names the four kinds of line', () => {
    expect([l(1, 'user'), l(2), l(3, 'assistant', 'tool_use'), l(4, 'tool', 'tool_result')].map(saidKind)).toEqual(['typed', 'said', 'ran', 'got'])
  })
  it('merges a long poll without repeats, in order, keeping the last lines', () => {
    expect(mergeSaid([l(1), l(2)], [l(2), l(3)]).map(x => x.seq)).toEqual([1, 2, 3])
    const many = Array.from({ length: SAID_KEEP + 5 }, (_, i) => l(i + 1))
    expect(mergeSaid([], many)[0].seq).toBe(6)
  })
})
