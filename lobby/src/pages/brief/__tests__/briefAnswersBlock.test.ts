import { describe, expect, it } from 'vitest'
import { briefAnswersBlock } from '../briefAnswersBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources, Reading } from '../briefCells'

// PROD 2026-12-10, window ended Dec 9: 86 of 94 replies about progress named no page, and no page showed it (8-3-metrics, m_01M9FJ5HDM).
const now = Date.parse('2026-12-10T15:00:00Z')
const spec = parseBriefHash('#brief?b=brief-answers')
const sources = (readings: Reading[] | null) => ({ evaluation: readings ? { ok: true, data: { readings } } : { ok: false, reason: 'readings: HTTP 502' } }) as BriefSources
const texts = (b: { rows: { text: string }[][] }) => b.rows.map(r => r.map(c => c.text).join(' | '))

const P = 'progress_reply_no_brief_ratio'
const PROD: Reading[] = [
  { name: P, value: 0.915, unit: 'ratio', status: 'ok', samples: 94, note: '86 of 94 replies named no #brief address' },
  { name: P, labels: { domain: 'audit' }, value: null, unit: 'ratio', status: 'too_few', samples: 3, note: '3 of 3 replies named no #brief address' },
  { name: P, labels: { domain: 'ui' }, value: 0.919, unit: 'ratio', status: 'ok', samples: 86 },
  { name: 'ci_reply_no_brief_ratio', value: null, status: 'unmeasured', samples: 0, note: 'recorded none' },
]

describe('brief-answers', () => {
  it('says how many replies gave a page, of all and by domain', () => {
    const b = briefAnswersBlock('brief-answers', spec, sources(PROD), now)
    expect(b.card).toMatchObject({ state: 'watch', gauge: { good: 8, of: 94 }, main: { value: '8.5%' }, say: '8 of 94 replies about progress gave a page' })
    expect(texts(b)).toEqual(['Progress | all | 8 of 94', 'Progress | audit | not measured', 'Progress | ui | 7 of 86', 'CI | all | not measured', 'CI, asked again within 15 minutes | all | not measured'])
  })
  it('is clear only when every reply gave one', () => {
    expect(briefAnswersBlock('brief-answers', spec, sources([{ ...PROD[0]!, value: 0 }]), now).card).toMatchObject({ state: 'clear', main: { value: '100%' } })
  })
  it('says why it has no number, never 0', () => {
    expect(briefAnswersBlock('brief-answers', spec, sources([]), now).card).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
    expect(briefAnswersBlock('brief-answers', spec, sources(null), now)).toMatchObject({ rows: [], empty: 'readings not read: readings: HTTP 502', card: { state: 'unmeasured' } })
  })
})
