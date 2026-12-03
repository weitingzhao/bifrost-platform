// LANE-UIDESIGN shell v5 (2026-12-03): ?frame=live draws the same pages in the live frame; its sidebar lists what
// waits on the viewer from the reads the Console already makes, and its scope button opens every menu's pages.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const now = Date.now(), t = (m: number) => new Date(now - m * 60000).toISOString()
vi.mock('@/api/approvals', async orig => ({ ...(await orig<typeof import('@/api/approvals')>()), fetchApprovalList: vi.fn(async () => [
  { id: 'a1', action: 'start_pipeline_run', tier: 'C', params: {}, params_hash: '', status: 'pending', reason: '', requester: 'console', created_at: t(12), expires_at: '', summary: 'Deploy platform to PROD' },
]) }))
vi.mock('@/api/questions', async orig => ({ ...(await orig<typeof import('@/api/questions')>()), fetchQuestionList: vi.fn(async () => []) }))
vi.mock('@/api/telemetry', async orig => ({ ...(await orig<typeof import('@/api/telemetry')>()), fetchTelemetryAlerts: vi.fn(async () => ({ generated_at: t(0), alerts: [] })) }))
vi.mock('@/api/seatStatus', async orig => ({ ...(await orig<typeof import('@/api/seatStatus')>()), fetchSeatStatuses: vi.fn(async () => [{ seat: '8-ui', message_id: 'm', at: t(1), goal: 'g', doing: 'Drawing the frame', percent: 0, percent_basis: '', next: '', stale: false }]) }))
vi.mock('@/hooks/usePlatformAuth', () => ({ usePlatformAuth: () => ({ caps: { authenticated: true, principal: 'viewer-a', role: 'viewer', can_operate: false, can_admin: false } }) }))
vi.mock('@/domains/foundation/bus/liveRefresh', () => ({ useLiveInterval: (ms: number) => ms }))

import { approvalHref, questionHref } from '@/lib/shell/consoleRoutes'
import { LiveFrame, paneTitle } from '../LiveFrame'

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
