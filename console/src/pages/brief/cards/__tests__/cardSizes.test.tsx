import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CardGrid } from '../Cards'
import type { CardSummary, Family } from '../cardTypes'
import type { CardSizes } from '../useCardSizes'
import { sizePage, sizesOf } from '@/api/briefSizes'

// 2026-12-08, BRIEF-SPEC 5d (Owner): each widget's size is the user's to pick at its corner, S to XL or its default
// (the registry's family), kept on the platform per user, page and block; the grid lays a picked band out at once.
const card = (id: string, size: CardSummary['size'], over: Partial<CardSummary> = {}): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '#', source: 'system', size, ...over })
const sizesFrom = (picked: Record<string, Family>, choose = vi.fn(), note: string | null = null): CardSizes => ({ chosen: id => picked[id], choose, note })

describe('the user\'s widget sizes', () => {
  beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 }) })

  it('draws a picked band over the card\'s family and keeps the family where nothing is picked', () => {
    const { container } = render(<CardGrid cards={[card('conclusion', 'hero'), card('rhythm', 'm')]} sizes={sizesFrom({ conclusion: 'S' })} />)
    const fam = [...container.querySelectorAll<HTMLElement>('.cards > .cards-cell')].map(c => c.dataset.family)
    expect(fam).toEqual(['S', 'M'])
  })

  it('changes a card\'s size with one click at its corner, and the lit one again takes it back to the default', () => {
    // Owner 12-08: a menu took two clicks; the sizes sit side by side.
    const choose = vi.fn()
    const { getByTestId, rerender } = render(<CardGrid cards={[card('rhythm', 'm')]} sizes={sizesFrom({}, choose)} />)
    const pick = () => getByTestId('card-size-rhythm')
    const buttons = () => [...pick().querySelectorAll('button')]
    expect(buttons().map(b => b.textContent)).toEqual(['S', 'M', 'L', 'XL'])
    // Nothing picked: the default is lit, marked as the default.
    expect(buttons().map(b => [b.getAttribute('aria-pressed'), b.hasAttribute('data-auto')])).toEqual([['false', false], ['true', true], ['false', false], ['false', false]])
    fireEvent.click(buttons()[3]!)
    rerender(<CardGrid cards={[card('rhythm', 'm')]} sizes={sizesFrom({ rhythm: 'XL' }, choose)} />)
    expect(buttons()[3]!.getAttribute('aria-pressed')).toBe('true')
    expect(buttons()[3]!.hasAttribute('data-auto')).toBe(false)
    fireEvent.click(buttons()[3]!)
    expect(choose.mock.calls).toEqual([['rhythm', 'XL'], ['rhythm', 'default']])
  })

  it('says on the corner why sizes are not kept, and draws no corner without sizes or for a card picked alone', () => {
    const { container } = render(<CardGrid cards={[card('rhythm', 'm')]} sizes={sizesFrom({}, vi.fn(), 'drawn here, not kept: 405')} />)
    expect(container.querySelector('.card-size')!.getAttribute('title')).toBe('drawn here, not kept: 405')
    expect(render(<CardGrid cards={[card('rhythm', 'm')]} />).container.querySelector('.card-size')).toBeNull()
    expect(render(<CardGrid one cards={[card('rhythm', 'm')]} sizes={sizesFrom({})} />).container.querySelector('.card-size')).toBeNull()
  })

  it('keeps only bands from the platform\'s answer, and keys a page by its preset or its blocks', () => {
    expect(sizesOf({ sizes: { sdk: { a: 'L', b: 'huge' } }, version: 3 })).toEqual({ sizes: { sdk: { a: 'L' } }, version: 3 })
    expect(sizesOf(null)).toEqual({ sizes: {}, version: 0 })
    expect(sizePage('sdk', ['x'])).toBe('sdk')
    expect(sizePage(null, ['ci-flow', 'ci-queue'])).toBe('b:ci-flow,ci-queue')
  })
})
