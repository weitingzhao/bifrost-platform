import { describe, expect, it } from 'vitest'
import { approvalsWallCardsBlock, approvalsWallCardsOf, APPROVALS_WALL_CARDS_SOURCE } from '../approvalsWallCardsBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 5-approvals: approvals-wall-cards made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// ANSWER is what the platform's own handler writes (approvalreadings.BlocksRoute.ServeHTTP, days left out: 30), run on
// three approval_seen facts: two apply_manifest cards at its catalog tier C (one executed for a known seat, one pending
// with no seat), one create_job_from_cronjob card raised to D with no requester. Not captured from PROD: the route needs
// a viewer token this session has no way to hold; the shape is the handler's, byte for byte.
const ANSWER = {
  definition_version: '3', from: '2026-10-31T14:00:00Z', to: '2026-11-30T14:00:00Z', total: 3,
  walls: [
    { wall: 'action.apply_manifest', action: 'apply_manifest', tier: 'C', count: 2, by_seat: { '5-approvals': 1, unmeasured: 1 }, blocks: [
      { card: 42, seat: '', at: '2026-11-30T12:00:00Z', status: 'pending', scope: 'bifrost-prod' },
      { card: 41, seat: '5-approvals', at: '2026-11-28T14:00:00Z', status: 'executed', decided_by: 'owner', scope: 'bifrost-stg' },
    ] },
    { wall: 'action.create_job_from_cronjob.d', action: 'create_job_from_cronjob', tier: 'D', count: 1, by_seat: { unmeasured: 1 }, blocks: [
      { card: 43, seat: '', at: '2026-11-30T09:00:00Z', status: 'rejected', decided_by: 'owner', scope: 'bifrost-prod' },
    ] },
  ],
  seat_unmeasured: 2,
}
/** The same handler with no card in the window. */
const NONE = { definition_version: '3', from: '2026-10-31T14:00:00Z', to: '2026-11-30T14:00:00Z', total: 0, walls: [], seat_unmeasured: 0 }

const now = Date.parse('2026-11-30T14:00:30Z')
const spec = parseBriefHash('#brief?b=approvals-wall-cards')
const key = `src:${APPROVALS_WALL_CARDS_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'walls that made cards: HTTP 502' } : { ok: true, data: approvalsWallCardsOf(body) } }) as unknown as BriefSources

describe('approvals-wall-cards', () => {
  it('lists one row per wall in the route\'s order, with its seats and its newest cards', () => {
    const b = approvalsWallCardsBlock('approvals-wall-cards', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['action.apply_manifest', 'C', '2', '5-approvals 1 · unmeasured 1', '#42 pending (bifrost-prod) · #41 executed (bifrost-stg)'],
      ['action.create_job_from_cronjob.d', 'D', '1', 'unmeasured 1', '#43 rejected (bifrost-prod)'],
    ])
    expect(b.notes).toEqual([
      'Window Oct 31 – Nov 30, dates in Chicago, ending when it was read; definition 3.',
      '2 cards with the seat unmeasured: no requester on the record, or a requester no seat sits as.',
    ])
  })

  it('the card gives the route\'s total and the wall with the most, reported not judged', () => {
    const c = approvalsWallCardsBlock('approvals-wall-cards', spec, sources(ANSWER), now).card!
    expect(c).toMatchObject({
      state: 'clear', at: '2026-11-30T14:00:00Z', exceptions: [],
      main: { value: '3', unit: 'cards from 2 walls', aside: 'Oct 31 – Nov 30' },
      say: 'Most from action.apply_manifest (tier C): 2.',
      side: ['2 with the seat unmeasured'],
    })
    expect(c.chart).toMatchObject({ kind: 'columns', parts: [{ label: 'apply_manifest', value: 2 }, { label: 'create_job_from_cronjob', value: 1 }] })
  })

  it('no card in the window is a clear 0 that folds', () => {
    const b = approvalsWallCardsBlock('approvals-wall-cards', spec, sources(NONE), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('No wall made a card in Oct 31 – Nov 30.')
    expect(b.card).toMatchObject({ state: 'clear', zero: true, main: { value: '0' } })
  })

  it('a failed read says why, with no rows', () => {
    const b = approvalsWallCardsBlock('approvals-wall-cards', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('walls that made cards not read: walls that made cards: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: walls that made cards: HTTP 502' })
  })

  it('refuses what is not the reading, and the platform that keeps no event ledger (its 503 body)', () => {
    expect(() => approvalsWallCardsOf([ANSWER])).toThrow(/not one object/)
    expect(() => approvalsWallCardsOf({ error: 'this platform keeps no event ledger' })).toThrow('this platform keeps no event ledger')
    expect(() => approvalsWallCardsOf({ ...ANSWER, walls: [{ wall: 'x' }] })).toThrow(/a wall without/)
    expect(() => approvalsWallCardsOf({ walls: [] })).toThrow(/no from/)
  })
})
