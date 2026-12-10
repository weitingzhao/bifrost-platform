import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CardSizes } from '../page'
import { SizePick } from '../SizePick'
import type { WidgetFamily } from '../widget'

// 2026-12-08: each widget's size is the reader's to pick at its corner, S to XL or its default.
const sizesFrom = (picked: Record<string, WidgetFamily>, choose = vi.fn(), note: string | null = null): CardSizes => ({ chosen: id => picked[id], choose, note })

describe('the user\'s widget sizes', () => {
  it('changes a card\'s size with one click at its corner, and the lit one again takes it back to the default', () => {
    // A menu took two clicks; the sizes sit side by side.
    const choose = vi.fn()
    const { getByTestId, rerender } = render(<SizePick id="rhythm" name="Rhythm" fallback="M" sizes={sizesFrom({}, choose)} />)
    const pick = () => getByTestId('card-size-rhythm')
    const buttons = () => [...pick().querySelectorAll('button')]
    expect(buttons().map(b => b.textContent)).toEqual(['S', 'M', 'L', 'XL'])
    // Nothing picked: the default is lit, marked as the default.
    expect(buttons().map(b => [b.getAttribute('aria-pressed'), b.hasAttribute('data-auto')])).toEqual([['false', false], ['true', true], ['false', false], ['false', false]])
    fireEvent.click(buttons()[3]!)
    rerender(<SizePick id="rhythm" name="Rhythm" fallback="M" sizes={sizesFrom({ rhythm: 'XL' }, choose)} />)
    expect(buttons()[3]!.getAttribute('aria-pressed')).toBe('true')
    expect(buttons()[3]!.hasAttribute('data-auto')).toBe(false)
    fireEvent.click(buttons()[3]!)
    expect(choose.mock.calls).toEqual([['rhythm', 'XL'], ['rhythm', 'default']])
  })

  it('says on the corner why sizes are not kept', () => {
    const { container } = render(<SizePick id="rhythm" name="Rhythm" fallback="M" sizes={sizesFrom({}, vi.fn(), 'drawn here, not kept: 405')} />)
    expect(container.querySelector('.card-size')!.getAttribute('title')).toBe('drawn here, not kept: 405')
  })
})
