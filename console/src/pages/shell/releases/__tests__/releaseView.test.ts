import type { ApprovalItem } from '@/api/approvals'
import type { DeliveryPipelineRunView, GitOpsApplicationView } from '@/api/deliveryTypes'
import type { ReleaseRecord } from '@/api/releases'
import { describe, expect, it } from 'vitest'
import {
  RELEASE_WINDOW_FREE,
  approvalHref,
  approvalSubject,
  formatDuration,
  releasePipelines,
  versionLanes,
  pendingReleaseApprovals,
  prodRollbackApps,
  unmarkedApps,
  releaseWindowView,
  splitReleaseRuns,
  versionCell,
} from '@/pages/shell/releases/releaseView'

const SHA = 'abcd1234567890abcd1234567890abcd12345678'
const OTHER = 'fedcba9876543210fedcba9876543210fedcba98'

function record(partial: Partial<ReleaseRecord> & Pick<ReleaseRecord, 'run' | 'lane' | 'env'>): ReleaseRecord {
  return {
    pipeline: 'bifrost-deliver-stg',
    deploys: true,
    started_at: '2026-10-01T00:00:00Z',
    completed_at: '2026-10-02T00:00:00Z',
    repos: {},
    recorded_at: '2026-10-02T00:00:00Z',
    ...partial,
  }
}

function app(partial: Partial<GitOpsApplicationView> & Pick<GitOpsApplicationView, 'name'>): GitOpsApplicationView {
  return {
    namespace: 'argocd',
    sync_status: 'Synced',
    health_status: 'Healthy',
    ...partial,
  }
}

function run(partial: Partial<DeliveryPipelineRunView> & Pick<DeliveryPipelineRunView, 'name' | 'status'>): DeliveryPipelineRunView {
  return {
    namespace: 'cicd',
    pipeline: 'bifrost-deliver-stg',
    ...partial,
  }
}

const RULES = [
  { match: { name_prefix: 'bifrost-deliver-prod-pinned-' }, lane: 'trade', env: 'prod', deploys: true },
  { match: { pipeline: 'bifrost-deliver-stg' }, lane: 'trade', env: 'stg', deploys: true },
  { match: { pipeline: 'bifrost-deliver-platform' }, lane: 'platform', env: 'stg', deploys: true },
  { match: { pipeline: 'bifrost-build-market-data' }, lane: 'market-data', env: 'image', deploys: false },
]

// 2026-12-01 Console audit item 11: the version rows and the release pipelines were written into the console;
// they come from the release rules the platform loaded (and the running-images read) instead.
describe('versionLanes', () => {
  it('lists every line the rules name, then lines only the running images report, in the order first seen', () => {
    expect(versionLanes(RULES, [{ lane: 'agent', env: 'prod', text: 'v1' }, { lane: 'trade', env: 'stg', text: 'x' }])).toEqual(['trade', 'platform', 'market-data', 'agent'])
    expect(versionLanes(undefined, undefined)).toEqual([])
  })
})

