import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalItem } from '@/api/approvals'
import { PLATFORM_TOKEN_KEY } from '@/lib/platformAuth'
import { ReleaseLanesSection, type ReleaseLanesProps } from '@/pages/shell/releases/ReleaseLanesSection'
import { ReleasesPage } from '@/pages/shell/releases/ReleasesPage'
import { approvalHref, releaseWindowView } from '@/pages/shell/releases/releaseView'
// 2026-12-02: absolute times read on the operator's clock ("Dec 2, 13:12 CST"), not UTC; the expected text uses the same formatter.
import { operatorInstant } from '@/lib/shell/operatorClock'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS } from '@/test/engineAnswers'
// 2026-12-05, 10-cockpit/I92 (ZONE-2): the reads go through the engine, which passes the platform answers stubbed on
// fetch here through (engineFromPlatform at serverFetch, so the fetch stub still sees each platform route).
vi.mock('@/api/serverContact', async original => {
  const actual = await original<typeof import('@/api/serverContact')>()
  const { engineFromPlatform } = await import('@/test/engineAnswers')
  return { ...actual, serverFetch: engineFromPlatform((input, init) => actual.serverFetch(input, init)) }
})

const NOW = Date.parse('2026-11-01T06:00:00Z')
const P = 'abcd1234567890abcd1234567890abcd12345678'
const U = '1234567890abcdef1234567890abcdef12345678'
// Shapes of the Go handlers: releases.Record, delivery.PipelineRunView, releases.ImageCell.
const record = (run: string, pipeline: string, lane: string, env: string, deploys: boolean, at: string) => ({
  run, pipeline, lane, env, deploys, started_at: at, completed_at: at, recorded_at: at,
  repos: { 'bifrost-platform': { sha: P, source: 'result' }, 'bifrost-ui': { sha: U, source: 'result' } },
})
const run = (name: string, pipeline: string, reason: string, start: string, end?: string, revision = P) => ({
  name, namespace: 'cicd', pipeline, revision, status: reason === 'Running' ? 'Unknown' : reason === 'Succeeded' ? 'True' : 'False', reason, start_time: start, completion_time: end,
})
// Shapes of releases.Rule (status.rule_list) and delivery.PipelineView, cut from config/release-rules.yaml and the infra
// Pipelines: the lines and their repositories come from these (2026-11-17, LAW-8), not from a list in the page.
const rule = (lane: string, env: string, deploys: boolean, pipeline?: string, name_prefix?: string) => ({ match: { pipeline, name_prefix }, lane, env, deploys })
const RULES = [rule('trade', 'prod', true, undefined, 'bifrost-deliver-prod-pinned-'), rule('trade', 'prod', true, 'bifrost-deliver-prod'),
  rule('trade', 'stg', true, 'bifrost-deliver-stg'), rule('trade', 'stg-frontend-build', false, 'bifrost-build-frontend-stg'),
  rule('platform', 'stg', true, 'bifrost-deliver-platform'), rule('platform', 'prod', true, 'bifrost-deliver-platform-prod'),
  rule('research', 'image', false, 'bifrost-deliver-research'), rule('market-data', 'image', false, 'bifrost-build-market-data')]
const TRADE_REPOS = [...['core', 'worker', 'api', 'frontend', 'infra'].map(r => `bifrost-trade-${r}`), 'bifrost-ui']
const pipe = (name: string, repos: string[], revision_repo?: string) => ({ name, namespace: 'cicd', repos, revision_repo })
const PIPES = [pipe('bifrost-deliver-stg', TRADE_REPOS), pipe('bifrost-deliver-prod', TRADE_REPOS),
  pipe('bifrost-deliver-platform', ['bifrost-platform', 'bifrost-trade-infra', 'bifrost-ui'], 'bifrost-platform'),
  pipe('bifrost-deliver-platform-prod', ['bifrost-platform', 'bifrost-ui'], 'bifrost-platform'),
  pipe('bifrost-deliver-research', ['bifrost-research', 'bifrost-trade-infra'], 'bifrost-research'),
  pipe('bifrost-build-market-data', ['bifrost-platform-plugin-market-data'], 'bifrost-platform-plugin-market-data'),
  pipe('bifrost-build-flex-query', ['bifrost-platform-plugin-flex-query'], 'bifrost-platform-plugin-flex-query')]
