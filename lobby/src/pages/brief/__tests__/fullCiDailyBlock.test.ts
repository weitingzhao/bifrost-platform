import { describe, expect, it } from 'vitest'
import { fullCiDailyBlock, fullCiDailyOf, FULL_CI_DAILY_SOURCE } from '../fullCiDailyBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

const now = Date.parse('2026-12-09T07:00:00Z')
const spec = parseBriefHash('#brief?b=full-ci-daily')
const key = `src:${FULL_CI_DAILY_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'x: HTTP 502' } : { ok: true, data: fullCiDailyOf(body) } }) as unknown as BriefSources

// 2026-12-09, 3-4-verify-release-ci: full-ci-daily (I85). The notes are get_full_ci's real answer of 2026-12-09, cut.
const GREEN = { at: '2026-12-09T06:35:47Z', full_ci: { commit: 'a8921bc1689ca1d23cadb93645a0d00d8c4dcf39', created: '2026-12-09T06:32:15Z', green: 'ci-full-a8921bc1689c-20261209' }, text: 'Full CI green: ci-full-a8921bc1689c-20261209 of a8921bc1689ca1d23cadb93645a0d00d8c4dcf39.' }
const STARTED = { at: '2026-12-09T06:32:15Z', full_ci: { started: ['ci-full-a8921bc1689c-20261209'] }, text: 'Full CI started: ci-full-a8921bc1689c-20261209.' }
const RED = { at: '2026-12-08T17:39:43Z', full_ci: { alert: true, commit: '0ce43a9a06b9456b3e32df340fc3908c53968581', failed_tasks: ['test-console-shard-1'], run: 'ci-full-0ce43a9a06b9-20261208', unread: 3 }, text: 'Full CI run ci-full-0ce43a9a06b9-20261208 ended red; failed tasks: test-console-shard-1.' }

describe('full-ci-daily', () => {
  it('lists finished runs only, and a green newest run is a clear card', () => {
    const b = fullCiDailyBlock('full-ci-daily', spec, sources({ runs: [GREEN, STARTED, RED] }), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['Dec 9, 00:35 CT', 'ci-full-a8921bc1689c-20261209', 'a8921bc16', 'green', '–'],
      ['Dec 8, 11:39 CT', 'ci-full-0ce43a9a06b9-20261208', '0ce43a9a0', 'red', 'test-console-shard-1'],
    ])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: 'green', aside: '1 red of 2' }, exceptions: [] })
  })

  it('a red newest run names its failed tasks', () => {
    const b = fullCiDailyBlock('full-ci-daily', spec, sources({ runs: [RED] }), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: 'red' } })
    expect(b.card?.exceptions).toEqual([expect.objectContaining({ key: 'you', text: 'failed: test-console-shard-1', aside: 'ci-full-0ce43a9a06b9-20261208' })])
  })

  it('only started notes: no verdict yet, still measured', () => {
    const b = fullCiDailyBlock('full-ci-daily', spec, sources({ runs: [STARTED] }), now)
    expect(b.empty).toBe('none')
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '–' } })
  })

  it('a failed read says why, with no rows', () => {
    const b = fullCiDailyBlock('full-ci-daily', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'unmeasured' })
  })
})
