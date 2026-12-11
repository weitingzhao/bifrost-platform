import { describe, expect, it } from 'vitest'
import { rhythmOf, stagesOf } from '../deliveryStages'
import type { LedgerEntry } from '../lineBlocks'

// LANE-FACE2-STAGES, task m_01M939YZFT, 2026-12-05: the plan page's share by release stage, from 10-cockpit's items
// that day: I21 had one commit never on main beside six on PROD and read "on PROD" by the old single share; I13 and
// I14 change governance files only (no release step) and would have pulled STG and PROD down; I17 and I18 have no
// commit and are measured by the line's word.
const ev = (sha: string, note: string, at = '2026-12-05T13:36:23Z') => ({ kind: 'commit', ref: `bifrost-platform@${sha}`, at, note })
const items: LedgerEntry[] = [
  { id: 'l/I21', title: 'CI page', status: 'pending', work: ['W21'], evidence: [ev('aaaaaaa1', 'on PROD'), ev('aaaaaaa2', 'not on main')] },
  { id: 'l/I22', title: 'live', status: 'ok', work: ['W22'], evidence: [ev('bbbbbbb1', 'on PROD'), ev('bbbbbbb2', 'on PROD')] },
  { id: 'l/I16', title: 'debt', status: 'pending', work: ['W16'], evidence: [ev('ccccccc1', 'on PROD'), ev('ccccccc2', 'on main, no release step')] },
  { id: 'l/I24', title: 'on STG', status: 'pending', work: ['W24'], evidence: [ev('ddddddd1', 'on main')] },
  { id: 'l/I13', title: 'hints', status: 'boundary', work: ['W13'], evidence: [ev('eeeeeee1', 'on main, no release step')] },
  { id: 'l/I17', title: 'ledgers', status: 'unknown', measured_by: 'self', measure: 'own word' },
  { id: 'l/I23', title: 'timeline', status: 'unknown', work: ['W23'] },
] as LedgerEntry[]
const hasKey = (e: LedgerEntry) => Boolean(e.work?.length)
const measured = (e: LedgerEntry) => e.measured_by ?? 'commits'
const lineage = { ok: true as const, data: { threads: [{ session: 's', repos: [{ repo: 'bifrost-platform', commits: [
  { repo: 'bifrost-platform', sha: 'ddddddd1ffff', at: '2026-12-05T14:00:00Z', work: ['W24'], reached: [{ env: 'stg', at: '2026-12-05T14:10:00Z' }] },
  { repo: 'bifrost-platform', sha: 'bbbbbbb1ffff', subject: 'one', at: '2026-12-05T10:00:00Z', work: ['W22'], reached: [{ env: 'stg', at: '2026-12-05T10:05:00Z' }, { env: 'prod', at: '2026-12-05T10:20:00Z' }] },
  { repo: 'bifrost-platform', sha: 'bbbbbbb2ffff', at: '2026-12-05T11:00:00Z', work: ['W22'], reached: [{ env: 'stg', at: '2026-12-05T11:05:00Z' }, { env: 'prod', at: '2026-12-05T11:10:00Z' }] },
] }] }] } }

describe('stagesOf', () => {
  it('holds an item back by its slowest commit and leaves out what releases nothing or has no commit', () => {
    const st = stagesOf(items, measured, hasKey, lineage, { served: 1, total: 1 })
    expect(st.main).toMatchObject({ items: 4, of: 5, commits: 7, commitsOf: 8, short: ['I21 has 1 commit not on main'] })
    // I13 releases nothing: in main's count, not in STG's or PROD's.
    expect(st.noRelease).toEqual(['I13'])
    // I24 is on main and, by the lineage, on STG; I21's commit off main holds it back at every stage.
    expect(st.stg).toMatchObject({ items: 3, of: 4, lineageRead: true })
    expect(st.prod).toMatchObject({ items: 2, of: 4, commits: 4, commitsOf: 6 })
    expect(st.noCommit).toEqual(['I17'])
    expect(st.notStarted).toEqual(['I23'])
    expect(st.doneCut).toBeNull()
  })
  // 2026-12-05 09:26 CT: with Gitea timing out the ledger served I13 and I14 as "release step not read", and the page
  // counted their 13 commits as short of PROD (PROD 69% -> 50%). A read that failed is not work unshipped.
  it('leaves an item whose release step was not read out of STG and PROD, and names it', () => {
    const more = [...items, { id: 'l/I14', title: 'gov', status: 'pending', work: ['W14'], evidence: [ev('fffffff1', 'on main, release step not read'), ev('fffffff2', 'on PROD')] }] as LedgerEntry[]
    const st = stagesOf(more, measured, hasKey, lineage, { served: 1, total: 1 })
    expect(st.stepNotRead).toEqual(['I14'])
    expect(st.main).toMatchObject({ items: 5, of: 6 })
    expect(st.prod).toMatchObject({ items: 2, of: 4 })
  })
  it('without the lineage counts STG only where a commit is on PROD, and says so', () => {
    const st = stagesOf(items, measured, hasKey, undefined, { served: 1, total: 3 })
    expect(st.stg).toMatchObject({ items: 2, of: 4, lineageRead: false })
    expect(st.doneCut).toEqual({ served: 1, total: 3 })
  })
})

describe('rhythmOf', () => {
  const now = Date.parse('2026-12-05T14:30:00Z')
  it('puts each commit on one clock from its own time to STG and PROD, newest row first, quiet rows saying why', () => {
    const open = items.filter(e => e.status !== 'ok'), done = items.filter(e => e.status === 'ok')
    const r = rhythmOf(open, done, hasKey, lineage, now)
    expect(r.rows.map(x => x.id)).toEqual(['I24', 'I22', 'I21', 'I16', 'I13', 'I17', 'I23'])
    expect(r.rows[0].runs).toEqual([expect.objectContaining({ main: Date.parse('2026-12-05T14:00:00Z'), stg: Date.parse('2026-12-05T14:10:00Z'), prod: null })])
    expect(r.rows[1]).toMatchObject({ state: 'done', toProd: 2 })
    expect(r.rows.find(x => x.id === 'I21')).toMatchObject({ quiet: 'no commit in the last 2 days', offMain: 1 })
    expect(r.rows.find(x => x.id === 'I13')?.quiet).toBe('on main, no release step · no commit in the last 2 days')
    expect(r.rows.find(x => x.id === 'I17')?.quiet).toBe('no Work key')
    expect(r.rows.find(x => x.id === 'I23')?.quiet).toBe('no commit yet')
    // Two commits on PROD in two releases; 20 and 10 minutes from commit to PROD.
    expect(r).toMatchObject({ commits: 2, releases: 2, medianMinutes: 15, from: Date.parse('2026-12-05T10:00:00Z'), to: now, reason: null })
  })
  it('says the commits were not read rather than drawing an empty clock', () => {
    expect(rhythmOf(items, [], hasKey, { ok: false, reason: 'still reading the commits' }, now)).toMatchObject({ rows: [], reason: 'still reading the commits' })
  })
})
