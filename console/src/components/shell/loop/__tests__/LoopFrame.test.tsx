import { afterEach, expect, it } from 'vitest'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { LoopBottomBar } from '../LoopFrame'
import { loopMenu } from '@/lib/shell/loopFrame'
import { useScrolled } from '@/lib/shell/useScrolled'
import main from '../../../../main.tsx?raw'
import vite from '../../../../../vite.config.ts?raw'

afterEach(() => { cleanup(); Object.defineProperty(window, 'scrollY', { value: 0, configurable: true }) })

// Design rule 34 (design-system.md, 2026-12-02): the scroll edge behind the bar shows only once the page has scrolled.
it('knows whether the page has scrolled, so the scroll edge shows only then', () => {
  const { result } = renderHook(() => useScrolled())
  expect(result.current).toBe(false)
  act(() => { Object.defineProperty(window, 'scrollY', { value: 120, configurable: true }); window.dispatchEvent(new Event('scroll')) })
  expect(result.current).toBe(true)
  act(() => { Object.defineProperty(window, 'scrollY', { value: 0, configurable: true }); window.dispatchEvent(new Event('scroll')) })
  expect(result.current).toBe(false)
})

// Dark look landing 2026-12-02 (landing-handoff.md): the look and the layout layer are opt-in imports after the
// Console's own sheets, each aliased before the bare styles entry (which would swallow them); without the layout
// layer a phone's sheet or dialog sat below the screen.
it('imports the dark look and the layout layer after the Console sheets, aliased before the styles entry', () => {
  const at = (s: string) => main.indexOf(s)
  expect(at("import './styles/opsDecisions.css'")).toBeGreaterThan(0)
  expect(at("import '@bifrost/ui/styles/ops-look'")).toBeGreaterThan(at("import './styles/opsDecisions.css'"))
  expect(at("import '@bifrost/ui/styles/layout'")).toBeGreaterThan(at("import './styles/opsDecisions.css'"))
  const bare = vite.indexOf("find: '@bifrost/ui/styles',")
  expect(vite.indexOf("find: '@bifrost/ui/styles/ops-look'")).toBeGreaterThan(-1)
  expect(vite.indexOf("find: '@bifrost/ui/styles/ops-look'")).toBeLessThan(bare)
  expect(vite.indexOf("find: '@bifrost/ui/styles/layout'")).toBeLessThan(bare)
})

// ISSUE-117 (2026-12-02): the phone's bottom bar ran edge to edge while the bar, tabs and cards sat on the gutter, and
// read as jarring. It floats like the side nav, its sides on the page's gutter.
it('floats the bottom bar on the page gutter instead of edge to edge', () => {
  render(<LoopBottomBar active={loopMenu('loop')} />)
  const bar = screen.getByRole('navigation', { name: 'Main' })
  expect(bar.className).toContain('inset-x-[var(--ops-gutter,16px)]')
  expect(bar.className).not.toContain('inset-x-0')
  expect(bar.className).toContain('rounded-2xl')
})
