import { ServiceVersions } from '../../services/ServiceVersions'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APPROVAL_TOKEN_STORAGE_KEY } from '@/api/approvals'
import { REQUEST_SUBMITTED_WAITING } from '@/components/shell/RequestActionButton'
import { PLATFORM_TOKEN_KEY } from '@/lib/platformAuth'
import { NOTHING_NEEDS_YOU } from '@/pages/shell/releases/ReleaseNeedsYouSection'
import { ReleasesPage } from '@/pages/shell/releases/ReleasesPage'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS } from '@/test/engineAnswers'
// 2026-12-05, 10-cockpit/I92 (ZONE-2): the reads go through the engine, which passes the platform answers stubbed on
// fetch here through (engineFromPlatform at serverFetch, so the fetch stub still sees each platform route).
vi.mock('@/api/serverContact', async original => {
  const actual = await original<typeof import('@/api/serverContact')>()
  const { engineFromPlatform } = await import('@/test/engineAnswers')
  return { ...actual, serverFetch: engineFromPlatform((input, init) => actual.serverFetch(input, init)) }
})

function installStorage(): void {
  const mem = new Map<string, string>()
  const store: Storage = {
    get length() {
      return mem.size
    },
    clear() {
      mem.clear()
    },
    getItem(key) {
      return mem.has(key) ? (mem.get(key) ?? null) : null
    },
    key(index) {
      return [...mem.keys()][index] ?? null
    },
    removeItem(key) {
      mem.delete(key)
    },
    setItem(key, value) {
      mem.set(key, String(value))
    },
  }
  Object.defineProperty(window, 'localStorage', { configurable: true, value: store })
}

