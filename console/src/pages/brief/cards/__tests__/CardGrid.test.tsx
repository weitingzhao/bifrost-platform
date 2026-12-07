import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CardGrid } from '../Cards'
import type { CardSummary } from '../cardTypes'

// 2026-12-07, CI line m_01M98NGYQ6: the CI report's last medium cards left four columns empty; the grid now draws the
// last row's medium and small cards in one row that splits its columns between them (fillRow).
const card = (id: string, size: CardSummary['size'], over: Partial<CardSummary> = {}): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '#', source: 'system', size, ...over })

describe('CardGrid', () => {
  it('draws the last row\'s medium cards side by side, splitting the row', () => {
    const { container } = render(<CardGrid cards={[card('conclusion', 'm', { wide: true }), card('issues', 'hero'), card('stuck', 'hero'), card('rhythm', 'm'), card('merges', 'm'), card('needs', 's', { zero: true })]} />)
    const fill = screen.getByTestId('cards-fill')
    expect([...fill.querySelectorAll(':scope > .card')].map(c => c.getAttribute('data-card'))).toEqual(['rhythm', 'merges'])
    expect(fill.style.getPropertyValue('--fill')).toBe('2')
    expect(container.querySelectorAll('.card[data-card="rhythm"]')).toHaveLength(1)
  })
})
