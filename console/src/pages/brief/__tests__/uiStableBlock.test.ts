import { describe, expect, it } from 'vitest'
import { uiStableBlock } from '../uiStableBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources, Reading } from '../briefCells'

// PROD 2026-12-10, window ended Dec 9 (8-3-metrics, m_01M9FJ5HDM).
const now = Date.parse('2026-12-10T15:00:00Z')
const spec = parseBriefHash('#brief?b=ui-stable')
const sources = (readings: Reading[] | null) => ({ evaluation: readings ? { ok: true, data: { readings } } : { ok: false, reason: 'readings: HTTP 502' } }) as BriefSources
const texts = (b: { rows: { text: string }[][] }) => b.rows.map(r => r.map(c => c.text).join(' | '))

const PROD: Reading[] = [
  { name: 'ui_stable_moves', value: 54, unit: 'count', status: 'ok', samples: 54, prev: 11, prev_status: 'ok' },
  { name: 'ui_stable_blocks', value: 3, unit: 'count', status: 'ok', samples: 3, prev: 0, prev_status: 'ok' },
  { name: 'ui_stable_lag_p50_seconds', value: 300, unit: 'seconds', status: 'ok', samples: 54, prev: 240, prev_status: 'ok' },
]

describe('ui-stable', () => {
  it('says how long a commit takes to reach it, beside the window before', () => {
    const b = uiStableBlock('ui-stable', spec, sources(PROD), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '5m', unit: 'to reach it' }, say: 'moved 54 times; 3 commits kept off it' })
    expect(texts(b)).toEqual(['Half the commits reach it within | 5m | 4m', 'Times it moved to a newer commit | 54 | 11', 'Commits kept off it: they would have broken the Console | 3 | 0'])
  })
  it('says why it has no number, never 0', () => {
    expect(uiStableBlock('ui-stable', spec, sources([{ name: 'ui_stable_lag_p50_seconds', value: null, note: 'too few' }]), now).card).toMatchObject({ state: 'unmeasured', say: 'too few' })
    expect(uiStableBlock('ui-stable', spec, sources(null), now)).toMatchObject({ rows: [], card: { state: 'unmeasured' } })
  })
})
