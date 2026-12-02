// 2026-12-02, City walk on PROD at 1280: ui 0.76.1 let every card cell break anywhere, so a building's Inside table drew
// "Memor / y" and "Roo / m". Only a cell with a long unbroken run (a route, a package path) may break inside a word.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CardView } from '@bifrost/ui/city/CardView'

describe('card table wrapping', () => {
  it('lets only a long unbroken run break inside a word', () => {
    const { container } = render(<CardView body={[{ kind: 'table', head: [{ label: 'Name' }, { label: 'Route' }], rows: [
      { key: 'a', cells: ['Memory', 'GET /api/v1/catalog/domain?id=foundation'] },
    ] }]} />)
    const [name, route] = [...container.querySelectorAll('td')]
    expect(name.className ?? '').not.toContain('g2-long')
    expect(route.className).toContain('g2-long')
  })
})

// 2026-12-02, regression: ui 0.84.14 rewrote the table cells and dropped data-label, so every Ledger table on a phone
// (one card per row) lost its column names (restored in ui b64f96c, 0.87.3). Every cell after the first carries its
// column's name; the first (the row's name) carries none.
describe('card table cells name their column', () => {
  it('every cell after the first carries data-label = its column', () => {
    const { container } = render(<CardView body={[{ kind: 'table', head: [{ label: 'Name' }, { label: 'Kind' }, { label: 'Readings', num: true }], rows: [
      { key: 'a', cells: ['CPU', 'Room', '31%'] },
    ] }]} />)
    const tds = [...container.querySelectorAll('tbody td')]
    expect(tds.map(td => td.getAttribute('data-label'))).toEqual([null, 'Kind', 'Readings'])
  })
})
