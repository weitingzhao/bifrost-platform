import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { OwnerConsoleData } from '@/pages/shell/owner/useOwnerConsole'
import { LoopWaiting } from '../LoopWaiting'

afterEach(() => { cleanup(); localStorage.clear() })

const approval = (id: string, track: 'law' | 'daily') => ({ id, action: track === 'law' ? 'amend_law' : 'owner_run_command', tier: 'C', params: {}, params_hash: 'h',
  status: 'pending', reason: '', requester: 'x', track, summary: `Card ${id}`, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString() })
const data = (over: { count?: unknown; alertsError?: string | null } = {}) => ({
  now: Date.now(), actionDomains: new Map(), alerts: { yours: [] }, alertsError: over.alertsError ?? null,
  needsYou: { now: Date.now(), count: over.count ?? { state: 'known', count: 2 }, decide: [approval('a', 'law'), approval('b', 'daily')], terminal: [], check: [],
    openQuestions: [], runtimeItems: [], recent: [] },
}) as unknown as OwnerConsoleData

// Dark look landing 2026-12-02 (landing-handoff.md): the group buttons were drawn by the page's own classes. The UI
// owner's review of 7ed49e3e7 (2026-12-02): as a segmented control they read as one disabled grey block, and they are
// jump buttons, not a choice; one library button per group, the same in both modes, the open-mode switch stays segmented.
it('draws one library button per group, the same in both modes, and marks the group shown one at a time', () => {
  const { unmount } = render(<LoopWaiting data={data()} />)
  const all = within(screen.getByRole('group', { name: 'Groups' })).getAllByRole('button')
  expect(all.map(b => b.getAttribute('data-slot'))).toEqual(Array(5).fill('button'))
  expect(all.every(b => b.getAttribute('aria-pressed') == null)).toBe(true)
  expect(screen.getByRole('group', { name: 'How the groups open' }).getAttribute('data-slot')).toBe('segment-control')
  unmount()
  localStorage.setItem('bifrost.console.waiting.open', 'one')
  render(<LoopWaiting data={data()} />)
  const groups = screen.getByRole('group', { name: 'Groups' })
  expect(within(groups).getAllByRole('button').map(b => b.getAttribute('data-slot'))).toEqual(Array(5).fill('button'))
  expect(within(groups).getByRole('button', { name: /Laws/ }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(within(groups).getByRole('button', { name: /Platform/ }))
  expect(within(groups).getByRole('button', { name: /Platform/ }).getAttribute('aria-pressed')).toBe('true')
  expect(within(groups).getByRole('button', { name: /Laws/ }).getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByText('Card b')).toBeTruthy()
  expect(screen.queryByText('Card a')).toBeNull()
})

// Same landing: the two read failures were bare lines of text; they are the shared state strip, read as a status.
it('says a short read and a failed alerts read with the shared state strip', () => {
  render(<LoopWaiting data={data({ count: { state: 'unknown', reason: 'approvals: HTTP 401' }, alertsError: 'HTTP 502' })} />)
  const strips = screen.getAllByRole('alert')
  expect(strips.map(s => s.getAttribute('data-sr-state'))).toEqual(['stale', 'failed'])
  expect(strips[0].textContent).toContain('These lists may be short: approvals: HTTP 401')
  expect(strips[1].textContent).toContain('What needs your hands could not be read')
})

// PROD review of Loop · Overview, 2026-12-05 (10-cockpit/I1): under layout rules v0 the page's answer says what was
// not read; the strips said it a second time. Control: the case above, without answered.
it('leaves the read strips to the page answer when the page is answered', () => {
  render(<LoopWaiting answered data={data({ count: { state: 'unknown', reason: 'approvals: HTTP 401' }, alertsError: 'HTTP 502' })} />)
  expect(screen.queryAllByRole('alert')).toEqual([])
})

// Same review: each waiting row was a bordered card inside its group's card, and the total sat in a card above the
// groups; layout rules v0 keep cards flat and one answer per page.
it('draws the groups as flat v0 cards with plain rows, and no total of its own', () => {
  const { container } = render(<LoopWaiting data={data()} />)
  expect(container.querySelector('[aria-label="Waiting on you"]')?.getAttribute('data-layout')).toBe('v0')
  const laws = container.querySelector('[data-waiting-group="laws"]')!
  expect(laws.className).toContain('v0-panel')
  expect(laws.getAttribute('data-waiting-word')).toBe('degraded')
  expect([...laws.querySelectorAll('li')].some(li => /\bborder\b|rounded/.test(li.className))).toBe(false)
  expect(screen.queryByText(/things? waits? on you/)).toBeNull()
})

// STG review of the dark look 2026-12-02 (stg-overview-390.png): signed out, the total said Unknown while every empty
// group and "Decided recently" said 0 and "Nothing in the last days"; a list that was not read is a dash, not none.
it('writes a dash, not 0, for empty groups and decisions when the lists may be short', () => {
  render(<LoopWaiting data={data({ count: { state: 'unknown', reason: 'approvals (engine): sign in to read (HTTP 401)' } })} />)
  const groups = within(screen.getByRole('group', { name: 'Groups' })).getAllByRole('button')
  const empty = groups.filter(b => !/Laws/.test(b.textContent ?? '') && b.textContent?.includes('–'))
  expect(empty.length).toBeGreaterThan(0)
  expect(groups.some(b => /\b0\b/.test(b.textContent ?? ''))).toBe(false)
  expect(screen.getAllByText(/Decided recently · –/).length).toBeGreaterThan(0)
  expect(screen.queryByText('Nothing in the last days.')).toBeNull()
})

// Positive control of the case above: with the count read, an empty list is a real 0.
it('keeps 0 for empty groups when the count was read', () => {
  render(<LoopWaiting data={data()} />)
  const groups = within(screen.getByRole('group', { name: 'Groups' })).getAllByRole('button')
  expect(groups.some(b => /\b0\b/.test(b.textContent ?? ''))).toBe(true)
  expect(screen.getAllByText('Decided recently · 0').length).toBeGreaterThan(0)
})

// Same review: signed out, the strip offers the way in instead of a paragraph about HTTP 401 (ISSUE-117).
it('offers Sign in on the strip when the short read is a signed-out one', () => {
  let asked = 0
  const onAsk = () => { asked += 1 }
  window.addEventListener('bifrost:sign-in', onAsk)
  render(<LoopWaiting data={data({ count: { state: 'unknown', reason: 'approvals: HTTP 401' } })} />)
  const strip = screen.getAllByRole('alert')[0]
  expect(strip.textContent).toContain('Sign in to read everything')
  fireEvent.click(within(strip).getByRole('button', { name: 'Sign in' }))
  window.removeEventListener('bifrost:sign-in', onAsk)
  expect(asked).toBe(1)
})

// Same review, ZONE-1 五: each group's explaining sentence took a line; it opens from a "?" beside the title.
it('keeps each group explanation behind a ? beside the title', () => {
  render(<LoopWaiting data={data()} />)
  expect(screen.queryByText(/open one to approve or reject it/)).toBeNull()
  expect(screen.getAllByRole('button', { name: /^About / }).length).toBe(5)
})

// Control for the case above: the sentence is still there, one press away.
it('opens a group explanation from its ?', () => {
  render(<LoopWaiting data={data()} />)
  fireEvent.click(screen.getByRole('button', { name: 'About Laws' }))
  expect(screen.getByRole('note').textContent).toContain('open one to approve or reject it')
})

// STG 390 review 2026-12-03 (overview-buttons-2026-12-03/stg-overview-390.png): the strip's reason was cut with an
// ellipsis; the reason wraps onto its own line.
it('lets the short-read reason wrap instead of cutting it', () => {
  render(<LoopWaiting data={data({ count: { state: 'unknown', reason: 'approvals (engine): sign in to read (HTTP 401)' } })} />)
  const strip = screen.getAllByRole('alert')[0]
  expect(strip.className).toContain('[&>span]:whitespace-normal')
  expect(strip.textContent).toContain('approvals (engine): sign in to read (HTTP 401)')
})

// STG review 2026-12-03 (stg-overview-v2-390/820.png): the "?" was a tall oval where buttons are raised to 44px, and
// at 820 the strip's Sign in fell to the start of the second line; the "?" grows to 44px on both axes and the action
// keeps to the end of its line.
it('keeps the "?" round at touch size and the strip action at the end', () => {
  render(<LoopWaiting data={data({ count: { state: 'unknown', reason: 'approvals (engine): sign in to read (HTTP 401)' } })} />)
  const tip = screen.getByRole('button', { name: 'About Laws' })
  expect(tip.className).toContain('max-lg:size-11')
  expect(tip.className).toContain('pointer-coarse:size-11')
  expect(screen.getAllByRole('alert')[0].className).toContain('[&>:last-child]:ml-auto')
})
