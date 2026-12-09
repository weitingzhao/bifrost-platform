import { describe, expect, it } from 'vitest'
import type { RegisteredPreset } from '../blockRegistry'
import { type GoalRead, lobbyGoal } from '../lobbyGoal'
import { lobbyGroups, lobbyText } from '../lobby'
import { openingOf } from '../summaryGoal'

/* The lobby's opening (BRIEF-SPEC 5q): a line per summary that has a goal, its count the page's own; the rest counted
   in words, never as short; nobody has set the whole's goal, and it says so. */

const preset = (id: string, goal?: string): RegisteredPreset => ({ id, name: id.toUpperCase(), answers: '', url: `#brief?preset=${id}`, owner: 'o', line: 'l', blocks: [], group: 'cross', ...(goal ? { goal } : {}) })
const P = [preset('sdk', 'All seen'), preset('map', 'All placed'), preset('ci'), preset('bus')]
const page = (at: number, of: number): GoalRead => ({ kind: 'goal', goal: openingOf('x', 'widget', Array.from({ length: of }, (_, i) => ({ row: { id: `w${i}`, name: `w${i}`, goal: 'g', href: '', state: i < at ? 'at' as const : 'short' as const, now: '', what: '', gap: '', moved: null, tone: i < at ? 'done' as const : 'idle' as const }, share: 0 }))) })

describe('the lobby opens with its summaries\' goals', () => {
  it('has a line per summary with a goal, its own count and address', () => {
    const s = lobbyGoal(new Map([['sdk', page(1, 9)], ['map', page(2, 2)]]), null, P)!
    expect([s.goal, s.at, s.of, s.gap, s.without]).toEqual([null, 1, 2, '1', 2])
    expect(s.open[0]).toMatchObject({ id: 'sdk', pct: '11%', frac: '1 / 9', gap: '8', href: '#brief?preset=sdk' })
    expect(s.met.map(r => r.id)).toEqual(['map'])
  })
  // sdk-audit m_01M9EDR4SDYCZP65ANHNR085GX: a share of the ones read so far changed under the reader.
  it('no share while one is still reading; one that failed is not at its goal', () => {
    const s = lobbyGoal(new Map([['map', page(2, 2)]]), null, P)!
    expect([s.pct, s.frac, s.gap, s.of, s.tone, s.reading]).toEqual(['reading', '', '–', 2, undefined, ['SDK']])
    const failed = lobbyGoal(new Map([['sdk', { kind: 'unread', why: 'HTTP 502' }], ['map', page(2, 2)]]), null, P)!
    expect([failed.pct, failed.frac, failed.open[0]?.state]).toEqual(['50%', '1 / 2', 'unmeasured'])
    expect(lobbyGoal(new Map([['sdk', { kind: 'unread', why: 'x' }], ['map', { kind: 'unread', why: 'x' }]]), null, P)!.pct).toBe('not read')
  })
  it('an agent reads the same, and the whole has no goal yet', () => {
    const t = lobbyText(lobbyGroups(new Map(), null, P), lobbyGoal(new Map([['sdk', page(1, 9)], ['map', page(2, 2)]]), null, P))
    for (const x of ['goal: No goal yet', 'now: 50% · 1 / 2 summaries at 100%', '- 11% 1 / 9 | SDK | All seen | 8 | –', '2 more with no goal yet']) expect(t).toContain(x)
  })
  it('with no goal registered anywhere the lobby is as before', () => {
    expect(lobbyGoal(new Map(), null, [preset('ci')])).toBeNull()
  })
})
