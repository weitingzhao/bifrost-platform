import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { describe, expect, it } from 'vitest'
import { LoopBottomBar } from '../LoopFrame'
import { loopMenu } from '@/lib/shell/loopFrame'

/** The page's router: a hashchange listener subscribed before the sheet's that re-renders the bar at once, as a
 *  browser does when it runs React's microtask between two listeners of one event. */
function Page() {
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => {
    const sync = () => flushSync(() => setHash(window.location.hash))
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  return <div data-hash={hash}><LoopBottomBar active={loopMenu('laws')} /></div>
}

// Origin: 2026-12-02 PROD phone check item 7 — on a phone the Observe menu stayed open after the address changed
// (reproduced at 390 on the preview: location.hash set, dialog still there). The sheet's listener was keyed on an
// onClose made each render, so the router's re-render mid-dispatch swapped it for one that never saw the event.
describe('Observe sheet', () => {
  it('closes when the place changes, even when the page re-renders during that hashchange', () => {
    render(<Page />)
    fireEvent.click(screen.getByRole('button', { name: /Observe/ }))
    expect(screen.getByRole('dialog', { name: 'Observe' })).toBeInTheDocument()
    act(() => { window.location.hash = '#crew'; window.dispatchEvent(new HashChangeEvent('hashchange')) })
    expect(screen.queryByRole('dialog', { name: 'Observe' })).toBeNull()
  })

  it('closes on Escape', () => {
    render(<Page />)
    fireEvent.click(screen.getByRole('button', { name: /Observe/ }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Observe' })).toBeNull()
  })
})