describe('versionCell', () => {
  it('uses the newest deploying release for that lane and environment', () => {
    const cell = versionCell({
      lane: 'platform',
      env: 'stg',
      records: [
        record({
          run: 'older',
          lane: 'platform',
          env: 'stg',
          completed_at: '2026-10-01T00:00:00Z',
          repos: { 'bifrost-platform': { sha: OTHER, source: 'result' } },
        }),
        record({
          run: 'newer',
          lane: 'platform',
          env: 'stg',
          completed_at: '2026-10-07T00:00:00Z',
          tag: 'v1',
          repos: { 'bifrost-platform': { sha: SHA, source: 'result' } },
        }),
        record({
          run: 'image',
          lane: 'platform',
          env: 'image',
          deploys: false,
          repos: { 'bifrost-platform': { sha: OTHER, source: 'result' } },
        }),
      ],
    })
    expect(cell.text).toBe('v1 · platform abcd123')
    expect(cell.title).toContain('newer')
  })

  it('does not put an image-only record into STG or PROD', () => {
    const records = [
      record({
        run: 'research-image',
        lane: 'research',
        env: 'image',
        deploys: false,
        tag: '2026.10.07',
        repos: { 'bifrost-research': { sha: SHA, source: 'result' } },
      }),
    ]
    expect(versionCell({ records, lane: 'research', env: 'stg' }).text).toBe('Unknown')
    expect(versionCell({ records, lane: 'research', env: 'prod' }).text).toBe('Unknown')
    expect(versionCell({ records, lane: 'agent', env: 'stg' }).text).toBe('Unknown')
    expect(versionCell({ records, lane: 'agent', env: 'prod' }).text).toBe('Unknown')
    expect(versionCell({ records, lane: 'market-data', env: 'prod' }).text).toBe('Unknown')
  })

  it('renders live image text, including an absent research cell', () => {
    const runningImages = [
      { lane: 'research', env: 'stg', absent: true, text: 'No STG', title: '' },
      { lane: 'research', env: 'prod', text: 'research-api 0.205.0', title: 'research/research-api research-api:0.205.0' },
    ]
    expect(versionCell({ records: [], lane: 'research', env: 'stg', runningImages }).text).toBe('No STG')
    const prod = versionCell({ records: [], lane: 'research', env: 'prod', runningImages })
    expect(prod.text).toBe('research-api 0.205.0')
    expect(prod.title).toContain('research-api')
    expect(versionCell({ records: [], lane: 'platform', env: 'stg', runningImages }).text).toBe('Unknown')
  })

  // 2026-11-17, LAW-8: Platform and Trade without a record fell back to the Argo revision of a namespace that a
  // hand-kept target list (deliveryTargets.ts) named; with that list gone the version is unknown, and the cell says why.
  it('says Unknown and why when Platform or Trade has no deploying record', () => {
    const cell = versionCell({ records: [], lane: 'platform', env: 'prod' })
    expect(cell.text).toBe('Unknown')
    expect(cell.title).toBe('No deploying release record for platform prod in the newest 40 records')
  })
})

// 2026-12-02, hardcoded item 16: the page copied the actions catalog's PROD name rule (catalogProdApp); the platform
// now marks each application (GET /api/v1/gitops/apps prod, 83a9ca5b). Only marked PROD apps are offered a rollback;
// an app without the mark is listed as unmarked, never guessed from its name.
describe('prodRollbackApps', () => {
  it('keeps only the applications the platform marks PROD', () => {
    const names = prodRollbackApps([
      app({ name: 'bifrost-research', prod: false }),
      app({ name: 'bifrost-prod', prod: true }),
      app({ name: 'bifrost-stg', prod: false }),
      app({ name: 'bifrost-platform-prod', prod: true }),
    ]).map(item => item.name)
    expect(names).toEqual(['bifrost-platform-prod', 'bifrost-prod'])
  })

  // Positive control: a name the old rule called PROD is not offered when the platform did not mark it.
  it('offers nothing for an unmarked application, and lists it as unmarked', () => {
    const apps = [app({ name: 'bifrost-prod' }), app({ name: 'bifrost-stg', prod: false })]
    expect(prodRollbackApps(apps)).toEqual([])
    expect(unmarkedApps(apps).map(a => a.name)).toEqual(['bifrost-prod'])
  })
})

