import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
const urls = () => fetcher.mock.calls.map(([u]) => String(u))
/** What moved a step away reads: goal cards, release runs and records, the coordinator's mailbox. */
const STEP_AWAY = /\/agentrt\/missions\/|\/agentrt\/tasks\?mission=|\/agentrt\/events\?stream=mission|\/landing\/missions\/|\/delivery\/pipelines|\/releases\?limit=|\/messages\/thread/

function page(hash: string) {
  window.history.replaceState(null, '', hash)
  return render(<QueryClientProvider client={client}><PlatformAuthContext.Provider value={auth}><OwnerConsolePage entry="work" /></PlatformAuthContext.Provider></QueryClientProvider>)
}
async function go(hash: string) {
  await act(async () => { window.history.replaceState(null, '', hash); window.dispatchEvent(new Event('hashchange')) })
}
const summary = () => screen.findByRole('region', { name: 'Where the round stands' })
const tab = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Work views' })).getByRole('link', { name })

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

describe('Work opens on the round', () => {
  it('draws one summary computed from the reads, the tab row and the round tab, and reads nothing moved a step away', async () => {
    page('#work')
    const card = await summary()
    await waitFor(() => expect(card.querySelector('[data-summary-sentence]')).toHaveTextContent(
      'The mainline stands at 5.1 · runtime steps 2 of 6 done, 1 idle. By runtime step state, of the 9 other items, 1 has an active step with nothing running now and 8 have no step started.'))
    expect(card).toHaveTextContent('Round 5 · 10 items · plan v1')
    expect(card).toHaveTextContent('Mainline 5.1 → 5.2 → 5.4 → 5.10')
    // 2026-12-02: plan steps no longer wait on the Owner's sign-off; the summary counts none and the lamp waits on none.
    expect(within(card).queryByRole('link', { name: /^Sign-offs:/ })).toBeNull()
    expect(card).toHaveTextContent('13 dependency waits')
    expect(card).toHaveTextContent('ETA Unknown')
    expect(card.querySelector('[data-summary-tone]')).toHaveAttribute('data-summary-tone', 'ok')
    expect(card.querySelector('[data-summary-tone]')).toHaveAccessibleName('Nothing for you, as far as read: in Round 5, no step stopped')
    expect(card).toHaveTextContent('“no step started”: every step is planned in the runtime')
    expect(tab(/^Round 5/)).toHaveAttribute('aria-current', 'page')
    expect(within(screen.getByRole('navigation', { name: 'Work views' })).queryByRole('link', { name: /^Sign-offs/ })).toBeNull()
    expect(tab(/^Live · 0 registered/)).toHaveAttribute('href', '#work?tab=live')
    expect(tab(/^Changes/)).toHaveAttribute('href', '#work?tab=changes')
    expect(screen.getByRole('region', { name: 'Modules' })).toHaveTextContent('Modules · R5')
    for (const name of ['Sign-offs', 'Live work', 'Recent changes', 'Whole plan', 'Waiting on', 'Now', 'Open goals', 'Crew', 'Quota', 'Release lane', 'Goals', 'Activity', 'History', 'Commit lineage']) {
      expect(screen.queryByRole('region', { name })).toBeNull()
    }
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    expect(urls().filter(u => STEP_AWAY.test(u))).toEqual([])
    expect(urls().filter(u => u.includes('plan-view'))).toEqual(['/api/v1/agentrt/plan-view?root=R5'])
    // No round's tree is read: nothing on Work counts sign-offs.
    expect(urls().filter(u => u.includes('/agentrt/plan?'))).toEqual([])
  })
})

