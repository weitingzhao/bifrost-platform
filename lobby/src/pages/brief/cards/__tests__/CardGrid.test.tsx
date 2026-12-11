import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { CardGrid } from '../Cards'
import type { CardSummary } from '../cardTypes'

// 2026-12-07, the widget standard (bifrost-ui 9ee8e6e): the grid draws each card in its family's cells from
// cardLayout.layout (it replaces CI line m_01M98NGYQ6's cards-fill row); the zeros fold into All clear under the grid;
// one card picked alone is XL.
const card = (id: string, size: CardSummary['size'], over: Partial<CardSummary> = {}): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '#', source: 'system', size, ...over })

describe('CardGrid', () => {
  // Six columns: the width a desktop draws (jsdom's own is 1024, four columns).
  beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 }) })
  it('draws each card in its family\'s cells, the zeros in All clear under the grid', () => {
    const { container } = render(<CardGrid cards={[card('conclusion', 'hero'), card('rhythm', 'm'), card('merges', 'm'), card('needs', 's', { zero: true })]} />)
    const cells = [...container.querySelectorAll<HTMLElement>('.cards > .cards-cell')]
    expect(cells.map(c => [c.querySelector('.card')!.getAttribute('data-card'), c.dataset.family])).toEqual([['conclusion', 'L'], ['rhythm', 'M'], ['merges', 'M']])
    expect(cells[0]!.style.gridColumn).toBe('1 / span 30')
    expect(cells[1]!.style.gridColumn).toBe('31 / span 30')
    expect(cells[2]!.style.gridRow).toBe('2 / span 1')
    expect(container.querySelector('.cards .card-clear')).toBeNull()
    expect(container.querySelector('.card-clear [data-card="needs"]')).not.toBeNull()
  })

  // 2026-12-08, the Owner on the SDK page: a tile in the summary strip led to no card (the layer cards had folded into
  // the foot row). A page with the strip keeps every card in its cell; nothing folds.
  it('keeps every card in the grid when the page draws the summary strip', () => {
    const cards = [card('conclusion', 'hero'), card('needs', 's', { zero: true }), card('layer', 's', { state: 'unmeasured', say: 'Not measured yet.' })]
    const { container } = render(<CardGrid keep cards={cards} />)
    const cells = [...container.querySelectorAll<HTMLElement>('.cards > .cards-cell')]
    expect(cells.map(c => [c.querySelector('.card')!.getAttribute('data-card'), c.dataset.family])).toEqual([['conclusion', 'L'], ['needs', 'S'], ['layer', 'S']])
    expect(container.querySelector('.card-clear')).toBeNull()
    expect(container.querySelector('[data-card="layer"]')!.getAttribute('data-size')).toBe('s')
  })

  it('draws the card picked alone XL', () => {
    const { container } = render(<CardGrid one cards={[card('rhythm', 'm')]} />)
    const cell = container.querySelector<HTMLElement>('.cards-cell')!
    expect(cell.dataset.family).toBe('XL')
    expect(cell.style.gridRow).toBe('1 / span 2')
  })

  // 2026-12-07, ui-design's review of the frame (m_01M99N40TF): signed out, the map hero showed "unknown" at 68 px; the
  // frame draws not-read itself, in the card's own family, with the reason and no big number.
  it('draws a card that was not read as the frame\'s not-read face, in its family', () => {
    const { container } = render(<CardGrid cards={[card('conclusion', 'hero', { state: 'unmeasured', main: { value: 'unknown', unit: 'off the map' }, say: 'signed out · sign in to read.' })]} />)
    const cell = container.querySelector<HTMLElement>('.cards-cell')!
    expect(cell.dataset.family).toBe('L')
    expect(cell.querySelector('[data-notread]')).not.toBeNull()
    expect(cell.querySelector('.card-big')).toBeNull()
    expect(cell.querySelector('.card-notread')!.textContent).toBe('signed out · sign in to read.')
  })
})