const SHA = 'abcd1234567890abcd1234567890abcd12345678'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function wrapper(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function policyStatus(partial: Record<string, unknown> = {}) {
  return {
    valid: true,
    policy_id: 'rp-20261010-0900',
    remaining_seconds: 30 * 24 * 3600,
    expired: false,
    reasons: [],
    allow: ['bifrost-deliver-platform-prod'],
    frozen: false,
    reminder_windows: ['14d', '3d', '1d'],
    sign_command: 'release.sh policy sign',
    unfreeze_command: 'release.sh unfreeze',
    ...partial,
  }
}

let policyResponse: () => Response = () => json(policyStatus())
let gitopsFails = false
/** An older platform: no prod mark on any application. */
let gitopsUnmarked = false
let auditResponse: () => Response = () => json({ records: [] })

function installFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.endsWith('/api/v1/release-policy')) return policyResponse()
      if (url.endsWith('/api/v1/audit')) return auditResponse()
      if (url.includes('/api/v1/releases/running-images')) {
        return json({
          cells: [
            { lane: 'research', env: 'stg', absent: true, text: 'No STG' },
            { lane: 'research', env: 'prod', text: 'research-api 0.205.0', title: 'research-api 0.205.0' },
          ],
        })
      }
      if (url.includes('/api/v1/releases')) {
        return json({
          status: { rule_list: [
            { match: { pipeline: 'bifrost-deliver-stg' }, lane: 'trade', env: 'stg', deploys: true },
            { match: { pipeline: 'bifrost-deliver-prod' }, lane: 'trade', env: 'prod', deploys: true },
            { match: { pipeline: 'bifrost-deliver-platform' }, lane: 'platform', env: 'stg', deploys: true },
            { match: { pipeline: 'bifrost-deliver-research' }, lane: 'research', env: 'image', deploys: false },
            { match: { pipeline: 'bifrost-build-agent' }, lane: 'agent', env: 'image', deploys: false },
          ] },
          records: [
            {
              run: 'platform-stg-1',
              pipeline: 'bifrost-deliver-platform',
              lane: 'platform',
              env: 'stg',
              deploys: true,
              started_at: '2026-10-07T00:00:00Z',
              completed_at: '2026-10-07T01:00:00Z',
              repos: { 'bifrost-platform': { sha: SHA, source: 'result' } },
              recorded_at: '2026-10-07T01:00:00Z',
            },
            {
              run: 'research-image-1',
              pipeline: 'bifrost-deliver-research',
              lane: 'research',
              env: 'image',
              deploys: false,
              tag: '2026.10.07',
              started_at: '2026-10-07T02:00:00Z',
              completed_at: '2026-10-07T03:00:00Z',
              repos: { 'bifrost-research': { sha: SHA, source: 'result' } },
              recorded_at: '2026-10-07T03:00:00Z',
            },
          ],
        })
      }
      if (url.endsWith('/api/v1/gitops/apps')) {
        if (gitopsFails) return json({ error: 'argocd unreachable' }, 503)
        if (gitopsUnmarked) return json({ apps: [{ name: 'bifrost-prod', namespace: 'argocd', sync_status: 'Synced', health_status: 'Healthy', revision: '1111111111111111111111111111111111111111' }], generated_at: '2026-12-02T00:00:00Z' })
        return json({
          apps: [
            {
              // The platform marks PROD itself (GET /gitops/apps prod, 83a9ca5b); the page judges no name.
              name: 'bifrost-prod',
              prod: true,
              namespace: 'argocd',
              sync_status: 'Synced',
              health_status: 'Healthy',
              destination_namespace: 'bifrost-prod',
              revision: '1111111111111111111111111111111111111111',
            },
            {
              name: 'bifrost-stg',
              prod: false,
              namespace: 'argocd',
              sync_status: 'Synced',
              health_status: 'Healthy',
              destination_namespace: 'bifrost-stg',
              revision: '2222222222222222222222222222222222222222',
            },
            {
              name: 'bifrost-research',
              namespace: 'argocd',
              sync_status: 'Synced',
              health_status: 'Healthy',
              destination_namespace: 'research',
              revision: '3333333333333333333333333333333333333333',
            },
          ],
        })
      }
      if (url.endsWith('/api/v1/delivery/pipelines')) {
        return json({
          pipelines: [
            { name: 'bifrost-deliver-stg' },
            { name: 'bifrost-deliver-prod' },
            { name: 'bifrost-ci-platform' },
            { name: 'bifrost-smoke' },
          ],
        })
      }
      if (url.includes('/api/v1/delivery/pipelines/') && url.endsWith('/runs')) {
        const running = url.includes('bifrost-deliver-prod')
        return json({
          runs: running
            ? [
                {
                  name: 'run-live',
                  namespace: 'cicd',
                  pipeline: 'bifrost-deliver-prod',
                  status: 'Unknown',
                  reason: 'Running',
                  start_time: '2026-10-07T04:00:00Z',
                  revision: SHA,
                },
              ]
            : [
                {
                  name: 'run-ok',
                  namespace: 'cicd',
                  pipeline: 'bifrost-deliver-stg',
                  status: 'True',
                  reason: 'Succeeded',
                  start_time: '2026-10-06T00:00:00Z',
                  completion_time: '2026-10-06T01:00:00Z',
                },
                {
                  name: 'run-bad',
                  namespace: 'cicd',
                  pipeline: 'bifrost-deliver-stg',
                  status: 'False',
                  reason: 'Failed',
                  start_time: '2026-10-07T01:00:00Z',
                },
                {
                  name: 'run-old-bad',
                  namespace: 'cicd',
                  pipeline: 'bifrost-deliver-stg',
                  status: 'False',
                  reason: 'Cancelled',
                  start_time: '2026-10-03T19:16:00Z',
                },
              ],
        })
      }
      if (url.endsWith('/api/v1/delivery/release-window')) {
        return json({
          open: true,
          window: {
            who: 'ada@host',
            what: 'bifrost-platform',
            env: 'prod',
            pid: 1,
            host: 'host',
            started_at: new Date(Date.now() - 2 * 60_000).toISOString(),
            expires_at: new Date(Date.now() + 4 * 60_000 + 30_000).toISOString(),
          },
        })
      }
      if (url.endsWith('/api/v1/approvals?status=pending')) {
        return json({
          approvals: [
            {
              id: 'ap-release-1234',
              action: 'start_pipeline_run',
              tier: 'C',
              params: { name: 'bifrost-deliver-platform-prod', revision: SHA },
              params_hash: 'h',
              status: 'pending',
              reason: 'ship platform',
              requester: 'agent',
              created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
              expires_at: new Date(Date.now() + 21 * 3_600_000).toISOString(),
            },
            {
              id: 'ap-drain',
              action: 'drain_node',
              tier: 'D',
              params: { name: 'node-1' },
              params_hash: 'h2',
              status: 'pending',
              reason: 'patch',
              requester: 'agent',
              created_at: new Date(Date.now() - 3_600_000).toISOString(),
              expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
            },
          ],
        })
      }
      if (url.endsWith('/api/v1/delivery/stg/smoke')) {
        return json({
          reachability: 'ok',
          detail: 'smoke ok',
          targets: [],
          generated_at: '2026-10-07T00:00:00Z',
        })
      }
      if (url.endsWith('/api/v1/actions')) {
        return json([
          { id: 'start_pipeline_run', tier: 'B', domain: 'delivery', description: 'run', params: [] },
          { id: 'gitops_sync_app', tier: 'B', domain: 'delivery', description: 'sync', params: [] },
          {
            id: 'gitops_rollback_app',
            tier: 'B',
            domain: 'delivery',
            description: 'PROD application names are tier C',
            params: [{ name: 'name', type: 'string', required: true }],
          },
        ])
      }
      if (url.endsWith('/api/v1/approvals') && method === 'POST') {
        return json({ id: 'ap-1', action: 'gitops_rollback_app', tier: 'C', status: 'pending' }, 201)
      }
      return json({ error: `unmocked ${method} ${url}` }, 404)
    }),
  )
}

