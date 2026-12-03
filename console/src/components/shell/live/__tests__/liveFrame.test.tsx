// LANE-UIDESIGN shell v5 (2026-12-03): ?frame=live draws the same pages in the live frame; its sidebar lists what
// waits on the viewer from the reads the Console already makes, and its scope button opens every menu's pages.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const now = Date.now(), t = (m: number) => new Date(now - m * 60000).toISOString()
const CARDS = vi.hoisted(() => [
  { id: 'a1', action: 'start_pipeline_run', tier: 'C', params: {}, params_hash: '', status: 'pending', reason: '', requester: 'console', created_at: new Date(Date.now() - 12 * 60_000).toISOString(), expires_at: '', summary: 'Deploy platform to PROD' },
])
vi.mock('@/api/approvals', async orig => ({ ...(await orig<typeof import('@/api/approvals')>()), fetchApprovalList: vi.fn(async () => CARDS), fetchApprovalSummaries: vi.fn(async () => CARDS) }))
vi.mock('@/api/questions', async orig => ({ ...(await orig<typeof import('@/api/questions')>()), fetchQuestionList: vi.fn(async () => []) }))
vi.mock('@/api/telemetry', async orig => ({ ...(await orig<typeof import('@/api/telemetry')>()), fetchTelemetryAlerts: vi.fn(async () => ({ generated_at: t(0), alerts: [] })) }))
vi.mock('@/api/seatStatus', async orig => ({ ...(await orig<typeof import('@/api/seatStatus')>()), fetchSeatStatuses: vi.fn(async () => [{ seat: '8-ui', message_id: 'm', at: t(1), goal: 'g', doing: 'Drawing the frame', percent: 0, percent_basis: '', next: '', stale: false }]) }))
vi.mock('@/hooks/usePlatformAuth', () => ({ usePlatformAuth: () => ({ caps: { authenticated: true, principal: 'viewer-a', role: 'viewer', can_operate: false, can_admin: false } }) }))
vi.mock('@/domains/foundation/bus/liveRefresh', () => ({ useLiveInterval: (ms: number) => ms }))

import { approvalHref, questionHref } from '@/lib/shell/consoleRoutes'
import { LiveFrame, isHomeAddress, paneTitle } from '../LiveFrame'

const mount = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <LiveFrame status={{ line: 'All up', tone: 'ok', env: 'stg', onRefresh: () => undefined }}><p>Page body</p></LiveFrame>
  </QueryClientProvider>,
)

describe('LiveFrame', () => {
  beforeEach(() => { localStorage.clear(); window.history.replaceState(null, '', '/#command') })
  it('lists what waits and who is working, and keeps the page in the pane', async () => {
    mount()
    expect(await screen.findByText('Deploy platform to PROD')).toBeTruthy()
    expect(await screen.findByText('8-ui')).toBeTruthy()
    expect(screen.getByText('Page body')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Now/ })).toBeTruthy()
  })
  it('folds a section and keeps that for the viewer', async () => {
    mount()
    const head = (await screen.findAllByRole('button', { name: /^Needs you/ })).find(b => b.hasAttribute('aria-expanded'))!
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
    const kept = Object.keys(localStorage).find(k => k.endsWith(':viewer-a'))!
    expect(JSON.parse(localStorage.getItem(kept)!).stacks.loop.find((x: { src: string }) => x.src === 'need').shut).toBe(true)
  })
  it('hides the sidebar and offers it back', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Hide sidebar/ }))
    const pane = screen.getByRole('region', { name: /Overview|Loop/ })
    expect(within(pane).getByRole('button', { name: /Show sidebar/ })).toBeTruthy()
  })
  // LANE-UIDESIGN 2026-12-03: with the sidebar folded the pane kept only Show sidebar, so the other views and menus
  // were out of reach; the settled prototype keeps the scope button beside it.
  it('keeps the scope button and its switcher at the top left with the sidebar folded', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Hide sidebar/ }))
    const pane = screen.getByRole('region', { name: /Overview|Loop/ })
    fireEvent.click(within(pane).getByRole('button', { name: /^Now/ }))
    expect(await screen.findByText('City')).toBeTruthy()
  })
})

const CARD_HREF = approvalHref('a1')

// LANE-UIDESIGN shell v5 (2026-12-03): right-click (or a long press) on a row opens its menu; Open beside puts the
// page in a frameless pane of its own address, which can become the main page or close.
describe('LiveFrame panes', () => {
  beforeEach(() => { localStorage.clear(); window.history.replaceState(null, '', '/#command') })
  it('opens a card beside the page from its row menu, swaps it in, and closes it', async () => {
    mount()
    const row = (await screen.findByText('Deploy platform to PROD')).closest('button')!
    fireEvent.contextMenu(row)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open beside' }))
    const frame = await screen.findByTitle('Card')
    expect(frame.getAttribute('src')).toBe(`/?pane=1${CARD_HREF}`)
    expect(screen.getByRole('region', { name: 'Card' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Make this the main page' }))
    expect(window.location.hash).toBe(CARD_HREF)
    const kept = Object.keys(localStorage).find(k => k.endsWith(':viewer-a'))!
    expect(JSON.parse(localStorage.getItem(kept)!).panes).toEqual([{ href: '#command' }])
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByTitle('Overview')).toBeNull()
  })
  it('pins from the row menu', async () => {
    mount()
    fireEvent.contextMenu((await screen.findByText('Deploy platform to PROD')).closest('button')!)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }))
    const kept = Object.keys(localStorage).find(k => k.endsWith(':viewer-a'))!
    expect(JSON.parse(localStorage.getItem(kept)!).pins).toEqual(['card:a1'])
  })
  it('names a pane by its page, or by what a card or a question is', () => {
    expect(paneTitle('#work?section=ci')).toBe('CI')
    expect(paneTitle(CARD_HREF)).toBe('Card')
    expect(paneTitle(questionHref('q1'))).toBe('Question')
  })
})

