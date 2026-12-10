import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { standing } from '../../../sdk/PickRow'
import { ScopeFrame } from '../../../sdk/ScopeFrame'
import { ThinLine } from '../../../sdk/ThinLine'
import { TopBar } from '../TopBar'
import { WaySwitch, useWay, wayKey } from '../../../sdk/ways'
import { pageOf, widgetsOf } from '../../../sdk/scopeWidgets'
import { redFirst } from '../../../sdk/widget'
import type { ScopeData, Widget } from '../widgets/widget'

/*
 * m_01M9FBHBT6 (2026-12-10): the lobby seen three ways, one kept by the person, and the thin line's menus.
 */
function Page({ alone }: { alone: boolean }) {
  const [way, choose] = useWay(alone)
  return <><p data-testid="way">{way}</p><WaySwitch way={way} choose={choose} /></>
}
const way = () => screen.getByTestId('way').textContent
beforeEach(() => { localStorage.removeItem(wayKey()); vi.stubGlobal('scrollTo', () => undefined) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the way the page is seen', () => {
  it('is Summary on a first visit, and the one chosen is kept', () => {
    const { unmount } = render(<Page alone={false} />)
    expect(way()).toBe('summary')
    fireEvent.click(screen.getByRole('button', { name: 'Balanced' }))
    expect([way(), localStorage.getItem(wayKey())]).toEqual(['balanced', 'balanced'])
    unmount(); render(<Page alone={false} />)
    expect(way()).toBe('balanced')
  })
  it('a widget opened from Summary shows in Widgets, and leaving it comes back with nothing kept', () => {
    const { rerender } = render(<Page alone={false} />)
    rerender(<Page alone />); expect(way()).toBe('widgets')
    rerender(<Page alone={false} />); expect(way()).toBe('summary')
    expect(localStorage.getItem(wayKey())).toBeNull()
  })
  it('an address with a widget alone opens in Widgets', () => {
    render(<Page alone />); expect(way()).toBe('widgets')
  })
  it('a widget opened from Balanced stays in Balanced', () => {
    localStorage.setItem(wayKey(), 'balanced')
    const { rerender } = render(<Page alone={false} />); rerender(<Page alone />)
    expect(way()).toBe('balanced')
  })
  it('what is kept and unknown is Summary', () => {
    localStorage.setItem(wayKey(), 'loud'); render(<Page alone={false} />)
    expect(way()).toBe('summary')
  })
})

