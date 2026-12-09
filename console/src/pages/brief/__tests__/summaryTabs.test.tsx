import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SummaryStrip } from '../BriefHead'
import type { CardSummary } from '../cards/cardTypes'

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
})