const approval = { id: 'ap-prod-1', action: 'start_pipeline_run', tier: 'C', status: 'pending', params: { name: 'bifrost-deliver-platform-prod', revision: P } } as unknown as ApprovalItem

function props(over: Partial<ReleaseLanesProps> = {}): ReleaseLanesProps {
  return {
    now: NOW, hasToken: true, approvals: [approval],
    window: releaseWindowView({ hasToken: true, isLoading: false, error: null, data: { open: false }, now: NOW }),
    records: { data: [record('stgrel-12-1-abcd1234', 'bifrost-deliver-platform', 'platform', 'stg', true, '2026-11-01T03:00:00Z'),
      record('bifrost-deliver-platform-prod-9', 'bifrost-deliver-platform-prod', 'platform', 'prod', true, '2026-10-31T18:00:00Z')], error: null },
    rules: { data: RULES, error: null },
    pipelines: { data: PIPES.filter(x => ['bifrost-deliver-stg', 'bifrost-deliver-prod', 'bifrost-build-flex-query', 'bifrost-deliver-research', 'bifrost-build-market-data'].includes(x.name)), error: null },
    runs: { 'bifrost-deliver-stg': { data: [run('deliver-stg-live', 'bifrost-deliver-stg', 'Running', '2026-11-01T05:50:00Z')], error: null },
      'bifrost-deliver-prod': { data: [], error: null }, 'bifrost-build-flex-query': { data: [run('flex-1', 'bifrost-build-flex-query', 'Succeeded', '2026-10-30T00:00:00Z')], error: null },
      'bifrost-build-market-data': { data: [run('md-1', 'bifrost-build-market-data', 'Succeeded', '2026-10-30T00:00:00Z')], error: null } },
    images: { data: [{ lane: 'research', env: 'stg', absent: true, text: 'No STG' }, { lane: 'research', env: 'prod', text: 'research-api 0.205.0' },
      { lane: 'market-data', env: 'stg', absent: true, text: 'No STG' }, { lane: 'market-data', env: 'prod', text: 'market-data-api 0.61.0 · flex-query-api 0.9.1 · ib-gateway unread' }], error: null },
    ...over,
  }
}
const lane = (id: string) => document.querySelector(`[data-lane="${id}"]`) as HTMLElement
const [STG, PRD] = ['STG · last successful delivery', 'PROD · last successful delivery']
/** Renders the section, returns one line's text, and unmounts. */
function show(id: string, over: Partial<ReleaseLanesProps>): string {
  const { unmount } = render(<ReleaseLanesSection {...props({ approvals: [], ...over })} />)
  const text = lane(id).textContent ?? ''
  unmount()
  return text
}