// LANE-UIDESIGN 2026-12-03: the live frame missed parts of the settled shell prototype (the design line's list of
// differences): the page's large title, the current page's row, the foot's account, status and bell, the four views
// and the grouped menus in the switcher, Map under Now, a phone that opens on the list, and no filler in empty sections.
describe('LiveFrame against the settled shell', () => {
  beforeEach(() => { localStorage.clear(); window.history.replaceState(null, '', '/#command') })
  // STG design review 2026-12-03: the subtitle said 6 things wait on you while the Overview page said 0; all six were
  // firing alerts, which are notices. The count is the decisions only; alerts are named apart.
  it('counts only what asks for a decision in the subtitle and names firing alerts apart', async () => {
    const { fetchTelemetryAlerts } = await import('@/api/telemetry')
    vi.mocked(fetchTelemetryAlerts).mockResolvedValue({ generated_at: t(0), alerts: [{ state: 'firing', activeAt: t(-60), labels: { alertname: 'NodeDown', severity: 'warning' }, annotations: {} }] } as never)
    mount()
    const pane = await screen.findByRole('region', { name: 'Overview' })
    expect(await within(pane).findByText('1 thing waits on you · 1 alert firing')).toBeTruthy()
    vi.mocked(fetchTelemetryAlerts).mockResolvedValue({ generated_at: t(0), alerts: [] })
  })
  it('gives the page a large title and a line, the current page a row, and the foot status and a bell', async () => {
    mount()
    const pane = await screen.findByRole('region', { name: 'Overview' })
    expect(within(pane).getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    expect(await within(pane).findByText('1 thing waits on you')).toBeTruthy()
    expect(within(pane).getByRole('button', { name: 'Layout' })).toBeTruthy()
    expect(document.querySelector('.live-current')?.textContent).toContain('Overview')
    expect(screen.getByRole('button', { name: /^Status: STG · All up/ })).toBeTruthy()
    expect(await screen.findByRole('button', { name: /^Inbox, 1 waiting/ })).toBeTruthy()
    expect(screen.queryByText('Nothing here now')).toBeNull()
  })
  it('opens the switcher with the four views, the menus in their groups, and Map under Now', async () => {
    mount()
    fireEvent.click((await screen.findAllByRole('button', { name: /Now/ }))[0])
    const nav = await screen.findByRole('navigation', { name: 'Menus and pages' })
    expect(within(within(nav).getByRole('group', { name: 'Views' })).getAllByRole('link').map(a => a.textContent)).toEqual(['Console', 'City', 'Signals', 'Agents'])
    expect(within(nav).getByText('Take part')).toBeTruthy()
    expect(within(nav).getByText('Watch')).toBeTruthy()
    expect(within(nav).getByRole('button', { name: 'Map' })).toBeTruthy()
  })
  // LANE-UIDESIGN STG review 2026-12-03 (platform 47855aa45): resting on City went to City, a page without
  // this shell, so the switcher and its Escape-back were gone. The views go only on a click.
  it('does not go to a view a mouse rests on', async () => {
    mount()
    fireEvent.click((await screen.findAllByRole('button', { name: /Now/ }))[0])
    const nav = await screen.findByRole('navigation', { name: 'Menus and pages' })
    const views = within(nav).getByRole('group', { name: 'Views' })
    // STG review 2026-12-03 of ea78228ca: with data-rest gone the views had no hover mark; they glide like the menus.
    expect(views.hasAttribute('data-glide-box')).toBe(true)
    for (const a of within(views).getAllByRole('link')) { expect(a.hasAttribute('data-rest')).toBe(false); expect(a.hasAttribute('data-glide')).toBe(true) }
  })
  // LANE-UIDESIGN 2026-12-03 (switcher hover handover, bifrost-ui 0.95.0): a mouse resting on a page in the
  // switcher goes there with the switcher still up; Escape goes back to where it was opened.
  it('goes to a page a mouse rests on and keeps the switcher up; Escape goes back', async () => {
    mount()
    fireEvent.click((await screen.findAllByRole('button', { name: /Now/ }))[0])
    const nav = await screen.findByRole('navigation', { name: 'Menus and pages' })
    const map = within(nav).getByRole('button', { name: 'Map' })
    expect(map.getAttribute('data-frame')).toBe('switch-page')
    fireEvent.pointerMove(map, { pointerType: 'mouse' })
    await waitFor(() => expect(window.location.hash).toBe(map.getAttribute('data-rest')))
    expect(screen.getByRole('navigation', { name: 'Menus and pages' })).toBeTruthy()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(window.location.hash).toBe('#command'))
  })
})

describe('LiveFrame on a phone', () => {
  const real = window.matchMedia
  beforeEach(() => {
    localStorage.clear(); window.history.replaceState(null, '', '/#command')
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  })
  afterEach(() => { window.matchMedia = real })
  it('opens a scope on its list; a row pushes its page and Back returns to the list', async () => {
    mount()
    expect(await screen.findByRole('heading', { level: 1, name: 'Now' })).toBeTruthy()
    expect(screen.queryByText('Page body')).toBeNull()
    fireEvent.click(await screen.findByText('Deploy platform to PROD'))
    expect(await screen.findByText('Page body')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back to Now' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Now' })).toBeTruthy()
  })
  it('treats only the home addresses as the list', () => {
    expect(isHomeAddress('#command')).toBe(true)
    expect(isHomeAddress('#crew?section=people')).toBe(false)
  })
})