describe('ReleasesPage', () => {
  beforeEach(() => {
    installStorage()
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    policyResponse = () => json(policyStatus())
    gitopsFails = false
    gitopsUnmarked = false
    auditResponse = () => json({ records: [] })
    installFetch()
  })

  afterEach(() => {
    window.localStorage.removeItem(APPROVAL_TOKEN_STORAGE_KEY)
    window.localStorage.removeItem(PLATFORM_TOKEN_KEY)
    vi.unstubAllGlobals()
  })

  it('shows versions, attention runs, smoke, records, and only a PROD rollback request', async () => {
    render(wrapper(<><ServiceVersions /><ReleasesPage /></>))

    await waitFor(() => {
      expect(screen.getAllByText('platform abcd123').length).toBeGreaterThan(0)
    })

    // 2026-12-01 Console audit item 11: the rows are the lines the release rules name, by their own names.
    const research = screen.getAllByText('research').map(e => e.closest('tr')).find(tr => tr?.textContent?.includes('No STG'))
    expect(research?.textContent).toContain('No STG')
    expect(research?.textContent).toContain('research-api 0.205.0')
    expect(research?.textContent).not.toContain('2026.10.07')

    const agent = screen.getAllByText('agent').map(e => e.closest('tr')).find(tr => tr?.cells.length === 3)
    expect(agent?.textContent).toContain('unknown')

    expect(screen.getByText('run-live')).toBeTruthy()
    expect(screen.getByText('run-bad')).toBeTruthy()
    expect(screen.getByText('research-image-1')).toBeTruthy()

    const inProgress = screen.getByText(/^In progress · /).closest('section')
    expect(inProgress?.textContent).toContain('run-bad')
    expect(inProgress?.textContent).not.toContain('run-old-bad')
    // 2026-12-02 layout rules v0: History is a folded SectionBand (not a <details>); its body stays in the page, hidden.
    expect(screen.getByRole('button', { name: /^History · / }).getAttribute('aria-expanded')).toBe('false')
    const history = screen.getByRole('region', { name: 'History' })
    expect(history?.textContent).toContain('run-old-bad')
    expect(history?.textContent).toContain('superseded')
    expect(screen.getAllByText('run-ok')).toHaveLength(1)

    expect(screen.getByText('Needs you · Unknown')).toBeTruthy()
    expect(screen.getByTestId('release-policy-unknown').textContent).toContain('Release policy: Unknown')
    // 2026-12-02 layout rules v0: the release window is said once, in the lanes.
    expect(screen.getByTestId('release-lanes-window').textContent).toContain('unknown')
    expect(screen.queryByTestId('release-window')).toBeNull()
    // 2026-12-02: STG smoke folds while every probe is ok, and its band then repeats the summary.
    expect(screen.getAllByText('smoke ok').length).toBeGreaterThan(0)

    expect(screen.getAllByRole('button', { name: 'Request rollback' })).toHaveLength(1)
    expect(screen.getByText('bifrost-prod')).toBeTruthy()
    // 2026-12-02 PROD phone check item 5: the rollback band starts folded and says how many apps it holds; its
    // button cell carries no "Action" label, which on a phone card was a word alone beside the button.
    const rollbackBand = screen.getByRole('button', { name: /^Roll back a PROD application/ })
    expect(rollbackBand.getAttribute('aria-expanded')).toBe('false')
    expect(rollbackBand.textContent).toContain('1 app')
    expect(screen.getByRole('button', { name: 'Request rollback' }).closest('td')?.hasAttribute('data-label')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Rollback' })).toBeNull()
    expect(screen.queryByRole('button', { name: /AI Deploy/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /AI Release/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Sync mirrors/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Refresh Dockerfile/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Sync$/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Delete/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Release gate/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Tier/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Install/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Escape/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Update primary/i })).toBeNull()
    // 2026-11-23, Ledger line: History's Recent releases is a Ledger table; its Sort column select only orders the
    // rows on screen. No other select (no control that picks what to act on) may appear.
    expect(screen.queryAllByRole('combobox').filter(el => !el.closest('.ledger-grid'))).toHaveLength(0)

    const urls = vi.mocked(fetch).mock.calls.map(call => String(call[0]))
    expect(urls.some(url => url.includes('/release-window'))).toBe(false)
    expect(urls.some(url => url.includes('/release-policy'))).toBe(false)
    expect(urls.some(url => url.includes('/api/v1/approvals?'))).toBe(false)
    expect(urls.some(url => url.includes('bifrost-ci-platform'))).toBe(false)
    expect(urls.some(url => url.includes('bifrost-smoke'))).toBe(false)
    expect(urls.some(url => url.includes('/rollback'))).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Request rollback' }))
    await waitFor(() => {
      expect(screen.getByText(REQUEST_SUBMITTED_WAITING)).toBeTruthy()
    })

    const approval = vi.mocked(fetch).mock.calls.find(call => {
      return String(call[0]).endsWith('/api/v1/approvals') && call[1]?.method === 'POST'
    })
    expect(approval).toBeTruthy()
    const body = JSON.parse(String(approval?.[1]?.body)) as {
      action: string
      params: { name: string }
      reason: string
    }
    expect(body.action).toBe('gitops_rollback_app')
    expect(body.params).toEqual({ name: 'bifrost-prod' })
    expect(body.reason).toContain('bifrost-prod')
    const after = vi.mocked(fetch).mock.calls.map(call => String(call[0]))
    expect(after.some(url => url.includes('/rollback'))).toBe(false)
  })

  it('with a viewer token, shows pending release requests and the window holder', async () => {
    window.localStorage.setItem(PLATFORM_TOKEN_KEY, 'viewer-token')
    render(wrapper(<ReleasesPage />))

    await waitFor(() => {
      expect(screen.getByText('Needs you · 1')).toBeTruthy()
    })
    const row = screen.getByText('ap-relea').closest('tr')
    expect(row?.textContent).toContain('start_pipeline_run')
    expect(row?.textContent).toContain('bifrost-deliver-platform-prod · abcd123')
    expect(row?.textContent).toContain('3h')
    expect(screen.getByText('ap-relea').getAttribute('href')).toBe('#approvals?id=ap-release-1234')
    expect(screen.queryByText('ap-drain')).toBeNull()
    expect(screen.queryByText(NOTHING_NEEDS_YOU)).toBeNull()

    await waitFor(() => {
      expect(screen.getByTestId('release-lanes-window').textContent).toContain('platform is releasing, window 4 min left')
    })
    const windowText = screen.getByTestId('release-lanes-window').textContent ?? ''
    expect(windowText).toContain('held by ada@host · bifrost-platform · prod · held 2m')

    const windowCall = vi.mocked(fetch).mock.calls.find(call => String(call[0]).endsWith('/release-window'))
    expect(new Headers(windowCall?.[1]?.headers).get('Authorization')).toBe('Bearer viewer-token')
    expect(screen.queryByTestId('release-policy-banner')).toBeNull()
  })

  it('counts an expiring release policy as one more thing that needs you', async () => {
    window.localStorage.setItem(PLATFORM_TOKEN_KEY, 'viewer-token')
    policyResponse = () => json(policyStatus({ remaining_seconds: 2 * 24 * 3600 + 3600 }))
    render(wrapper(<ReleasesPage />))

    await waitFor(() => {
      expect(screen.getByText('Needs you · 2')).toBeTruthy()
    })
    const banner = screen.getByTestId('release-policy-banner')
    expect(banner.getAttribute('data-tone')).toBe('warn')
    expect(banner.textContent).toContain('expires in 2d')
    expect(banner.textContent).toContain('3d reminder')
  })

  it('shows an unsigned policy without counting it', async () => {
    window.localStorage.setItem(PLATFORM_TOKEN_KEY, 'viewer-token')
    policyResponse = () => json(policyStatus({ valid: false, policy_id: undefined, remaining_seconds: 0 }))
    render(wrapper(<ReleasesPage />))

    await waitFor(() => {
      expect(screen.getByText('Needs you · 1')).toBeTruthy()
    })
    const banner = screen.getByTestId('release-policy-banner')
    expect(banner.getAttribute('data-tone')).toBe('danger')
    expect(banner.textContent).toContain('No valid release policy')
  })

  it('says the Argo CD applications could not be read, not that there is none to roll back (review 488 A5)', async () => {
    gitopsFails = true
    render(wrapper(<ReleasesPage />))
    expect(await screen.findByText(/^Argo CD applications could not be read: .+; whether one can be rolled back is not known\.$/, undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.queryByText('No PROD Argo CD application to roll back.')).toBeNull()
    expect(screen.queryByRole('button', { name: /rollback/i })).toBeNull()
  })

  // 2026-12-02, hardcoded item 16: without the platform's prod mark (an older platform) no application is offered a
  // rollback by its name; the section says the platform did not mark them.
  it('offers no rollback when the platform does not mark which applications are PROD', async () => {
    gitopsUnmarked = true
    render(wrapper(<ReleasesPage />))
    expect(await screen.findByText('The platform did not mark which Argo CD applications are PROD; no rollback is offered.', undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /rollback/i })).toBeNull()
  })

  it('shows what the release policy last decided, read from the audit log', async () => {
    auditResponse = () => json({
      records: [
        {
          id: '2',
          at: '2026-11-13T00:58:58Z',
          actor: 'operator',
          role: 'operator',
          action: 'release_policy.check',
          target: 'start_pipeline_run bifrost-deliver-platform',
          status: 'not covered',
          detail: `policy_id=rp-20261112-2104 requester=local_1 sha=bifrost-platform=${SHA} clauses=signature reasons=bifrost-platform 9f739bcf6775..f7bc5bfa4eb6 hits no_trust_anchor_change: api/internal/releasepolicy/engine.go`,
        },
        { id: '1', at: '2026-11-12T00:00:00Z', actor: 'operator', role: 'operator', action: 'gitops_sync_app', target: 'bifrost-stg', status: 'ok', detail: '' },
      ],
    })
    render(wrapper(<ReleasesPage />))
    const summary = await screen.findByTestId('release-policy-decisions-summary')
    expect(summary.textContent).toContain('0 of the last 1 decision covered')
    expect(summary.textContent).toContain('No run started on the policy alone in these records')
    // 2026-12-02: the reasons open under the decision's row.
    fireEvent.click(screen.getByRole('button', { name: /^Reasons/ }))
    expect(screen.getByText('bifrost-platform 9f739bcf6775..f7bc5bfa4eb6 hits no_trust_anchor_change: api/internal/releasepolicy/engine.go')).toBeTruthy()
  })

  it('says the policy decisions are not known when the audit cannot be read', async () => {
    auditResponse = () => json({ error: 'down' }, 503)
    render(wrapper(<ReleasesPage />))
    // 2026-12-05, 10-cockpit/I92 (ZONE-2): the reason is the engine's (read, detail and status), not the platform's.
    expect(await screen.findByText('Audit records could not be read: audit (engine): down (HTTP 503). What the policy decided is not known.')).toBeTruthy()
    expect(screen.queryByTestId('release-policy-decisions-summary')).toBeNull()
  })

  it('says Unknown when the release policy cannot be read', async () => {
    window.localStorage.setItem(PLATFORM_TOKEN_KEY, 'viewer-token')
    policyResponse = () => json({ error: 'boom' }, 500)
    render(wrapper(<ReleasesPage />))

    await waitFor(
      () => {
        expect(screen.getByText('Needs you · Unknown')).toBeTruthy()
      },
      { timeout: 4000 },
    )
    expect(screen.getByTestId('release-policy-unknown').textContent).toContain('Cannot read /api/v1/release-policy.')
    expect(screen.queryByTestId('release-policy-banner')).toBeNull()
  })
})