describe('the thin line', () => {
  const line = (n = 1) => <ThinLine parts={[{ id: 'a', name: 'Domain', face: 'CI/CD', menu: <><a href="#x">first {n}</a><a href="#y">second</a></> }, { id: 'b', name: 'Class', face: 'Now', menu: <a href="#z">third</a> }]} />
  const face = (name: string) => screen.getByRole('button', { name })
  it('a tap opens a menu and closes it', () => {
    render(line()); fireEvent.click(face('Domain')); expect(screen.getByText('second')).toBeTruthy()
    fireEvent.click(face('Domain')); expect(screen.queryByText('second')).toBeNull()
  })
  it('Down opens it and goes in, the arrows move, Escape closes it and goes back, and the page is not told', () => {
    const told = vi.fn(); window.addEventListener('keydown', told)
    render(line()); face('Domain').focus()
    fireEvent.keyDown(face('Domain'), { key: 'ArrowDown' }); expect(document.activeElement?.textContent).toBe('first 1')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' }); expect(document.activeElement?.textContent).toBe('second')
    told.mockClear()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect([screen.queryByText('second'), document.activeElement, told.mock.calls.length]).toEqual([null, face('Domain'), 0])
    window.removeEventListener('keydown', told)
  })
  it('stays open while what is under it is read again', () => {
    const { rerender } = render(line(1)); fireEvent.click(face('Domain')); rerender(line(2))
    expect(screen.getByText('first 2')).toBeTruthy()
  })
  it('the mouse crossing it opens none, resting on it opens one, the next at once, and it closes after the mouse leaves', () => {
    vi.useFakeTimers(); render(line())
    const on = (name: string) => fireEvent(face(name).parentElement!, new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
    const off = (name: string) => fireEvent(face(name).parentElement!, new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
    on('Domain'); wait(60); off('Domain'); wait(400); expect(screen.queryByText('second')).toBeNull()
    on('Domain'); wait(100); expect(screen.getByText('second')).toBeTruthy()
    off('Domain'); on('Class'); wait(1); expect(screen.getByText('third')).toBeTruthy()
    off('Class'); wait(150); expect(screen.getByText('third')).toBeTruthy()
    wait(100); expect(screen.queryByText('third')).toBeNull()
  })
})

it('what is in the red stands first, then what is short, each in the order kept', () => {
  const w = (id: string, x: Partial<Widget> = {}) => [id, { id, ...x } as Widget] as const
  const all = new Map([w('a'), w('b', { tone: 'warn' }), w('c', { fault: 'failing' }), w('d'), w('e', { tone: 'bad' })])
  expect(redFirst(['a', 'b', 'g', 'c', 'd', 'e'], id => (id === 'g' ? ['d', 'c'] : [id]).map(x => all.get(x)))).toEqual(['g', 'c', 'e', 'b', 'a', 'd'])
})

/* m_01M9GC4324 (2026-12-10): the switch moved when it was pressed, and so did all that stood under it. */
describe('the first row', () => {
  const d: ScopeData = { now: 0, cards: new Map(), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() }
  const all = widgetsOf(d, []), user = { pages: {}, save: () => undefined } as never
  const draw = (w: 'summary' | 'balanced' | 'widgets', dom: string | null = null) => {
    const scope = { kind: 'now' as const, dom }
    return <ScopeFrame scope={scope} all={all} view={pageOf(all, scope, d)} user={user} text={false} way={w} choose={() => undefined}><p>widgets</p></ScopeFrame>
  }
  it('is the first thing in all three, with the switch at its end, and the switch pressed is the same one after', () => {
    const { container, rerender } = render(draw('summary')), pressed = screen.getByRole('button', { name: 'Balanced' })
    for (const w of ['balanced', 'widgets', 'summary'] as const) for (const dom of [null, 'ci']) {
      rerender(draw(w, dom))
      const row = container.querySelector('.lf')!.firstElementChild!
      expect([row.className, row.lastElementChild!.className], w).toEqual(['lf-row', 'lf-way'])
      expect(screen.getByRole('button', { name: 'Balanced' })).toBe(pressed)
      expect(container.textContent).toContain('widgets')
    }
  })
  it('Balanced says what its number counts', () => {
    render(draw('balanced')); expect(screen.getByTestId('lf-verdict').querySelector('em')!.textContent).toBe('nothing yet')
  })
  it('the glass behind it comes up as the page is scrolled', () => {
    const { container } = render(<TopBar of={{ seat: null } as never} trail={{}} />), glass = container.querySelector<HTMLElement>('.tb-glass')!
    const at = (y: number) => { Object.defineProperty(window, 'scrollY', { value: y, configurable: true }); fireEvent.scroll(window); return Number(glass.style.opacity) }
    expect([at(0), at(28), at(400)]).toEqual([0, 0.5, 1])
    at(0)
  })
})

it('the chips that stand are the first, then the picked, then as many as there is room for, in their order', () => {
  const on = (...ids: number[]) => Array.from({ length: 8 }, (_, i) => ids.includes(i)), ws = Array<number>(8).fill(100)
  expect(standing(ws, on(), 80, 1000, 2, 1)).toBeNull()
  expect(standing(ws, on(), 80, 500, 2, 1)).toEqual([0, 1, 2, 3])
  expect(standing(ws, on(7), 80, 500, 2, 1)).toEqual([0, 1, 2, 7])
  expect(standing(ws, on(), 80, 300, 2, 2)).toEqual([0, 1, 2, 3])
  expect(standing(ws, on(), 80, 120, 2, 1)).toEqual([0])
})
