import { fireEvent, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { TopBar } from '../TopBar'

// m_01M9GC4324 (2026-12-10)
it('the glass behind the bar comes up as the page is scrolled', () => {
  const { container } = render(<TopBar of={{ seat: null } as never} trail={{}} />), glass = container.querySelector<HTMLElement>('.tb-glass')!
  const at = (y: number) => { Object.defineProperty(window, 'scrollY', { value: y, configurable: true }); fireEvent.scroll(window); return Number(glass.style.opacity) }
  expect([at(0), at(28), at(400)]).toEqual([0, 0.5, 1])
  at(0)
})