describe('ReleaseLanesSection', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows each line: STG and PROD commits with time, runs in flight, and a link to a waiting approval', () => {
    render(<ReleaseLanesSection {...props()} />)
    const platform = within(lane('platform'))
    // 2026-12-02, PROD at 1280 (finding 10): a cell's versions are one repository a line, not one long run of text.
    expect(platform.getAllByText('platform abcd123')).toHaveLength(2)
    expect(platform.getAllByText('ui 1234567')).toHaveLength(2)
    expect(lane('platform').textContent).toContain(`${operatorInstant('2026-11-01T03:00:00Z')} · 3h ago`)
    expect(platform.getByRole('link', { name: `${PRD}: approval waiting ap-prod-1` }).getAttribute('href')).toBe(approvalHref('ap-prod-1'))
    expect(lane('trade').textContent).toContain('Delivering abcd123 · started 10m ago')
    expect(lane('trade').textContent).toContain('trade-core · trade-worker · trade-api · trade-frontend · trade-infra · ui')
    expect(lane('trade').textContent).not.toContain('socket')
    expect(lane('research').textContent).toContain('No STG for this line')
    expect(lane('research').textContent).toContain('research · trade-infra')
    expect(lane('market-data').textContent).toContain('?image in the Deployment spec; rollout state not readmarket-data-api 0.61.0flex-query-api 0.9.1ib-gateway unread')
    expect(lane('market-data').textContent).toContain('last build-market-data platform-plugin-market-data abcd123 · time unknown')
    // flex-query's pipeline is listed but no rule names it: not a line of its own; listed as unruled with its last success.
    expect(lane('flex-query')).toBeNull()
    expect(lane('no-rule').textContent).toContain('bifrost-build-flex-query · last success platform-plugin-flex-query abcd123 · time unknown')
    expect(screen.getByTestId('release-lanes-window').textContent).toContain('Release window free')
    // The daily landing quota is gone (cleanup wave 1): no quota line.
    expect(screen.queryByTestId('release-lanes-quota')).toBeNull()
  })

  it('shows the later of the newest release record and the newest successful run, STG and PROD alike (review: record A, newer run B)', () => {
    const B = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0'
    const versus = (id: string, pipeline: string, env: string, records: [string, string, string?][], runs: ReturnType<typeof run>[]) => show(id, { pipelines: { data: PIPES, error: null },
      runs: { [pipeline]: { data: runs, error: null } }, records: { data: records.map(([name, at, revision]) => ({ ...record(name, pipeline, id, env, true, at), revision })), error: null } })
    // Record A, then a newer successful run B the records do not hold yet: B.
    const newerRun = versus('platform', 'bifrost-deliver-platform-prod', 'prod', [['prod-A', '2026-10-31T18:00:00Z']], [run('prod-B', 'bifrost-deliver-platform-prod', 'Succeeded', '2026-11-01T03:40:00Z', '2026-11-01T04:00:00Z', B)])
    expect(newerRun).toContain(`${PRD}platform b0b0b0b${operatorInstant('2026-11-01T04:00:00Z')} · 2h ago`)
    // The record is the newer one: the record, on the trade line's STG.
    const newerRecord = versus('trade', 'bifrost-deliver-stg', 'stg', [['stg-A', '2026-11-01T05:00:00Z']], [run('stg-old', 'bifrost-deliver-stg', 'Succeeded', '2026-10-30T00:00:00Z', '2026-10-30T01:00:00Z', B)])
    expect(newerRecord).toContain(`${STG}platform abcd123ui 1234567${operatorInstant('2026-11-01T05:00:00Z')} · 1h ago`)
    // One release in both, its run read again later: the record's exact commits.
    const same = versus('platform', 'bifrost-deliver-platform-prod', 'prod', [['prod-9', '2026-11-01T03:00:00Z']], [run('prod-9', 'bifrost-deliver-platform-prod', 'Succeeded', '2026-11-01T02:40:00Z', '2026-11-01T03:00:00Z')])
    expect(same).toContain(`${PRD}platform abcd123ui 1234567${operatorInstant('2026-11-01T03:00:00Z')}`)
    // A record with Go's zero time cannot be compared: the run, and the record named with time unknown.
    const unknownTime = versus('platform', 'bifrost-deliver-platform-prod', 'prod', [['prod-A', '0001-01-01T00:00:00Z']], [run('prod-B', 'bifrost-deliver-platform-prod', 'Succeeded', '2026-11-01T03:40:00Z', '2026-11-01T04:00:00Z', B)])
    expect(unknownTime).toContain(`${PRD}platform b0b0b0b${operatorInstant('2026-11-01T04:00:00Z')} · 2h agoalso platform abcd123 · ui 1234567 · time unknown; which is newer is unknown`)
    // Review round 2: record A and a newer run B both name `main`. Different runs: B, its commit not recorded; never A's commits.
    const sharedMain = versus('platform', 'bifrost-deliver-platform-prod', 'prod', [['prod-A', '2026-10-31T18:00:00Z', 'main']], [run('prod-B', 'bifrost-deliver-platform-prod', 'Succeeded', '2026-11-01T03:40:00Z', '2026-11-01T04:00:00Z', 'main')])
    expect(sharedMain).toContain(`${PRD}platform main (commit not recorded)${operatorInstant('2026-11-01T04:00:00Z')} · 2h ago`)
    expect(sharedMain).not.toContain('platform abcd123')
    // The record names run B: one release, the record's exact commits.
    const namedRun = versus('platform', 'bifrost-deliver-platform-prod', 'prod', [['prod-B', '2026-11-01T04:00:00Z', 'main']], [run('prod-B', 'bifrost-deliver-platform-prod', 'Succeeded', '2026-11-01T03:40:00Z', '2026-11-01T04:00:00Z', 'main')])
    expect(namedRun).toContain(`${PRD}platform abcd123ui 1234567${operatorInstant('2026-11-01T04:00:00Z')} · 2h ago`)
    // One release whose record has Go's zero time: the run's time.
    const zeroRecord = versus('platform', 'bifrost-deliver-platform-prod', 'prod', [['prod-9', '0001-01-01T00:00:00Z']], [run('prod-9', 'bifrost-deliver-platform-prod', 'Succeeded', '2026-11-01T03:40:00Z', '2026-11-01T04:00:00Z')])
    expect(zeroRecord).toContain(`${PRD}platform abcd123ui 1234567${operatorInstant('2026-11-01T04:00:00Z')} · 2h ago`)
  })

  it('1: says it is the last successful delivery, and names a newer run that ended unsuccessfully', () => {
    const { unmount } = render(<ReleaseLanesSection {...props()} />)
    expect(screen.getByText(/the last successful delivery to each environment \(what runs now is not confirmed\)/)).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Release lanes: last successful delivery per environment' })).toBeTruthy()
    unmount()
    const text = show('platform', { runs: { 'bifrost-deliver-platform-prod': { error: null, data: [
      run('prod-C', 'bifrost-deliver-platform-prod', 'Failed', '2026-11-01T04:40:00Z', '2026-11-01T05:00:00Z'),
      run('prod-old', 'bifrost-deliver-platform-prod', 'Cancelled', '2026-10-30T00:00:00Z', '2026-10-30T00:10:00Z')] } } })
    expect(text).toContain(`${PRD}platform abcd123ui 1234567${operatorInstant('2026-10-31T18:00:00Z')} · 12h ago`)
    expect(text).toContain(`newer run prod-C Failed at ${operatorInstant('2026-11-01T05:00:00Z')} · 1h ago — it may have rolled out; what runs now is not confirmed`)
    expect(text).not.toContain('prod-old Cancelled at')
  })

  it('2: says runs a name_prefix rule finds are not in the run list, in flight, failed after rollout or not yet recorded', () => {
    expect(show('trade', {})).toContain('runs named bifrost-deliver-prod-pinned-* are releases too but not in this run list: '
      + 'one shows here only once the recorder has recorded it, so one in flight or one that failed its checks after rolling out does not')
    expect(show('platform', {})).not.toContain('runs named')
  })

  // 2026-11-17, LAW-8: the lines were a hand-kept LANES list in this file; they now come from release-rules.yaml.
  it('builds the lines from the release rules, and says Unknown when the rules are not read', () => {
    expect(show('platform', { rules: { data: [rule('platform', 'stg', true, 'bifrost-deliver-platform'), rule('trade', 'prod', true, 'bifrost-deliver-prod')], error: null } }))
      .toContain("PROD · last successful delivery?release-rules.yaml has no deploying prod rule for platformNo PROD for this line")
    // 2026-12-02 ledger item 23: the columns are the registry's environments some rule deploys; none deploys dev or prod here.
    const stgOnly = show('platform', { rules: { data: [rule('platform', 'stg', true, 'bifrost-deliver-platform')], error: null } })
    expect(stgOnly).not.toContain('PROD ·')
    expect(stgOnly).not.toContain('DEV ·')
    const { unmount } = render(<ReleaseLanesSection {...props({ rules: { error: 'releases: HTTP 502' } })} />)
    expect(lane('platform')).toBeNull()
    expect(lane('unread').textContent).toBe('Unknown: the release lines come from release-rules.yaml, which was not read (releases: HTTP 502)')
    unmount()
    // Repositories: from the pipelines read, or why not.
    expect(show('platform', { pipelines: { error: 'delivery pipelines: HTTP 502' } })).toContain('repositories unknown: pipelines: delivery pipelines: HTTP 502')
    expect(show('platform', {})).toContain('repositories unknown: bifrost-deliver-platform, bifrost-deliver-platform-prod not listed')
    expect(show('platform', { pipelines: { data: PIPES, error: null } })).toContain('platform · trade-infra · ui')
  })

  it('3: under a recorded release, says when its run list was not read', () => {
    expect(show('platform', { runs: {} }))
      .toContain(`${STG}platform abcd123ui 1234567${operatorInstant('2026-11-01T03:00:00Z')} · 3h agoruns not read: pipeline not listed; a newer run may not be recorded yet`)
    expect(show('platform', { runs: { 'bifrost-deliver-platform-prod': { error: 'pipeline runs: HTTP 502' } } }))
      .toContain('runs not read: pipeline runs: HTTP 502; a newer run may not be recorded yet')
    // While the pipelines or a run list are read: Reading, and no note.
    expect(show('platform', { runs: {}, pipelines: { error: null } })).not.toContain('runs not read')
    expect(show('trade', { runs: {}, pipelines: { error: null } })).toContain(`${STG}Reading…`)
    expect(show('platform', { runs: { 'bifrost-deliver-platform': { error: null } } })).not.toContain(`${STG}platform abcd123ui 1234567${operatorInstant('2026-11-01T03:00:00Z')} · 3h agoruns not read`)
    // The pipelines read failed: its error, not "pipeline not listed".
    const failed = { runs: {}, pipelines: { error: 'delivery pipelines: HTTP 502' } }
    expect(show('platform', failed)).toContain('runs not read: pipelines: delivery pipelines: HTTP 502')
    expect(show('trade', failed)).toContain('bifrost-deliver-stg runs not read (pipelines: delivery pipelines: HTTP 502)')
    expect(show('trade', failed)).not.toContain('pipeline not listed')
  })

  it('names the repository a running run and the runs list revision belong to', () => {
    const text = show('platform', { pipelines: { data: PIPES, error: null }, runs: { 'bifrost-deliver-platform': { error: null, data: [run('stgrel-14-1-abcd1234', 'bifrost-deliver-platform', 'Running', '2026-11-01T05:54:00Z')] } } })
    expect(text).toContain('Delivering platform abcd123 · started 6m ago')
    expect(text).toContain('stgrel-14-1-abcd1234 · Running · started 6m ago · platform abcd123')
  })


  it('5: names the commits and image digests a release record is missing', () => {
    const records = { data: [{ ...record('stgrel-12-1-abcd1234', 'bifrost-deliver-platform', 'platform', 'stg', true, '2026-11-01T03:00:00Z'),
      missing: ['clone-ui', 'build-platform-api (digest)'] }], error: null }
    expect(show('platform', { records })).toContain('3h agocommit not recorded: clone-uidigest not recorded: build-platform-api')
  })

  it('says a held window blocks every repository', () => {
    const data = { open: true, window: { who: 'stgrel-bifrost-platform-12-1', what: 'bifrost-platform', env: 'stg', pid: 0, host: 'platform-api',
      started_at: '2026-11-01T05:40:00Z', expires_at: '2026-11-01T06:04:00Z' } }
    render(<ReleaseLanesSection {...props({ window: releaseWindowView({ hasToken: true, isLoading: false, error: null, data, now: NOW }) })} />)
    const text = screen.getByTestId('release-lanes-window').textContent
    expect(text).toContain('platform is releasing, window 4 min left')
    expect(text).toContain('held by stgrel-bifrost-platform-12-1 · bifrost-platform · stg')
    expect(text).toContain('Blocks releases in every repository')
    // 2026-12-02 coordinator review of fix9: the sentence is explanation, so it sits behind the window's "?", not bold.
    const why = screen.getByLabelText('Release window: how this is read').closest('details')
    expect(why?.textContent).toContain('Blocks releases in every repository')
    expect(screen.getByTestId('release-lanes-window').querySelector('strong')).toBeNull()
  })

  it('shows Unknown with the reason when the reads fail, and does not crash', () => {
    render(<ReleaseLanesSection {...props({ records: { error: 'releases: HTTP 502' }, images: { error: 'running images: HTTP 500' },
      runs: { 'bifrost-deliver-stg': { error: 'pipeline runs: HTTP 502' } }, approvals: [],
      window: releaseWindowView({ hasToken: true, isLoading: false, error: 'release window: HTTP 502', data: undefined, now: NOW }) })} />)
    expect(lane('trade').textContent).toContain('release records: releases: HTTP 502; bifrost-deliver-stg runs not read (pipeline runs: HTTP 502)')
    expect(lane('platform').textContent).toContain('bifrost-deliver-platform runs not read (pipeline not listed)')
    expect(lane('research').textContent).toContain('running-images: running images: HTTP 500')
    // 2026-11-23 (箭10, Releases skin): the window's tag is the seven word (unknown); its text no longer repeats it.
    expect(screen.getByTestId('release-lanes-window').textContent).toContain('unknown')
  })

  it('without records, runs or a token says none was found', () => {
    render(<ReleaseLanesSection {...props({ hasToken: false, approvals: [], records: { data: [], error: null }, images: { data: [], error: null },
      runs: { 'bifrost-deliver-platform': { data: [], error: null }, 'bifrost-deliver-platform-prod': { data: [], error: null } },
      window: releaseWindowView({ hasToken: false, isLoading: false, error: null, data: undefined, now: NOW }) })} />)
    expect(lane('platform').textContent).toContain('None in the newest 40 records or the run list')
    expect(lane('research').textContent).toContain('running-images has no prod cell for research')
    expect(lane('platform').textContent).toContain('platform runs · 0')
  })

  /** The Releases page against a stubbed platform-api; reads matching `hang` answer only by being aborted. */
  function page(hang: RegExp | null = null) {
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    vi.stubGlobal('localStorage', { getItem: (key: string) => (key === PLATFORM_TOKEN_KEY ? 'viewer-token' : null), setItem: () => {}, removeItem: () => {} })
    const state = { open: 0, most: 0, calls: [] as { url: string; signal?: AbortSignal | null }[] }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      state.calls.push({ url, signal: init?.signal })
      state.most = Math.max(state.most, ++state.open)
      try {
        if (hang?.test(url)) await new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
        await new Promise(resolve => setTimeout(resolve, 5))
      } finally {
        state.open--
      }
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/delivery/pipelines')) return json({ reachability: 'ok', pipelines: ['stg', 'prod', 'platform', 'platform-prod', 'research'].map(n => ({ name: `bifrost-deliver-${n}` })) })
      if (url.includes('/releases?limit')) return json({ status: { rules: RULES.length, rule_list: RULES }, records: [] })
      if (url.endsWith('/releases/running-images')) return json({ cells: [{ lane: 'research', env: 'stg', absent: true, text: 'No STG' }, { lane: 'research', env: 'prod', text: 'research-api 0.205.0' }] })
      if (url.endsWith('/gitops/apps')) return json({ apps: [{ name: 'bifrost-prod', prod: true, namespace: 'argocd', destination_namespace: 'bifrost-prod', revision: P, sync_status: 'Synced', health_status: 'Healthy' }] })
      if (url.endsWith('/api/v1/actions')) return json([{ id: 'start_pipeline_run', tier: 'B', domain: 'delivery', description: 'run', params: [] }, { id: 'gitops_rollback_app', tier: 'B', domain: 'delivery', description: 'rollback', params: [{ name: 'name', type: 'string', required: true }] }])
      return json({ runs: [], records: [], cells: [], approvals: [], open: false, targets: [] })
    }))
    const { unmount } = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReleasesPage /></QueryClientProvider>)
    return Object.assign(state, { unmount })
  }
  const own = (c: { url: string }) => /releases|gitops|delivery/.test(c.url)

  it('6: on the Releases page, with a PROD application listed, never has more than four reads in flight, and makes no heavy runtime read', async () => {
    const state = page()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request rollback' })).toBeTruthy())
    await waitFor(() => expect(state.calls.filter(c => c.url.includes('/runs')).length).toBe(5))
    await waitFor(() => expect(state.calls.some(c => c.url.endsWith('/api/v1/actions'))).toBe(true))
    expect(state.most).toBeLessThanOrEqual(4)
    expect(state.calls.some(c => /landing\/missions|plan-view|plan\?root=|landing\/operations/.test(c.url))).toBe(false)
    expect(state.calls.filter(own).every(c => c.signal instanceof AbortSignal)).toBe(true)
    await waitFor(() => expect(lane('research').textContent).toContain('STG · image in Deployment spec?running-images: No STGNo STG for this line'))
  })

  it('6: a read cancelled while it waits for a slot is never sent', async () => {
    const state = page()
    state.unmount()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(state.calls.filter(own).length).toBe(2)
  })

  it('shows Reading… while running-images is read, not that it has no cell', async () => {
    const state = page(/releases\/running-images/)
    await waitFor(() => expect(state.calls.filter(c => c.url.includes('/runs')).length).toBe(5))
    expect(lane('research').textContent).toContain('STG · image in Deployment specReading…')
    expect(lane('research').textContent).not.toContain('running-images has no')
    state.unmount()
  })

  it('6: gives up a hung read after ten seconds, so it does not keep its slot', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const hung = /releases\?limit|gitops\/apps/
      const state = page(hung)
      await waitFor(() => expect(state.calls.filter(c => hung.test(c.url)).length).toBe(2))
      expect(state.calls.some(c => c.url.endsWith('/delivery/pipelines'))).toBe(false)
      await vi.advanceTimersByTimeAsync(10_001)
      await waitFor(() => expect(state.calls.filter(c => hung.test(c.url)).every(c => c.signal?.aborted)).toBe(true))
      // 2026-12-01 Console audit item 11: which pipelines are releases comes from the rules in the releases read; with
      // that read given up, no run list is read (unknown), instead of guessing by a name prefix written here.
      expect(state.calls.filter(c => c.url.includes('/runs')).length).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

// 2026-12-02, PROD at 375 (finding 4): each line's phone row cut its summary ("STG None in the newest 40 reco…"), so
// PROD was never seen, and "STG No STG" read like an error. Now one line an environment, wrapped, and an environment a
// line does not deliver to says so.
describe('ReleaseLanesSection on a phone', () => {
  it('gives each environment its own line, never cut, and says a missing one plainly', () => {
    render(<ReleaseLanesSection {...props({ narrow: true })} />)
    const platform = lane('platform')
    const envs = [...platform.querySelectorAll('[data-lane-env]')].map(e => e.getAttribute('data-lane-env'))
    expect(envs).toEqual(['stg', 'prod'])
    for (const e of platform.querySelectorAll('[data-lane-env]')) expect(e.className).not.toMatch(/truncate/)
    expect(lane('research').querySelector('[data-lane-env="stg"]')!.textContent).toBe('STG No STG for this line')
  })
})