describe('splitReleaseRuns', () => {
  it('keeps running and failed release runs and drops succeeded ones', () => {
    const names = releasePipelines(RULES)!
    expect(names.has('bifrost-deliver-stg')).toBe(true)
    expect(names.has('bifrost-build-market-data')).toBe(true)
    expect(names.has('bifrost-ci-platform')).toBe(false)
    expect(names.has('bifrost-deliver-prod-pinned-')).toBe(false)
    expect(releasePipelines(undefined)).toBeNull()
    const { inProgress, superseded } = splitReleaseRuns([
      {
        pipeline: 'bifrost-deliver-stg',
        runs: [
          run({ name: 'ok', status: 'True', reason: 'Succeeded', start_time: '2026-10-05T00:00:00Z' }),
          run({ name: 'bad', status: 'False', reason: 'Failed', start_time: '2026-10-06T00:00:00Z' }),
        ],
      },
      {
        pipeline: 'bifrost-deliver-prod',
        runs: [run({ name: 'live', status: 'Unknown', reason: 'Running', start_time: '2026-10-07T03:00:00Z' })],
      },
    ])
    expect(inProgress.map(row => row.name)).toEqual(['live', 'bad'])
    expect(inProgress[0]?.kind).toBe('running')
    expect(inProgress[1]?.kind).toBe('failed')
    expect(superseded).toEqual([])
  })

  it('moves a failed run to history once a later run of the same pipeline succeeded', () => {
    const { inProgress, superseded } = splitReleaseRuns([
      {
        pipeline: 'bifrost-deliver-research',
        runs: [
          run({ name: 'old-cancelled', status: 'False', reason: 'Cancelled', start_time: '2026-10-03T19:16:00Z' }),
          run({ name: 'fixed', status: 'True', reason: 'Succeeded', start_time: '2026-10-10T03:30:00Z' }),
        ],
      },
      {
        pipeline: 'bifrost-build-flex-query',
        runs: [
          run({ name: 'flex-ok', status: 'True', reason: 'Succeeded', start_time: '2026-10-07T00:00:00Z' }),
          run({ name: 'flex-bad', status: 'False', reason: 'Failed', start_time: '2026-10-10T03:51:00Z' }),
        ],
      },
    ])
    expect(inProgress.map(row => row.name)).toEqual(['flex-bad'])
    expect(superseded).toHaveLength(1)
    expect(superseded[0]?.name).toBe('old-cancelled')
    expect(superseded[0]?.supersededBy).toBe('fixed')
  })

  it('counts a release record of the same pipeline as a later success', () => {
    const { inProgress, superseded } = splitReleaseRuns(
      [
        {
          pipeline: 'bifrost-deliver-platform',
          runs: [run({ name: 'plat-bad', status: 'False', reason: 'Failed', start_time: '2026-10-08T02:47:00Z' })],
        },
      ],
      [
        record({
          run: 'plat-later',
          pipeline: 'bifrost-deliver-platform',
          lane: 'platform',
          env: 'stg',
          started_at: '2026-10-08T02:59:00Z',
        }),
        record({
          run: 'other-pipeline',
          pipeline: 'bifrost-deliver-platform-prod',
          lane: 'platform',
          env: 'prod',
          started_at: '2026-10-09T00:00:00Z',
        }),
      ],
    )
    expect(inProgress).toEqual([])
    expect(superseded[0]?.supersededBy).toBe('plat-later')
  })

  it('keeps a failure when the only success is from another pipeline or earlier', () => {
    const { inProgress } = splitReleaseRuns(
      [
        {
          pipeline: 'bifrost-deliver-platform',
          runs: [
            run({ name: 'earlier-ok', status: 'True', reason: 'Succeeded', start_time: '2026-10-01T00:00:00Z' }),
            run({ name: 'bad', status: 'False', reason: 'Failed', start_time: '2026-10-02T00:00:00Z' }),
          ],
        },
      ],
      [record({ run: 'prod-ok', pipeline: 'bifrost-deliver-platform-prod', lane: 'platform', env: 'prod', started_at: '2026-10-03T00:00:00Z' })],
    )
    expect(inProgress.map(row => row.name)).toEqual(['bad'])
  })
})

