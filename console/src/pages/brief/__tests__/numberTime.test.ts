import { describe, expect, it } from 'vitest'
import { pageOf, widgetsOf } from '../../../sdk/agents/index'
import type { CardSummary } from '../cards/cardTypes'
import { SPARE_BLOCKS, WIDGET_BLOCKS, plugOf } from '../plugged'
import { datedCard, ofDays } from '../scopeReads'
import issues from '../widgets/ci-issues.widget'
import type { ScopeData, WidgetModule } from '../widgets/widget'

// m_01M9GYWPX2 (2026-12-10): 94.5% of last midnight, drawn as now's because its block reads the ledger too.
const midnight = Date.parse('2026-12-10T06:00:00Z'), now = midnight + 16 * 3_600_000
const card = { id: 'ci-issues', name: 'CI issues', scope: '', at: '', href: '', source: 'system', size: 'm', chart: null, main: { value: '1', unit: '' }, say: 'most added: platform test-api +72', state: 'watch', gauge: { good: 0, of: 1 }, exceptions: [{ text: 'platform', aside: '94.5%, target 95.0%' }] } as unknown as CardSummary

describe('the time of a number', () => {
  it('is said for every widget, where what it reads is of two times', () => {
    const silent = [...WIDGET_BLOCKS, ...SPARE_BLOCKS].filter(b => b.reads?.some(ofDays) && !b.reads.every(ofDays) && !(b.number_read && b.reads.includes(b.number_read)))
    expect(silent.map(b => `${b.id} reads what is of whole days and what is of now: say which its number is from, as number_read`)).toEqual([])
  })
  it('is of the read it comes from, on the widget and in what its page says', () => {
    const b = WIDGET_BLOCKS.find(x => x.id === 'ci-issues')!, of = (c: CardSummary) => {
      const d = { now, cards: new Map([[c.id, c]]), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() } as unknown as ScopeData
      const all = widgetsOf(d as never, [plugOf(b, new Map<string, WidgetModule>([['ci-issues', issues]]))], [])
      return [all.health.whole[0]!.say, pageOf(all, { kind: 'health', dom: 'ci' } as never, d as never).say]
    }
    expect(of(datedCard(card, new Date(midnight).toISOString()))).toEqual([expect.stringMatching(/^To last midnight: 1 pipeline passes less than its target; platform, 94\.5%/), expect.stringMatching(/^CI pipelines is the furthest off, to last midnight: 1 pipeline passes/)])
    expect(of(card).join()).not.toMatch(/midnight/)
    expect(datedCard({ ...card, id: 'services' }, new Date(midnight).toISOString()).upTo).toBeUndefined()
  })
})
