import { describe, expect, it } from 'vitest'
import { releaseHistoryBlock, releaseHistoryOf, RELEASE_HISTORY_SOURCE } from '../releaseHistoryBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

const now = Date.parse('2026-12-09T07:00:00Z')
const spec = parseBriefHash('#brief?b=release-history')
const key = `src:${RELEASE_HISTORY_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'x: HTTP 502' } : { ok: true, data: releaseHistoryOf(body) } }) as unknown as BriefSources

// 2026-12-09, 3-4-verify-release-ci: release-history (I85). The records are the engine's real answer of
// delivery · releases on 2026-12-09, cut to three and to the fields the block reads.
const rec = (run: string, env: string, revision: string, completed_at: string) => ({ run, pipeline: run.replace(/-[0-9]+$/, ''), lane: 'platform', env, revision, completed_at, deploys: true, repos: {} })
const ANSWER = {
  status: { rules: 12, namespace: 'cicd', rule_list: [] },
  records: [
    rec('bifrost-deliver-platform-prod-1796799297', 'prod', 'cabf6371a2b933df74bc37efae53ffbcbdd280d0', '2026-12-09T06:56:25Z'),
    rec('bifrost-deliver-platform-1796798987', 'stg', 'cabf6371a2b933df74bc37efae53ffbcbdd280d0', '2026-12-09T06:51:43Z'),
    rec('bifrost-deliver-platform-prod-1796700000', 'prod', 'a8921bc1689ca1d23cadb93645a0d00d8c4dcf39', '2026-12-07T06:34:09Z'),
  ],
  total: 3,
}

describe('release-history', () => {
  it('one row per record, newest first, and the card counts the last 24 hours', () => {
    const b = releaseHistoryBlock('release-history', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r.map(c => c.text))[0]).toEqual(['Dec 9, 00:56 CT', 'platform', 'prod', 'cabf6371a', 'bifrost-deliver-platform-prod-1796799297'])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '2', unit: 'releases', aside: '1 to PROD' }, say: 'last PROD: platform Dec 9, 00:56 CT' })
  })

  it('an empty answer is none, still measured', () => {
    const b = releaseHistoryBlock('release-history', spec, sources({ ...ANSWER, records: [], total: 0 }), now)
    expect(b.empty).toBe('none')
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0' }, say: 'no PROD release in the records' })
  })

  it('a failed read says why, with no rows', () => {
    const b = releaseHistoryBlock('release-history', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'unmeasured' })
  })

  it('an answer that carries error is a reason, not none', () => {
    expect(() => releaseHistoryOf({ error: 'cannot list release records', records: [] })).toThrow('cannot list release records')
  })
})