describe('the tabs', () => {
  it('draw one at a time, keep the tab in the address, and keep a round the address names', async () => {
    page('#work?root=R4')
    await summary()
    await waitFor(() => expect(screen.getByRole('region', { name: 'Modules' })).toHaveTextContent('Modules · R4'))
    expect(tab(/^Live/)).toHaveAttribute('href', '#work?tab=live&root=R4')
    await go(tab(/^Live/).getAttribute('href')!)
    expect(await screen.findByRole('region', { name: 'Live work' })).toHaveTextContent('Recently submitted · 4 of 4')
    expect(screen.queryByRole('region', { name: 'Modules' })).toBeNull()
    expect(tab(/^Live/)).toHaveAttribute('aria-current', 'page')
    expect(tab(/^Round 4/)).toHaveAttribute('href', '#work?root=R4')
    await go('#work?tab=changes&root=R4')
    const changes = await screen.findByRole('region', { name: 'Recent changes' })
    expect(changes).toHaveTextContent('Recent changes · 8 of 20 read')
    expect(changes).toHaveTextContent('The plan view returns 20 changes a page; older ones load on request.')
    expect(screen.queryByRole('region', { name: 'Live work' })).toBeNull()
    // A module opens on a page of its own (R5:5.5-3, Design v3.6 ItemDetail): no summary or tabs there; its ‹ Work goes
    // back to the round, whose tabs do not carry the module.
    await go('#work?section=plan&root=R4&node=R4%3A4.1')
    expect(await screen.findByRole('region', { name: 'Module 4.1' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Where the round stands' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Work views' })).toBeNull()
    await go(within(screen.getByRole('navigation', { name: 'Module path' })).getByRole('link', { name: 'Back to Work' }).getAttribute('href')!)
    expect(tab(/^Changes/)).toHaveAttribute('href', '#work?tab=changes&root=R4')
  })
})

