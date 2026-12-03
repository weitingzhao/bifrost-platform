// LANE-UIDESIGN shell v5 (2026-12-03): the reads the Console already makes become live items; these pin the stage,
// scope and tone each read gives (pending card waits on you, a change of law is Laws, a stale line is asleep).
import { describe, expect, it } from 'vitest'
import type { ApprovalItem } from '@/api/approvals'
import type { Question } from '@/api/questions'
import type { SeatStatus } from '@/api/seatStatus'
import { WF } from '@/pages/shell/crew/__tests__/fixture'
import { cardScope, crewHref, fromAlerts, fromApprovals, fromQuestions, fromSeats, fromWorkforce, inboxItems } from '../inboxFromReads'

const NOW = Date.parse('2026-12-03T12:00:00Z')
const card = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a1', action: 'apply_manifest', tier: 'C', params: {}, params_hash: '', status: 'pending', reason: '', requester: 'console', created_at: '2026-12-03T11:00:00Z', expires_at: '', ...o }) as ApprovalItem

describe('fromApprovals', () => {
  it('a pending card waits on you; a decided one is done, an old one drops, a drill never shows', () => {
    const xs = fromApprovals([card({}), card({ id: 'a2', status: 'succeeded', decided_at: '2026-12-03T10:00:00Z' }), card({ id: 'a3', status: 'succeeded', decided_at: '2026-11-20T10:00:00Z' }), card({ id: 'a4', drill: true })], NOW)
    expect(xs.map(x => [x.id, x.stage, x.tone])).toEqual([['card:a1', 'need', 'warn'], ['card:a2', 'done', 'ok']])
  })
  it('scopes a change of law to Laws and a release to Work', () => {
    expect(cardScope({ track: 'law', action: 'x' })).toBe('laws')
    expect(cardScope({ action: 'start_pipeline_run' })).toBe('work')
    expect(cardScope({ action: 'delete_pod' })).toBe('platform')
  })
})

describe('other reads', () => {
  it('open questions wait on you, firing alerts too, pending alerts move', () => {
    const q = { id: 'q1', number: 1, status: 'open', requester: 'plan', title: 'Keep it?', options: [], allow_text: false, urgency: 'high', meanwhile: '', created_at: '2026-12-03T11:30:00Z', expires_at: '' } as Question
    expect(fromQuestions([q], NOW)[0]).toMatchObject({ stage: 'need', tone: 'fail', scope: 'plan' })
    const a = fromAlerts([{ labels: { alertname: 'Mem', namespace: 'bifrost-prod', severity: 'critical' }, annotations: {}, state: 'firing' }, { labels: { alertname: 'Disk' }, annotations: {}, state: 'pending' }, { labels: { alertname: 'Gone' }, annotations: {}, state: 'inactive' }], '2026-12-03T12:00:00Z')
    expect(a.map(x => [x.title, x.scope, x.stage, x.tone])).toEqual([['Mem', 'payload', 'need', 'fail'], ['Disk', 'platform', 'moving', 'run']])
  })
  it('a fresh line moves, a stale one is asleep, and the reads merge', () => {
    const s = (seat: string, stale: boolean): SeatStatus => ({ seat, message_id: 'm', at: '2026-12-03T11:00:00Z', goal: 'g', doing: 'd', percent: 0, percent_basis: '', next: '', stale })
    expect(fromSeats([s('8-ui', false), s('9-audit', true)]).map(x => [x.id, x.stage])).toEqual([['line:8-ui', 'moving'], ['line:9-audit', 'asleep']])
    expect(inboxItems({ approvals: [card({})], seats: [s('8-ui', false)] }, NOW)).toHaveLength(2)
  })
})

// LANE-UIDESIGN 2026-12-03: in the live frame Crew's people are the sidebar's rows, so everyone on the roster is listed, not only those who reported.
describe('fromWorkforce', () => {
  it('lists everyone not already reporting, by the roster\'s awake word, each opening their desk', () => {
    const xs = fromWorkforce(WF, new Set(['8-ui']))
    expect(xs.map(x => [x.id, x.stage, x.tone, x.href])).toEqual([
      ['line:tmp-a', 'asleep', '', crewHref('tmp-a')],
      ['line:1-plan', 'recent', 'ok', crewHref('1-plan')],
    ])
    expect(xs[0].sub).toBe('Ops · Asleep')
  })
  it('merges with the seat reports without listing anyone twice', () => {
    const s: SeatStatus = { seat: '8-ui', message_id: 'm', at: '2026-12-03T11:00:00Z', goal: 'g', doing: 'd', percent: 0, percent_basis: '', next: '', stale: false }
    const ids = inboxItems({ seats: [s], workforce: WF }, NOW).map(x => x.id)
    expect(ids.sort()).toEqual(['line:1-plan', 'line:8-ui', 'line:tmp-a'])
  })
})
