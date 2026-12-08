// @vitest-environment jsdom
// 2026-12-07, Foundation 地图's check of 986c54b41 on 5194: a click on the off-map card's small line (a link into the
// brief) jumped the page to b=map-off-map instead of opening the card in place, so one card did two things. On a page
// whose cards open, every link of a card into the brief opens it here; a modifier click keeps the link's own page.
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CardGrid } from '../cards/Cards'
import type { CardSummary } from '../cards/cardTypes'

const card = (id: string): CardSummary => ({
  id, name: id, scope: 'foundation', at: null, every: '60 s', main: { value: '1', unit: 'off the map' }, say: '1 off the map · oldest 0 d',
  state: 'watch', exceptions: [], chart: null, href: `#brief?b=${id}&line=0-2-catalog`, source: 'system', size: 'm',
})

afterEach(cleanup)

describe('a card that opens in place', () => {
  // Six columns: the width a desktop draws (jsdom's own is 1024, four columns).
  beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 }) })
  it('a link into the brief opens it here; a modifier click and its controls do not', () => {
    const toggle = vi.fn()
    const { container } = render(<CardGrid cards={[card('map-off-map'), card('map-domains')]} opening={{ open: [], toggle, detail: () => null }} />)
    const link = container.querySelector<HTMLAnchorElement>('[data-card="map-off-map"] a.card-t')!
    const plain = fireEvent.click(link)
    expect(plain).toBe(false) // default prevented: no jump to b=map-off-map
    expect(toggle).toHaveBeenLastCalledWith('map-off-map')
    expect(fireEvent.click(link, { metaKey: true })).toBe(true)
    expect(toggle).toHaveBeenCalledTimes(1)
    fireEvent.click(container.querySelector('[data-card="map-domains"] .card-say')!)
    expect(toggle).toHaveBeenLastCalledWith('map-domains')
  })

  it('draws the open card ringed and its detail after it', () => {
    const { container } = render(<CardGrid cards={[card('map-off-map'), card('map-domains')]} opening={{ open: ['map-off-map'], toggle: () => {}, detail: id => <section data-detail={id} /> }} />)
    // The detail's cell is XL in the rows under the band, after the band's cards in reading order.
    const cells = [...container.querySelectorAll<HTMLElement>('.cards > .cards-cell')]
    expect(cells.map(c => c.dataset.detailCell != null ? 'detail' : c.querySelector('.card')!.getAttribute('data-card'))).toEqual(['map-off-map', 'map-domains', 'detail'])
    expect([cells[2]!.dataset.family, cells[2]!.style.gridRow]).toEqual(['XL', '2 / span 2'])
    expect(container.querySelector('[data-card="map-off-map"]')!.hasAttribute('data-open')).toBe(true)
  })

  it('a board draws no opening: the link stays a link', () => {
    const { container } = render(<CardGrid cards={[card('map-off-map')]} />)
    expect(container.querySelector('[data-openable]')).toBeNull()
    expect(fireEvent.click(container.querySelector('[data-card="map-off-map"] a.card-t')!)).toBe(true)
  })
})
