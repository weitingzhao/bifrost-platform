import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import prod from '@/api/__fixtures__/plan-view-pv2-prod-r4.json'
import presenceFixture from '@/api/__fixtures__/agentrt-progress-presence.testdb.json'
import { PlatformAuthContext } from '@/hooks/platformAuthContext'
import { OwnerConsolePage } from '@/pages/shell/owner/OwnerConsolePage'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS, engineFromPlatform } from '@/test/engineAnswers'

vi.mock('@/api/client', async original => ({ ...await original<object>(), operatorToken: () => '' }))

/*
 * R5:5.5-4 (PROD 2026-11-01): Work's first screen carried "Host mbp-dev is offline: its last poll was 14 days ago." for
 * two weeks, and two registered external works (TD-457, TD-459) had sent no heartbeat for 50 hours. They are true, and
 * no news to the round: they are one list, Needs cleanup, on Work → Activity, and the summary keeps one entry whose count
 * is that list's. Claims and sources: the R5:5.5-4 hand-in report.
 */

const NOW = Date.parse(prod.as_of)
/**
 * The PROD R4 answer renumbered to round n, with TD-457 registered on n.2-1 and Running, silent for 50 hours: in working,
 * or (onlyRecorded) only in external_work, linked to a task, and not in working.
 */
function planView(round: number, o: { asOf?: string; working?: boolean; clean?: boolean; onlyRecorded?: boolean } = {}) {
  const v = JSON.parse(JSON.stringify(prod).replace(/"R4"/g, `"R${round}"`).replace(/R4:4\./g, `R${round}:${round}.`)
    .replace(/"4\.(\d+(?:-\d+)?)"/g, `"${round}.$1"`).replace(/plan:R4/g, `plan:R${round}`))
  const asOf = o.asOf ?? prod.as_of
  const silent = { ...v.external_work[0], external_work_id: 'ew_td457', source_run_key: 'codex-td-457', plan_node_id: `R${round}:${round}.2-1`, state: 'Running',
    type: 'heartbeat', status: 'Unconfirmed', heartbeat_age_s: 50 * 3600, heartbeat_at: new Date(Date.parse(asOf) - 50 * 3600_000).toISOString(),
    ended_at: undefined, exit_code: undefined, report_digest: undefined, report_path_digest: undefined,
    description: { ...v.external_work[0].description, task: 'TD-457: fix the landing gate', branch: 'td/td-457' } }
  if (o.working !== false) Object.assign(v, { working: [silent], external_work: [...v.external_work, silent] })
  if (o.onlyRecorded) {
    Object.assign(v, { working: [],
      external_work: [...v.external_work.filter((w: { external_work_id: string }) => w.external_work_id !== 'ew_td457'), { ...silent, task_id: 't_01M69PWCTHGN75N160E9F0WBP3' }] })
  }
  // Nothing listed for the Owner in this round.
  if (o.clean) Object.assign(v, { owner_later: [], owner_waiting: [] })
  return { ...v, as_of: asOf }
}
/** GET /progress from real rows (W-31 3.5): h1 online, h2 reported offline; two rounds. */
const progressBody = { ...presenceFixture, plan: [{ plan_node_id: 'R4', kind: 'round', title: '第 4 轮', items: [] }, { plan_node_id: 'R5', kind: 'round', title: '第 5 轮', items: [] }] }
const auth = { token: '', caps: undefined, capsLoading: false, capsError: false, canAdmin: false, canOperate: false, setToken: () => {}, signOut: () => {}, refreshCapabilities: () => {} }

