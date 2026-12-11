import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SummaryStrip } from '../BriefHead'
import type { CardSummary } from '../cards/cardTypes'
import { openingOf } from '../summaryGoal'
import { SummaryGoalView } from '../SummaryGoalView'

// 2026-12-08, BRIEF-SPEC 5e (Owner): the Summary row has one tab format: every tab the same size, three lines, no
// wrapping; a card's short name (tab, 14 characters at most) is what its tab shows, its name otherwise.
const card = (id: string, over: Partial<CardSummary> = {}): CardSummary => ({ id, name: `${id} the long name`, scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '#', source: 'system', size: 'm', ...over })

describe('the Summary row\'s tabs', () => {
  it('shows a card\'s short tab name, else its name, keeping the whole name on hover', () => {
    const { container } = render(<SummaryStrip cards={[card('rhythm', { tab: 'Rhythm' }), card('merges')]} picked={null} />)
    const tabs = [...container.querySelectorAll<HTMLElement>('.brief-tile')]
    expect(tabs.map(t => t.querySelector('.brief-tile-nm')!.textContent)).toEqual(['Rhythm', 'merges the long name'])
    expect(tabs[0]!.title.startsWith('rhythm the long name:')).toBe(true)
  })
  // 2026-12-09, the Owner: the goal and the tabs are one group, the total and what it is made of.
  it('sits in one frame with the page\'s goal, whose rows fold; a picked tab leaves the total and the tabs', () => {
    const goal = openingOf('All of it', [{ row: { id: 'a', name: 'A', goal: 'g', href: '#', state: 'at', pct: '100%', frac: '1 / 1', what: '', gap: '0', moved: null }, share: 1 }])
    const tabs = <SummaryStrip cards={[card('a')]} picked={null} />
    const all = render(<SummaryGoalView s={goal} tabs={tabs} />).container
    expect(all.querySelector('.summary-goal > .brief-summary-wrap .brief-tile')).not.toBeNull()
    expect(all.querySelector<HTMLDetailsElement>('.summary-goal-more')!.open).toBe(false)
    const one = render(<SummaryGoalView s={goal} tabs={tabs} alone />).container
    expect([one.querySelector('.summary-goal-n')!.textContent, one.querySelectorAll('.brief-tile').length, one.querySelector('table')]).toEqual(['Now100%1 / 1 widgets at their own target', 1, null])
  })
})