describe('every address Work took still lands where it did', () => {
  // 2026-12-02: the Sign-offs tab went; its old address opens the round.
  it('section=signoff, plan, root and round open the round, node a module\'s page or the round', async () => {
    page('#work?section=signoff')
    await waitFor(() => expect(screen.getByRole('region', { name: 'Modules' })).toHaveTextContent('Modules · R5'))
    expect(screen.queryByRole('region', { name: 'Sign-offs' })).toBeNull()
    await go('#work?section=plan&round=R4')
    await waitFor(() => expect(screen.getByRole('region', { name: 'Modules' })).toHaveTextContent('Modules · R4'))
    // section=plan still brings the plan into view (Work's DomainNav "Plan").
    await waitFor(() => expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(document.getElementById('plan')))
    // node= naming a module or a step of one opens that module's own page, the step open on its timeline (R5:5.5-3,
    // Design v3.6 ItemDetail: the round's summary, tabs and rows are a ‹ Work away)…
    await go('#work?section=plan&root=R5&node=R5%3A5.1-3')
    expect(await screen.findByRole('region', { name: 'Module 5.1' })).toBeInTheDocument()
    expect(document.getElementById('module-detail-step-R5:5.1-3')).toHaveAttribute('aria-current', 'step')
    for (const name of ['Where the round stands', 'Modules']) expect(screen.queryByRole('region', { name })).toBeNull()
    // …and naming a node of no module (the round itself) still opens the round, its whole plan unfolded.
    await go('#work?section=plan&root=R5&node=R5')
    expect(await screen.findByRole('region', { name: 'Whole plan' })).toBeInTheDocument()
    for (const name of ['Where the round stands', 'Modules']) expect(screen.getByRole('region', { name })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Module 5.1' })).toBeNull()
  })

})

describe('every block that was on Work is still reachable', () => {
  // Each address draws its own part, and only it: the others are a tab or a page away.
  it.each([
    ['#work', ['Where the round stands', 'Modules'], ['Live work', 'Now', 'Goals']],
    ['#work?tab=signoffs', ['Where the round stands', 'Modules'], ['Sign-offs', 'Live work']],
    ['#work?tab=live', ['Where the round stands', 'Live work'], ['Modules', 'Recent changes']],
    ['#work?tab=changes', ['Where the round stands', 'Recent changes'], ['Modules', 'Live work']],
    ['#work?section=activity', ['Coordinator', 'Release lane', 'Activity', 'History'], ['Where the round stands', 'Goals', 'Now', 'Open goals', 'Crew', 'Quota']],
    ['#work?section=commit-lineage', ['Commit lineage'], ['Where the round stands', 'CI']],
    // 2026-11-13/14 (ISSUE-29): CI's configuration and runs are accepted only when the Ops page shows them.
    ['#work?section=ci', ['CI'], ['Where the round stands', 'Commit lineage']],
  ])('%s', async (hash, regions, elsewhere) => {
    page(hash)
    for (const name of regions) expect(await screen.findByRole('region', { name })).toBeInTheDocument()
    for (const name of elsewhere) expect(screen.queryByRole('region', { name })).toBeNull()
  })

  it('keeps the whole plan and the dependency waits one fold away, and the old Main line facts in the summary', async () => {
    page('#work')
    const card = await summary()
    await waitFor(() => expect(card).toHaveTextContent('Next · Inspect remaining steps and waiting dependencies'))
    expect(card).toHaveTextContent('Mainline basis · Existing controller step states')
    expect(card).toHaveTextContent('Plan version 1 · sha256:')
    for (const [fold, region] of [[/^Whole plan/, 'Whole plan'], [/^Dependency waits · 13/, 'Waiting on']] as const) {
      fireEvent.click(screen.getByText(fold, { selector: 'summary' }))
      expect(await screen.findByRole('region', { name: region })).toBeInTheDocument()
    }
    expect(screen.queryByRole('link', { name: 'Governance references · Blueprint, Standards, MCP and protocols' })).toBeNull()
  })

  it('reads what a page a step away needs only once it is open', async () => {
    page('#work')
    await summary()
    expect(urls().filter(u => STEP_AWAY.test(u))).toEqual([])
    await go('#work?section=activity')
    await screen.findByRole('region', { name: 'Release lane' })
    await waitFor(() => expect(urls().some(u => u.endsWith('/delivery/pipelines'))).toBe(true))
    expect(urls().some(u => u.includes('/releases?limit='))).toBe(true)
    expect(urls().some(u => u.includes('/messages/thread'))).toBe(true)
  })
})

describe('what cannot be read says Unknown', () => {
  it('a plan view that cannot be read is Unknown with why, and nothing of the round is drawn from nothing', async () => {
    failing = /plan-view/
    page('#work')
    const card = await summary()
    await waitFor(() => expect(within(card).getByRole('alert')).toHaveTextContent('Unknown · plan-view (engine): unavailable'))
    expect(card).toHaveTextContent('No successful snapshot yet.')
    expect(within(card).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Modules' })).toBeNull()
    expect(card.querySelector('[data-summary-tone]')).toHaveAttribute('data-summary-tone', 'unknown')
  })
})

describe('a cold load while the rounds are read (R5:5.5-2 review)', () => {
  it('says it is reading, not that the runtime holds no round, and raises no alert', async () => {
    holdProgress = () => {}
    page('#work?section=signoff')
    const card = await summary()
    expect(card).toHaveTextContent('Reading which round is newest…')
    expect(within(card).queryByRole('alert')).toBeNull()
    expect(document.body).not.toHaveTextContent('holds no round')
    await act(async () => { holdProgress?.() })
    await waitFor(() => expect(screen.getByRole('region', { name: 'Modules' })).toHaveTextContent('Modules · R5'))
  })
})

describe('Work verdict', () => {
  it.each([
    // 2026-11-23 (箭10): the tag is the engine's seven words; what exactly stays in the sentence.
    // 2026-11-23 (箭10): "possibly stuck" is an unconfirmed heartbeat, a guess: warn, not fail.
    ['stuck', 'warn', '1 possibly stuck', 'degraded'],
    // 2026-12-02: an acceptance sign-off the plan view lists no longer waits on the Owner.
    ['owner', 'ok', '0 waiting', 'ok'],
    [null, 'ok', '0 waiting', 'ok'],
  ] as const)('shows the %s verdict from the body reads', async (scenario, label, words, lamp) => {
    verdictCase = scenario
    client.setQueryData(['questions', 'all'], [])
    client.setQueryData(['approvals', 'open'], [])
    page('#work?root=R5')
    const strip = await screen.findByRole('region', { name: 'Work verdict' })
    await waitFor(() => expect(strip).toHaveTextContent(words))
    expect(strip).toHaveTextContent(label)
    expect(strip.querySelector(`.lamp-${lamp}`)).toBeInTheDocument()
    expect(within(strip).getByRole('link', { name: /Possibly stuck ·/ })).toHaveAttribute('href', '#work?tab=live&root=R5')
    expect(within(strip).getByRole('link', { name: /Waiting on you ·/ })).toHaveAttribute('href', '#work?tab=live&root=R5')
    expect(strip).toHaveTextContent(/plan \d+%/)
  })

  it.each([/plan-view/, /\/questions/])('shows Unknown when %s cannot be read', async failure => {
    failing = failure
    page('#work')
    const strip = await screen.findByRole('region', { name: 'Work verdict' })
    await waitFor(() => expect(client.getQueryCache().getAll().some(q => q.state.status === 'error' && q.queryKey[0] === (failure.source === 'plan-view' ? 'agent-runtime-plan-view' : 'questions'))).toBe(true))
    await waitFor(() => expect(strip).toHaveTextContent('unknown'))
    expect(strip.querySelector('.lamp-unknown')).toBeInTheDocument()
    expect(strip).not.toHaveTextContent('0 running')
  })
})