let client: QueryClient
let fetcher: ReturnType<typeof vi.fn>
let failing: RegExp | null
let view: (round: number) => unknown
let progress: typeof progressBody
/** While set, GET /progress never answers: a refresh that hangs, neither failing nor answering. */
let hang: boolean
/** While set, GET /plan?root= never answers. */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function page(hash: string) {
  window.history.replaceState(null, '', hash)
  return render(<QueryClientProvider client={client}><PlatformAuthContext.Provider value={auth}><OwnerConsolePage entry="work" /></PlatformAuthContext.Provider></QueryClientProvider>)
}

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined } })
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  failing = null
  view = round => planView(round)
  progress = progressBody
  hang = false
  fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (failing?.test(url)) return json({ error: 'unavailable', message: 'unavailable' }, 503)
    const pv = /plan-view\?root=R(\d+)$/.exec(url)
    if (pv) return json(view(Number(pv[1])))
    if (url.endsWith('/agentrt/progress')) return hang ? new Promise<Response>(() => {}) : json({ ...progress, generated_at: prod.as_of })
    return json({ error: 'not_found', message: 'not in this test' }, 404)
  })
  setEngineLiveSnapshot(ENGINE_FOR_TESTS)
  vi.stubGlobal('fetch', engineFromPlatform(fetcher))
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Needs cleanup on Work → Activity', () => {
  it('lists every item the entry counts: the registered work with no heartbeat', async () => {
    page('#work?section=activity')
    const list = await screen.findByRole('region', { name: 'Needs cleanup' })
    await waitFor(() => expect(list).toHaveTextContent('Needs cleanup · 1 external work without heartbeat in Round 5'))
    const silent = within(list).getByRole('list', { name: 'Registered external work with no heartbeat' })
    expect(within(silent).getAllByRole('listitem')).toHaveLength(1)
    expect(silent).toHaveTextContent('TD-457: fix the landing gate')
    expect(silent).toHaveTextContent('Unconfirmed')
    expect(silent).toHaveTextContent('Last heartbeat · 50h 0m ago')
    expect(list).toHaveTextContent('Registered external work with no heartbeat for over 60 seconds · 1 · Round 5 only')
    // The list comes first on Activity, before the coordinator's note.
    const regions = screen.getAllByRole('region').map(r => r.getAttribute('aria-label'))
    expect(regions.indexOf('Needs cleanup')).toBeLessThan(regions.indexOf('Coordinator'))
  })

  // Review of 16435ae7: a record may be only in external_work and not in working; the list read working alone, missed
  // it and said "None".
  it('lists registered work silent that only external_work holds, not working', async () => {
    view = round => planView(round, { working: false, onlyRecorded: true })
    page('#work?section=activity')
    const list = await screen.findByRole('region', { name: 'Needs cleanup' })
    await waitFor(() => expect(within(list).getByRole('list', { name: 'Registered external work with no heartbeat' })).toHaveTextContent('TD-457: fix the landing gate'))
    expect(list).not.toHaveTextContent("None in Round 5's plan view.")
  })

  it('says 0, not "all clean", when neither group holds any', async () => {
    view = round => planView(round, { working: false })
    progress = { ...progressBody, hosts: progressBody.hosts.map(h => ({ ...h, reported_offline: false })) }
    page('#work?section=activity')
    const list = await screen.findByRole('region', { name: 'Needs cleanup' })
    await waitFor(() => expect(list).toHaveTextContent('Needs cleanup · 0 external works without heartbeat in Round 5'))
    expect(list).toHaveTextContent("None in Round 5's plan view.")
  })
})

describe('what cannot be read says Unknown', () => {
  it('a plan view older than 60 s leaves the registered work Unknown, listed as last read', async () => {
    view = round => planView(round, { asOf: new Date(NOW - 120_000).toISOString() })
    page('#work?section=activity')
    const list = await screen.findByRole('region', { name: 'Needs cleanup' })
    await waitFor(() => expect(list).toHaveTextContent('Registered external work with no heartbeat for over 60 seconds · Unknown · Round 5 only'))
    expect(list).toHaveTextContent('As last read:')
    expect(within(list).getByRole('list', { name: 'Registered external work with no heartbeat' })).toHaveTextContent('TD-457')
  })
})

