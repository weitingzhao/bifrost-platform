// 2026-12-02, Ledger line (lines' ledgers into the system, step 4): Plan → Ledgers lists every line with its items
// counted by the state the platform computed, and opens one line from the address (line=); it reads the platform
// directly until the engine says it serves both reads, and a failed read says why instead of an empty ledger.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ viewer_env: 'prod', fail: false }))
const direct = vi.hoisted(() => [] as string[])
const LINES = vi.hoisted(() => ({ computed_at: '2026-12-02T19:00:00Z', window: '14 days', lines: [
  { id: '5-approvals', goal: 'Daily cards to the Owner: 0', counts: { ok: 4, fail: 1, unknown: 2 }, unmeasured: 2, items: 7, last_evidence_at: '2026-12-02T17:40:00Z', last_write_at: '2026-12-02T18:45:00Z' },
] }))
const LINE = vi.hoisted(() => ({ id: '5-approvals', goal: 'Daily cards to the Owner: 0', computed_at: '2026-12-02T19:00:00Z', goals: [], refs: [],
  standards: [{ id: '5-approvals/S1', version: 2, title: 'Daily cards a day', measure: 'to_owner.daily = 0', changed_at: '2026-12-02T15:00:00Z' }],
  items: [{ id: '5-approvals/I6', kind: 'item', title: 'Done-for-you readout', standards: [], work: [], version: 1, since: '2026-12-02T12:30:00Z', status: 'unknown', status_reason: 'unmeasured: the item names no Work id', evidence: [] }],
}))
vi.mock('@/api/engineLive', async importOriginal => ({ ...(await importOriginal<typeof import('@/api/engineLive')>()), useEngineLive: () => engineLiveFor(env.viewer_env) }))
vi.mock('@/api/approvals', () => ({
  viewerRead: async (_label: string, path: string) => {
    direct.push(path)
    if (env.fail) throw new Error('Ledgers: HTTP 403 viewer token required')
    return new Response(JSON.stringify(path.endsWith('/lines') ? LINES : LINE))
  },
}))
// The north star (ISSUE-126) is read with authedFetch; a platform without the read answers 404.
const star = vi.hoisted(() => ({ status: 404 }))
const STAR = vi.hoisted(() => ({ statement: 'You set the goals', ideal: 'i', next: 'R1', computed_at: '2026-12-04T06:40:00Z', rungs: [
  { id: 'R1', title: 'See clearly', accumulates: 'a', breakthrough: 'b', items: [], state: { status: 'unknown', status_reason: 'unmeasured: no audit conclusion and no ledger item linked', evidence: [] }, rollup: { items_done: 0, items_open: 0 }, linked: [] },
] }))
vi.mock('@/api/client', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  authedFetch: async (prefix: string, _path: string, _init: RequestInit, parse: (p: string, r: Response, t: string) => Promise<Error>) => {
    if (star.status !== 200) throw await parse(prefix, new Response('{}', { status: star.status }), '')
    return new Response(JSON.stringify(STAR))
  },
}))
import { OwnerLedgers } from '../OwnerLedgers'
import { engineLiveFor } from '@/test/engineLive'

afterEach(() => { cleanup(); direct.length = 0; env.fail = false; star.status = 404; window.location.hash = '' })
const show = () => render(<QueryClientProvider client={new QueryClient()}><OwnerLedgers /></QueryClientProvider>)

it('lists each line with its computed counts, read from the platform', async () => {
  show()
  expect(await screen.findByText('Daily cards to the Owner: 0')).toBeTruthy()
  expect(screen.getByText('fail 1')).toBeTruthy()
  expect(screen.getByText('unmeasured 2')).toBeTruthy()
  expect(direct).toEqual(['/api/v1/agentrt/ledger/lines'])
})

it('opens the line the address names, with the reason an item is unmeasured', async () => {
  window.location.hash = '#command?section=ledgers&line=5-approvals'
  show()
  expect(await screen.findByText('unmeasured: the item names no Work id')).toBeTruthy()
  await waitFor(() => expect(direct).toContain('/api/v1/agentrt/ledger/lines/5-approvals'))
})

// 10-cockpit/I38 (task m_01M973K3KZB1C4SJ9X08VK8YW8): Ledgers is the plan's landing page. A line's name leads to its
// delivery page; its ledger still opens on this page from "Items here" (what the page showed before stays).
it('leads a line\'s name to its delivery page and still opens its ledger here', async () => {
  show()
  const link = await screen.findByRole('link', { name: /5-approvals/ })
  expect(link.getAttribute('href')).toBe('#brief?preset=plan&line=5-approvals')
  screen.getByRole('button', { name: 'Items here: 5-approvals' }).click()
  await waitFor(() => expect(window.location.hash).toBe('#command?section=ledgers&line=5-approvals'))
})

it('says why the read failed instead of an empty ledger', async () => {
  env.fail = true
  show()
  expect(await screen.findByText(/The ledgers could not be read: Ledgers: HTTP 403/)).toBeTruthy()
  expect(screen.queryByText('No line has written its ledger yet')).toBeNull()
})

// ISSUE-126 (2026-12-04): the north star above the lines, from GET /agentrt/ledger/north-star.
it('draws the north star above the lines, the next rung marked', async () => {
  star.status = 200
  show()
  expect(await screen.findByText('Next · R1 See clearly')).toBeTruthy()
  expect(screen.getByText('North star')).toBeTruthy()
})

// Control for the case above: a platform without the read (404) draws no north star and no error.
it('control: a 404 from an older platform draws no north star and says no error', async () => {
  show()
  expect(await screen.findByText('Daily cards to the Owner: 0')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText('North star')).toBeNull())
  expect(screen.queryByText(/north star could not be read/)).toBeNull()
})

// And a real failure (500) is said in its place.
it('a failed north-star read says why', async () => {
  star.status = 500
  show()
  expect(await screen.findByText(/The north star could not be read: .*HTTP 500/)).toBeTruthy()
})