describe('releaseWindowView', () => {
  const now = Date.parse('2026-10-10T07:00:00Z')

  it('says Unknown without a viewer token', () => {
    const view = releaseWindowView({ hasToken: false, isLoading: false, error: null, data: undefined, now })
    expect(view.state).toBe('no-token')
    expect(view.text).toBe('Unknown')
  })

  it('shows the read error as Unknown with the error text', () => {
    const view = releaseWindowView({ hasToken: true, isLoading: false, error: 'release window: HTTP 502', data: undefined, now })
    expect(view.text).toBe('Unknown')
    expect(view.detail).toBe('release window: HTTP 502')
  })

  it('says free when no one holds the window', () => {
    const view = releaseWindowView({ hasToken: true, isLoading: false, error: null, data: { open: false }, now })
    expect(view.text).toBe(RELEASE_WINDOW_FREE)
  })

  it('shows the holder and the time left', () => {
    const view = releaseWindowView({
      hasToken: true,
      isLoading: false,
      error: null,
      data: {
        open: true,
        window: {
          who: 'ada@host',
          what: 'bifrost-platform',
          env: 'prod',
          pid: 1,
          host: 'host',
          started_at: '2026-10-10T06:48:00Z',
          expires_at: '2026-10-10T07:04:00Z',
          reason: 'release 0.9',
        },
      },
      now,
    })
    expect(view.state).toBe('held')
    // 2026-12-02 PROD phone check item 9: the text says what is releasing and the time left; audit verdict b57d257c
    // (2026-12-04): the claim is signed at its end, a delivery run by kind, its run id left to the detail.
    expect(view.text).toBe('platform is releasing, window 4 min left · held by ada@host')
    expect(view.detail).toBe('held by ada@host · bifrost-platform · prod · held 12m · release 0.9')
  })
})

describe('pending release approvals', () => {
  function approval(partial: Partial<ApprovalItem> & Pick<ApprovalItem, 'id' | 'action'>): ApprovalItem {
    return {
      tier: 'C',
      params: {},
      params_hash: 'h',
      status: 'pending',
      reason: 'r',
      requester: 'agent',
      created_at: '2026-10-10T06:00:00Z',
      expires_at: '2026-10-11T06:00:00Z',
      ...partial,
    }
  }

  const RELEASE_DOMAINS = new Map([['start_pipeline_run', 'delivery'], ['gitops_rollback_app', 'delivery'], ['drain_node', 'foundation']])
  it('keeps pending release actions, longest waiting first', () => {
    const rows = pendingReleaseApprovals([
      approval({ id: 'a', action: 'start_pipeline_run', created_at: '2026-10-10T05:00:00Z' }),
      approval({ id: 'b', action: 'drain_node' }),
      approval({ id: 'c', action: 'gitops_rollback_app', created_at: '2026-10-10T01:00:00Z' }),
      approval({ id: 'd', action: 'start_pipeline_run', status: 'approved' }),
    ], RELEASE_DOMAINS)
    expect(rows.map(row => row.id)).toEqual(['c', 'a'])
    // A drill ships nothing and waits for no one (W-31 2.5 gap 2, review 480 B1).
    expect(pendingReleaseApprovals([approval({ id: 'drill', action: 'start_pipeline_run', drill: true })], RELEASE_DOMAINS)).toEqual([])
    // 2026-12-01 Console audit item 14: which actions are releases is the catalogue's domain; unread, none is assumed.
    expect(pendingReleaseApprovals([approval({ id: 'a', action: 'start_pipeline_run' })], null)).toEqual([])
  })

  it('describes what the request ships and links to its detail page', () => {
    expect(
      approvalSubject(
        approval({ id: 'x', action: 'start_pipeline_run', params: { name: 'bifrost-deliver-platform-prod', revision: SHA } }),
      ),
    ).toBe('bifrost-deliver-platform-prod · abcd123')
    expect(approvalSubject(approval({ id: 'y', action: 'gitops_sync_app' }))).toBe('—')
    expect(approvalHref('ap 1')).toBe('#approvals?id=ap%201')
  })

  it('formats waits compactly', () => {
    expect(formatDuration(45 * 60_000)).toBe('45m')
    expect(formatDuration(3 * 3_600_000)).toBe('3h')
    expect(formatDuration(52 * 3_600_000)).toBe('2d 4h')
    expect(formatDuration(Number.NaN)).toBe('—')
  })
})
