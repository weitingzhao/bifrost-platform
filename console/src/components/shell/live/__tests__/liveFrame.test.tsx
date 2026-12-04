// LANE-UIDESIGN shell v5 (2026-12-03): ?frame=live draws the same pages in the live frame; its sidebar lists what
// waits on the viewer from the reads the Console already makes, and its scope button opens every menu's pages.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
import { LiveFrame, findPages, isHomeAddress, paneTitle, tabTitle } from '../LiveFrame'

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
    expect(screen.getByRole('heading', { level: 2, name: /^Now/ })).toBeTruthy()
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
    const row = document.querySelector<HTMLElement>('.live-chrome')!
    expect(within(row).getByRole('button', { name: /Show sidebar/ })).toBeTruthy()
  })
  // LANE-UIDESIGN 2026-12-03: with the sidebar folded the pane kept only Show sidebar, so the other menus were out of
  // reach. Since the tabs review (2026-12-03) the tabs and their + sit in the row above the page area (outside every
  // part's frame since the frame review, 2026-12-03), so they stay.
  // LANE-UIDESIGN frame review 2026-12-03: the tabs and the page-wide buttons sat inside the main part's frame, next to
  // its scrollbar, and read as part of the page; they now sit in the row above every frame.
  it('keeps the tabs and the page-wide buttons out of every part\'s frame', async () => {
    mount()
    const tabs = await screen.findByRole('tablist', { name: 'Open pages' })
    const views = screen.getByRole('button', { name: 'View: Console' })
    expect(tabs.closest('[data-frame="pane"]')).toBeNull()
    expect(views.closest('[data-frame="pane"]')).toBeNull()
    expect(tabs.closest('.live-chrome')).toBe(views.closest('.live-chrome'))
    // LANE-UIDESIGN frame review 2026-12-03: the Layout menu (sidebar side, reset) went; the row has no such button.
    expect(screen.queryByRole('button', { name: 'Layout' })).toBeNull()
  })
  // Design line's STG re-check of f615932d0 (2026-12-03): the shown tab did not scroll into the strip's view, and
  // Reset layout went with the Layout menu; the strip scrolls to it, and the views menu keeps Reset layout.
  it('scrolls the shown tab into view and keeps Reset layout in the views menu', async () => {
    const seen: Element[] = []
    const real = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this) }
    try {
      mount()
      const tabs = await screen.findByRole('tablist', { name: 'Open pages' })
      expect(seen.some(e => tabs.contains(e) && e.getAttribute('aria-selected') === 'true')).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'View: Console' }))
      expect(await screen.findByRole('button', { name: 'Reset layout' })).toBeTruthy()
    } finally { Element.prototype.scrollIntoView = real }
  })
  // Design line's STG review of 9e208926c (2026-12-03): Reset layout cleared tabs, splits and the sidebar with no way
  // back; it now offers Undo, which brings the layout back as it was.
  it('offers Undo after Reset layout and brings the tabs back', async () => {
    localStorage.setItem('bifrost.shell.layout.v1:viewer-a', JSON.stringify({ tabs: ['#command', '#work?section=ci'], tab: 0 }))
    mount()
    const strip = await screen.findByRole('tablist', { name: 'Open pages' })
    const before = within(strip).getAllByRole('tab').length
    expect(before).toBeGreaterThan(1)
    fireEvent.click(screen.getByRole('button', { name: 'View: Console' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reset layout' }))
    expect(within(screen.getByRole('tablist', { name: 'Open pages' })).getAllByRole('tab').length).toBeLessThan(before)
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: /Undo/ }))
    expect(within(screen.getByRole('tablist', { name: 'Open pages' })).getAllByRole('tab').length).toBe(before)
  })
  // Design review of STG 6f688a1ff (2026-12-03): a second Reset within the toast made Undo stop at the first reset.
  it('undoes two quick resets back to the layout before the first', async () => {
    localStorage.setItem('bifrost.shell.layout.v1:viewer-a', JSON.stringify({ tabs: ['#command', '#work?section=ci'], tab: 0 }))
    mount()
    const strip = await screen.findByRole('tablist', { name: 'Open pages' })
    const before = within(strip).getAllByRole('tab').length
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'View: Console' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Reset layout' }))
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Reset layout' })).toBeNull())
    }
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: /Undo/ }))
    expect(within(screen.getByRole('tablist', { name: 'Open pages' })).getAllByRole('tab').length).toBe(before)
  })
  // Design review of STG 92cf15c83 (2026-12-03): the toast still left five seconds after the first reset.
  it('gives a second reset its own five seconds of Undo', async () => {
    localStorage.setItem('bifrost.shell.layout.v1:viewer-a', JSON.stringify({ tabs: ['#command', '#work?section=ci'], tab: 0 }))
    mount()
    await screen.findByRole('tablist', { name: 'Open pages' })
    const reset = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'View: Console' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Reset layout' }))
    }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      await reset()
      await act(async () => { vi.advanceTimersByTime(4000) })
      await reset()
      await act(async () => { vi.advanceTimersByTime(4000) })
      expect(within(screen.getByRole('status')).getByRole('button', { name: /Undo/ })).toBeTruthy()
    } finally { vi.useRealTimers() }
  })
  it('keeps the tabs and their + above the page with the sidebar folded', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Hide sidebar/ }))
    const row = document.querySelector<HTMLElement>('.live-chrome')!
    expect(within(row).getByRole('tablist', { name: 'Open pages' })).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Open a page in a new tab' }))
    expect(await screen.findByText('Take part')).toBeTruthy()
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
    const frame = await waitFor(() => document.querySelector<HTMLIFrameElement>('iframe[title="Card"]')!)
    expect(frame.getAttribute('src')).toBe(`/?pane=1${CARD_HREF}`)
    expect(screen.getByRole('region', { name: 'Card' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Make this the main page' }))
    expect(window.location.hash).toBe(CARD_HREF)
    const kept = Object.keys(localStorage).find(k => k.endsWith(':viewer-a'))!
    // The card became the main page; the old main took its place (split review 2026-12-03: one tree per tab).
    const tree = JSON.parse(localStorage.getItem(kept)!).trees[0]
    expect([tree.a.href, tree.b.href]).toEqual(['#command', '@main'])
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(document.querySelector('iframe[title="Overview"]')).toBeNull()
  })
  // Split review 2026-12-03: a tab has one sidebar; it shows the menu of the part the viewer works in, and a row chosen
  // there opens in that part, not in the main page.
  it('points the sidebar at the focused part and opens its rows there', async () => {
    mount()
    fireEvent.contextMenu((await screen.findByText('Deploy platform to PROD')).closest('button')!)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open below' }))
    const card = await screen.findByRole('region', { name: 'Card' })
    const kept = () => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.endsWith(':viewer-a'))!)!).trees[0]
    expect(kept().dir).toBe('column')
    expect(document.querySelector('.live-current')?.textContent).toContain('Overview')
    fireEvent.pointerDown(card)
    await waitFor(() => expect(document.querySelector('.live-current')?.textContent).toContain('Card'))
    fireEvent.click(screen.getByText('Deploy platform to PROD'))
    // The row opened in the focused part; the main page stayed where it was.
    expect(window.location.hash).toBe('#command')
    expect(kept().b.href).toBe(CARD_HREF)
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
    expect(within(document.querySelector<HTMLElement>('.live-chrome')!).getByRole('button', { name: 'View: Console' })).toBeTruthy()
    expect(document.querySelector('.live-current')?.textContent).toContain('Overview')
    expect(screen.getByRole('button', { name: /^Status: STG · All up/ })).toBeTruthy()
    expect(await screen.findByRole('button', { name: /^Inbox, 1 waiting/ })).toBeTruthy()
    expect(screen.queryByText('Nothing here now')).toBeNull()
  })
  // Tabs review 2026-12-03: the + is a plain catalog: every menu, the current one too, and nothing marked current.
  it('opens the + as a catalog of every menu in its groups, Map under Now, nothing marked current', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Open a page in a new tab' }))
    const nav = await screen.findByRole('navigation', { name: 'Menus and pages' })
    // 2026-12-03 Crew review: the four views are a level above the menus; they sit at the pane's top right, not in the catalog.
    expect(within(nav).queryByRole('group', { name: 'Views' })).toBeNull()
    expect(nav.querySelector('[aria-current]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View: Console' }))
    const views = await screen.findByRole('group', { name: 'Views' })
    expect(within(views).getAllByRole('link').map(a => a.querySelector('b')?.textContent)).toEqual(['Console', 'City', 'Signals', 'Agents'])
    expect(within(nav).getByText('Take part')).toBeTruthy()
    expect(within(nav).getByText('Watch')).toBeTruthy()
    expect(within(nav).getByRole('button', { name: 'Map' })).toBeTruthy()
  })
  // LANE-UIDESIGN STG review 2026-12-03 (platform 47855aa45): resting on City went to City, a page without
  // this shell, so the switcher and its Escape-back were gone. The views go only on a click.
  it('does not go to a view a mouse rests on', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'View: Console' }))
    const views = await screen.findByRole('group', { name: 'Views' })
    // STG review 2026-12-03 of ea78228ca: with data-rest gone the views had no hover mark; they glide like the menus.
    expect(views.closest('[data-glide-box]')).toBeTruthy()
    for (const a of within(views).getAllByRole('link')) { expect(a.hasAttribute('data-rest')).toBe(false); expect(a.hasAttribute('data-glide')).toBe(true) }
  })
  // Tabs review 2026-12-03: choosing in the + moves nothing until a click; the click opens the page in a new tab, and
  // a page already open shows its tab instead of a second one.
  it('opens a page from the + in a new tab only on a click, and shows a tab already open', async () => {
    mount()
    const plus = await screen.findByRole('button', { name: 'Open a page in a new tab' })
    fireEvent.click(plus)
    const nav = await screen.findByRole('navigation', { name: 'Menus and pages' })
    const map = within(nav).getByRole('button', { name: 'Map' })
    fireEvent.pointerMove(map, { pointerType: 'mouse' })
    expect(window.location.hash).toBe('#command')
    fireEvent.click(map)
    await waitFor(() => expect(window.location.hash).toBe(map.getAttribute('data-rest')))
    const strip = screen.getByRole('tablist', { name: 'Open pages' })
    expect(within(strip).getAllByRole('tab')).toHaveLength(2)
    fireEvent.click(plus)
    fireEvent.click((await screen.findByRole('navigation', { name: 'Menus and pages' })).querySelector<HTMLElement>('[data-frame="switch-page"][data-rest="#command"]')!)
    await waitFor(() => expect(window.location.hash).toBe('#command'))
    expect(within(strip).getAllByRole('tab')).toHaveLength(2)
  })
  // Tabs review 2026-12-03: the + lists every menu's pages; typing narrows them to one list, Enter opens the first.
  it('finds pages by words in the + and opens the first on Enter', async () => {
    expect(findPages('')).toEqual([])
    expect(findPages('map').map(x => x.href)).toContain('#loop-map')
    expect(findPages('zzz')).toEqual([])
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Open a page in a new tab' }))
    const box = await screen.findByRole('searchbox', { name: 'Find a page' })
    fireEvent.change(box, { target: { value: 'map' } })
    expect(within(screen.getByRole('listbox', { name: 'Pages found' })).getAllByRole('option').length).toBeGreaterThan(0)
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(window.location.hash).toBe(findPages('map')[0].href))
    expect(within(screen.getByRole('tablist', { name: 'Open pages' })).getAllByRole('tab')).toHaveLength(2)
  })
  // Split review 2026-12-03: Crew and Activity cut into one tab still showed as two tabs, and choosing the other tab
  // made the cut page vanish. A tab dropped into a cut moves there; the tab shows each page it holds and focuses the one chosen.
  it('moves a tab dragged onto an edge of the page into a cut and closes that tab', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Open a page in a new tab' }))
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Menus and pages' })).getByRole('button', { name: 'Map' }))
    const strip = screen.getByRole('tablist', { name: 'Open pages' })
    await waitFor(() => expect(within(strip).getAllByRole('tab')).toHaveLength(2))
    const store: Record<string, string> = {}
    const dataTransfer = { setData: (k: string, v: string) => { store[k] = v }, getData: (k: string) => store[k] ?? '', get types() { return Object.keys(store) }, effectAllowed: '', dropEffect: '' }
    const overview = within(strip).getAllByRole('tab')[0]
    fireEvent.dragStart(overview, { dataTransfer })
    // The whole part takes the drop; the side nearest the pointer is cut (jsdom has no sizes: the left edge).
    const left = await waitFor(() => { const el = document.querySelector<HTMLElement>('.live-edges'); expect(el).toBeTruthy(); return el! })
    fireEvent.dragOver(left, { dataTransfer })
    fireEvent.drop(left, { dataTransfer })
    // The main pane is drawn again inside the cut: read the strip afresh.
    const after = () => screen.getByRole('tablist', { name: 'Open pages' })
    await waitFor(() => expect(within(after()).getAllByRole('tab')).toHaveLength(1))
    // The tab shows the moved page as a part of it (icon, name unfolding on hover); choosing it focuses that part.
    const part = within(after()).getByTitle('Overview')
    fireEvent.click(part)
    await waitFor(() => expect(document.querySelector('.live-current')?.textContent).toContain('Overview'))
    expect(screen.getByRole('region', { name: 'Overview' })).toBeTruthy()
  })
  it('names a menu landing tab by the menu and any other page by its own name, each with its menu (icon)', () => {
    expect(tabTitle('#command')).toEqual({ menu: 'loop', landing: true, page: 'Now' })
    expect(tabTitle('#work?section=ci')).toMatchObject({ landing: false, page: 'CI' })
    expect(tabTitle(CARD_HREF)).toEqual({ landing: false, page: 'Card' })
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
  // LANE-UIDESIGN phone review 2026-12-03: on a page the dock went away and another menu was only reachable by going
  // Back first; the dock now stays on a page, and its Go to finds any page and lists the tabs kept open.
  it('keeps the dock on a page, and its Go to finds pages and lists the open tabs', async () => {
    localStorage.setItem('bifrost.shell.layout.v1:viewer-a', JSON.stringify({ tabs: ['#command', '#work?section=ci'], tab: 0 }))
    mount()
    fireEvent.click(await screen.findByText('Deploy platform to PROD'))
    expect(await screen.findByText('Page body')).toBeTruthy()
    const dock = screen.getByRole('navigation', { name: 'Main' })
    fireEvent.click(within(dock).getAllByRole('button')[0])
    const sheet = await screen.findByRole('dialog')
    expect(within(within(sheet).getByRole('group', { name: 'Open tabs' })).getByRole('button', { name: /CI/ })).toBeTruthy()
    fireEvent.change(within(sheet).getByRole('searchbox', { name: 'Find a page' }), { target: { value: 'ledg' } })
    expect(within(within(sheet).getByRole('listbox', { name: 'Pages found' })).getByRole('option', { name: /Ledgers/ })).toBeTruthy()
  })
  it('treats only the home addresses as the list', () => {
    expect(isHomeAddress('#command')).toBe(true)
    expect(isHomeAddress('#crew?section=people')).toBe(false)
  })
})
