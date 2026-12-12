import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import prod from '@/api/__fixtures__/plan-view-pv2-prod-r4.json'
import progressFixture from '@/api/__fixtures__/agentrt-progress.stg.json'
import missionFixture from '@/api/__fixtures__/agentrt-mission-M-2.prod.json'
import tasksFixture from '@/api/__fixtures__/agentrt-tasks-M-2.prod.json'
import eventsFixture from '@/api/__fixtures__/agentrt-events-mission-M-2.prod.json'
import { PlatformAuthContext } from '@/hooks/platformAuthContext'
import { OwnerConsolePage } from '@/pages/shell/owner/OwnerConsolePage'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS, engineFromPlatform } from '@/test/engineAnswers'

vi.mock('@/api/client', async original => ({ ...await original<object>(), operatorToken: () => 'owner-token' }))

/*
 * R5:5.5-2 (ISSUE-53: Work was 17.7 screens, 28 blocks, too long): Work opens on one summary card and
 * four tabs (Design v3.6 WorkPage); everything else that was on the page is a step away and is neither drawn nor read
 * until the address names it. Every block that was there is still reachable, and every address Work took still works.
 */

/** The PROD R4 answer renumbered to round 5, with 5.1 two steps done and one active, and 5.5 one active (no task on either). */
function planView(round: number) {
  const v = JSON.parse(JSON.stringify(prod).replace(/"R4"/g, `"R${round}"`).replace(/R4:4\./g, `R${round}:${round}.`)
    .replace(/"4\.(\d+(?:-\d+)?)"/g, `"${round}.$1"`).replace(/plan:R4/g, `plan:R${round}`))
  for (const [id, state] of [['1-1', 'done'], ['1-2', 'done'], ['1-3', 'active'], ['5-1', 'active']]) {
    const node = v.nodes.find((n: { plan_node_id: string }) => n.plan_node_id === `R${round}:${round}.${id}`)
    if (node) node.state = state
  }
  return v
}
const progressBody = { ...progressFixture, plan: [{ plan_node_id: 'R4', kind: 'round', title: '第 4 轮', items: [] }, { plan_node_id: 'R5', kind: 'round', title: '第 5 轮', items: [] }] }
const auth = { token: 'owner-token', caps: undefined, capsLoading: false, capsError: false, canAdmin: false, canOperate: false, setToken: () => {}, signOut: () => {}, refreshCapabilities: () => {} }

let client: QueryClient
let fetcher: ReturnType<typeof vi.fn>
let failing: RegExp | null
/** R4 as PROD answered on 2026-11-01: fifteen steps with an external_verified done rule, so R4 is an acceptance root. */
let verdictCase: 'stuck' | 'owner' | null
/** While set, GET /progress does not answer (a cold load: the rounds are being read); its call releases them. */
let holdProgress: (() => void) | null
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
/** What moved a step away reads: goal cards, release runs and records, the coordinator's mailbox. */

function page(hash: string) {
  window.history.replaceState(null, '', hash)
  return render(<QueryClientProvider client={client}><PlatformAuthContext.Provider value={auth}><OwnerConsolePage entry="work" /></PlatformAuthContext.Provider></QueryClientProvider>)
}

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined } })
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(prod.as_of))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  verdictCase = null
  failing = null
  holdProgress = null
  let held: Promise<void> | null = null
  fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (failing?.test(url)) return json({ error: 'unavailable', message: 'unavailable' }, 503)
    if (url.includes('/questions?')) return json({ questions: [] })
    if (url.includes('/approvals?')) return json({ approvals: [] })
    // The coordinator is found through the seat roster (2026-12-01: no session id written into the console), as its top:
    // the seat the others report to (2026-12-06, S16: no seat id written either).
    if (url.endsWith('/catalog/seats')) return json({ seats: [{ seat: 'company-coordinator', thread: 'thread:local_coordinator', kind: 'owner' }, { seat: '1-plan', thread: 'thread:local_plan', kind: 'owner' }], roster: { seats: [{ id: 'company-coordinator' }, { id: '1-plan', reports_to: 'company-coordinator' }] } })
    if (url.endsWith('/agentrt/progress') && holdProgress) {
      held ??= new Promise<void>(release => { holdProgress = release })
      await held
    }
    const view = /plan-view\?root=R(\d+)$/.exec(url)
    if (view) {
      const snapshot = { ...planView(Number(view[1])), as_of: prod.as_of }
      if (verdictCase === 'stuck') snapshot.working = [{ ...snapshot.external_work[0], state: 'Running', status: 'Unconfirmed', heartbeat_age_s: 61 }]
      if (verdictCase === 'owner') snapshot.owner_waiting = [{ plan_node_id: 'R5:5.1-3', ref: 'acc-1', acceptance: 'Owner accepts 5.1', plan_version: 1, evidence: null, candidate_evidence: [],
        reason: 'every binding true', source: 'plan view', readiness: 'Ready' }]
      return json(snapshot)
    }
    if (url.endsWith('/agentrt/progress')) return json({ ...progressBody, generated_at: prod.as_of })
    const mission = /\/agentrt\/missions\/(M-\d+)$/.exec(url)
    if (mission) return json({ ...missionFixture, mission_id: mission[1] })
    if (url.includes('/agentrt/tasks?mission=')) return json(tasksFixture)
    if (url.includes('/agentrt/events?stream=mission')) return json(eventsFixture)
    return json({ error: 'not_found', message: 'not in this test' }, 404)
  })
  setEngineLiveSnapshot(ENGINE_FOR_TESTS)
  vi.stubGlobal('fetch', engineFromPlatform(fetcher))
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('every page a step away from Work is still reachable', () => {
  // Each address draws its own part, and only it: the others are a tab or a page away.
  it.each([
    ['#work?section=activity', ['Coordinator', 'Release lane', 'Activity', 'History'], ['Goals', 'Now', 'Open goals', 'Crew', 'Quota']],
    ['#work?section=commit-lineage', ['Commit lineage'], ['CI']],
    // 2026-11-13/14 (ISSUE-29): CI's configuration and runs are accepted only when the Ops page shows them.
    ['#work?section=ci', ['CI'], ['Commit lineage']],
  ])('%s', async (hash, regions, elsewhere) => {
    page(hash)
    for (const name of regions) expect(await screen.findByRole('region', { name })).toBeInTheDocument()
    for (const name of elsewhere) expect(screen.queryByRole('region', { name })).toBeNull()
  })

})

