import { alertCount } from '@/api/alertCount'
import { describe, expect, it } from 'vitest'
import type { TelemetryAlertEntry, TelemetryTargetEntry } from '@/api/clusterTypes'
import { backupTile, copiesTile, marketTile, pluginsTile, researchTile } from '../dataTiles'
import { ago, yoursNavBadge, ownerVerdict, splitAlerts, waitingRow, yoursCount } from '../ownerModel'
import { parseDaemonSetGaps, parseDownTargets, parseStandbyPods, type StandbyEvidence } from '../standbyEvidence'
import alertsFixture from './fixtures/telemetry-alerts.prod.json'
import evidenceFixture from './fixtures/standby-evidence.prod.json'

const alerts = alertsFixture.alerts as TelemetryAlertEntry[]
const NOW = Date.parse('2026-10-16T20:10:43Z')
const STANDBY = [{ name: 'gpu-server', internalIp: '192.168.10.60' }]

const ev: StandbyEvidence = {
  nodes: STANDBY,
  pods: parseStandbyPods(evidenceFixture.pods),
  gaps: parseDaemonSetGaps(evidenceFixture.gaps),
  down: parseDownTargets(evidenceFixture.targets as TelemetryTargetEntry[]),
}
const alert = (labels: Record<string, string>, value = '1', annotations: Record<string, string> = {}) => ({ labels: { severity: 'warning', ...labels }, annotations, state: 'firing', active_at: '2026-10-16T10:00:00Z', value })

describe('alerts on the Owner Console (PROD, 2026-10-16 15:10 CDT)', () => {
  const split = splitAlerts(alerts, ev, NOW)

  // 决定 2026-11-19: an IB slot without TWS is a notice to see, not work waiting on the Owner (the secondary slot was set aside, 决定 2026-11-12).
  it('shows the secondary IB slot without TWS as a notice, not his, and tells the IB plugin with it', () => {
    expect(split.yours).toEqual([])
    const notice = split.worth.find(r => r.title === 'IB secondary slot has no TWS session')!
    expect(notice).toMatchObject({ tone: 'warn', whose: 'A notice: nothing waits on you' })
    expect(notice.goalDraft).toBeUndefined()
    expect(split.merged).toBe(1)
  })

  // 2026-11-19, the coordinator: the host slot is still his (only he can log in on the Windows machine; it went unnoticed ~50 h on 11-14..16).
  // 2026-11-19, the coordination line: the two kinds that are his are counted apart in the headline.
  it('tells what he approves and what needs his hands apart in the headline', () => {
    const base = { approvals: 1, lane: 'Nothing delivering', nodes: null }
    expect(ownerVerdict({ ...base, yours: { state: 'known', count: 2 }, kinds: { approve: 1, hands: 1 } }).headline).toBe('1 to approve · 1 needs your hands')
    expect(ownerVerdict({ ...base, yours: { state: 'known', count: 2 }, kinds: { approve: 0, hands: 2 } }).headline).toBe('2 need your hands')
    expect(ownerVerdict({ ...base, yours: { state: 'known', count: 2 } }).headline).toBe('2 things are yours')
    // 2026-11-23 (LAW-6): laws and actions said apart in the verdict's facts too.
    expect(ownerVerdict({ ...base, approvals: 3, lawApprovals: 1, yours: { state: 'known', count: 3 } }).line).toMatch(/^1 law · 2 actions to approve · /)
    expect(ownerVerdict({ ...base, approvals: 2, yours: { state: 'known', count: 2 } }).line).toMatch(/^2 requests to approve · /)
  })

  it('keeps the host slot without TWS as needing his hands, and the compute line\'s secondary alert as a notice', () => {
    const s2 = splitAlerts([
      // 2026-12-01 Console audit item 14: the rules carry who an alert is for (owner_hands / owner_notice) and its words.
      alert({ alertname: 'BifrostIBGatewayDisconnected', severity: 'critical', slot: 'host', owner_hands: 'true', same_event: 'ib-gateway-session' }, '1',
        { owner_title: 'Log in to TWS for the IB host slot', owner_detail: 'Outside the system: on the Windows machine that runs TWS for this slot, log in to TWS.' }),
      alert({ alertname: 'BifrostIBGatewaySecondaryDisconnected', slot: 'secondary', owner_notice: 'true', same_event: 'ib-gateway-session' }, '1',
        { owner_title: 'IB secondary slot has no TWS session' }),
      alert({ alertname: 'SomethingRenamed', severity: 'critical', owner_hands: 'true' }, '1', { owner_title: 'A new thing only you can do' }),
    ], ev, NOW)
    expect(s2.yours.map(r => r.title)).toEqual(['Log in to TWS for the IB host slot', 'A new thing only you can do'])
    expect(s2.yours[0].detail).toContain('Outside the system')
    expect(s2.worth.map(r => r.title)).toEqual(['IB secondary slot has no TWS session'])
  })

  it('lists the four real warnings, oldest first, and the standby-shaped DaemonSet alerts as one row', () => {
    expect(split.worth.map(r => r.title)).toEqual([
      'kube-prometheus-stack-grafana targets down',
      'Job logical-backup-drill-manual-1 failed',
      '6 DaemonSet alerts that fit gpu-server being on standby',
      'PostgreSQL connection count high',
      'Bifrost API high P99 latency',
      'IB secondary slot has no TWS session',
    ])
    expect(split.worth.filter(r => r.whose === 'No goal yet').length).toBe(4)
    expect(split.worth.filter(r => r.whose !== 'A notice: nothing waits on you').every(r => r.goalDraft?.includes('fix the cause'))).toBe(true)
    expect(split.worth[2]).toMatchObject({ whose: 'Likely the planned standby; not proven',
      detail: 'kube-prometheus-stack-prometheus-node-exporter, node-reboot-required, promtail, svclb-traefik-8df577f9 · since 6 days ago' })
    expect(split.worth[4].detail).toBe('warning · bifrost-platform-prod · since 15 h ago')
  })

  // 2026-11-23 (箭10, one fact one number): the split counts with alertCount's rule, so the watchdog
  // (severity none) is no longer in it and the parts add up to the frame's "Alerts n firing".
  it('puts the 12 proven standby and info alerts in noise; the DaemonSet ones stay counted', () => {
    expect(split.noise).toBe(12)
    expect(split.critical).toBe(1)
    expect(split.warning).toBe(10)
    // Every firing alert is counted once: noise, told with another, or critical / warning (the DaemonSet row stands for six).
    expect(split.noise + split.merged + split.critical + split.warning).toBe(alertCount(alerts).count)
    expect(split.total).toBe(alertCount(alerts).count)
  })

  it('without the evidence, every standby alert stays real', () => {
    const none = splitAlerts(alerts, null, NOW)
    expect(none.noise).toBe(1) // the standby marker (info); the watchdog is not counted (alertCount)
    expect(none.worth.map(r => r.title)).toContain('Node is unreachable.')
    expect(none.worth.map(r => r.title)).toContain('Pod promtail-7fxmt not ready')
  })

  it('a target down on an active pod is real, whatever its share (review 221 A2)', () => {
    const app = { ...ev, down: [...ev.down, { job: 'my-app', instance: '10.42.3.9:8080', node: '', namespace: 'apps', pod: 'my-app-1' }] }
    expect(splitAlerts([alert({ alertname: 'TargetDown', job: 'my-app', namespace: 'apps' }, '10')], app, NOW).worth).toHaveLength(1)
    const activeNode = { ...ev, down: [...ev.down, { job: 'node-exporter', instance: '192.168.10.70:9100', node: '', namespace: 'monitoring', pod: '' }] }
    expect(splitAlerts([alert({ alertname: 'TargetDown', job: 'node-exporter', namespace: 'monitoring' }, '16.7')], activeNode, NOW).worth).toHaveLength(1)
  })

  it('a pod or DaemonSet on an active node is real, whatever its name (review 221 A3)', () => {
    const pod = alert({ alertname: 'KubePodNotReady', namespace: 'monitoring', pod: 'node-reboot-required-zz9', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    expect(splitAlerts([pod], ev, NOW).worth).toHaveLength(1)
    const twoDown = { ...ev, gaps: ev.gaps.map(g => g.daemonset === 'node-reboot-required' ? { ...g, gap: 2 } : g) }
    const ds = alert({ alertname: 'KubeDaemonSetRolloutStuck', namespace: 'monitoring', daemonset: 'node-reboot-required', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    expect(splitAlerts([ds], twoDown, NOW).worth.map(r => r.title)).toEqual(['DaemonSet node-reboot-required rollout stuck'])
  })

  it('a DaemonSet short by one pod is never hidden: the count fits, but not which pod (review 222 A-R1)', () => {
    const ds = alert({ alertname: 'KubeDaemonSetRolloutStuck', namespace: 'monitoring', daemonset: 'node-reboot-required', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    const split1 = splitAlerts([ds], ev, NOW)
    expect(split1.noise).toBe(0)
    expect(split1.worth).toHaveLength(1)
    expect(split1.worth[0].whose).toBe('Likely the planned standby; not proven')
    expect(split1.warning).toBe(1)
  })

  // 2026-12-05, 10-cockpit/I92: the DaemonSet gaps (unavailable plus mis-scheduled, review 222 A-R1) and the standby
  // node's pods by name are the engine's named queries now; useOwnerConsole.test asks which name the page reads.

  it('a pod named in another namespace stays real even when its address is a standby pod\'s (review 222 A-R2)', () => {
    const crash = alert({ alertname: 'KubePodCrashLooping', namespace: 'apps', pod: 'other-pod', instance: '10.42.4.163:8080' })
    expect(splitAlerts([crash], ev, NOW).worth).toHaveLength(1)
  })

  it.each(['KubeNodeNotReady', 'KubeNodeUnreachable', 'KubeletInstanceUnreachable'])('%s on a named active node is real even at a standby address (review 223 A-223-1)', name => {
    const split = splitAlerts([alert({ alertname: name, node: 'ubt-k3s-02', instance: '192.168.10.60:10250' })], ev, NOW)
    expect(split).toMatchObject({ noise: 0, warning: 1 })
    expect(split.worth).toHaveLength(1)
    expect(splitAlerts([alert({ alertname: name, instance: '192.168.10.60:10250' })], ev, NOW).noise).toBe(1)
  })

  it('a standby pod that also names its standby node stays noise (review 223 B-223-1)', () => {
    const pod = alert({ alertname: 'KubePodNotReady', namespace: 'monitoring', pod: 'promtail-7fxmt', node: 'gpu-server', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    expect(splitAlerts([pod], ev, NOW).noise).toBe(1)
    const otherPod = alert({ alertname: 'KubePodNotReady', namespace: 'monitoring', pod: 'promtail-zz', node: 'gpu-server', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    expect(splitAlerts([otherPod], ev, NOW).worth).toHaveLength(1)
  })

  it('a named active node wins over a cached standby pod of the same name (review 222 A-R2)', () => {
    const moved = alert({ alertname: 'KubePodNotReady', namespace: 'monitoring', pod: 'promtail-7fxmt', node: 'ubt-k3s-02', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    expect(splitAlerts([moved], ev, NOW).worth).toHaveLength(1)
  })

  it('a pod of the same name in another namespace is real (review 221 B1)', () => {
    const other = alert({ alertname: 'KubePodNotReady', namespace: 'apps', pod: 'promtail-7fxmt', container: 'kube-state-metrics', job: 'kube-state-metrics' })
    expect(splitAlerts([other], ev, NOW).worth).toHaveLength(1)
  })

  it('reads kube-state-metrics\' own pod label as the exporter, not the subject', () => {
    const job = alert({ alertname: 'KubeJobFailed', namespace: 'data', job_name: 'x', pod: 'kube-prometheus-stack-kube-state-metrics-647cd7788b-jsmcl', container: 'kube-state-metrics' })
    const withExporter = { ...ev, pods: [...ev.pods, { namespace: 'data', pod: 'kube-prometheus-stack-kube-state-metrics-647cd7788b-jsmcl', ip: '', daemonset: '' }] }
    expect(splitAlerts([job], withExporter, NOW).worth).toHaveLength(1)
  })

  it('ignores a pending alert, like the shell\'s verdict', () => {
    expect(splitAlerts([{ ...alert({ alertname: 'X', severity: 'critical' }), state: 'pending' }], ev, NOW)).toMatchObject({ critical: 0, noise: 0, worth: [] })
  })
})

describe('the verdict', () => {
  const base = { approvals: 0, lane: 'release lane free', nodes: { ready: 5, total: 5 } }
  it('says nothing needs him, with the three facts behind it', () => {
    expect(ownerVerdict({ ...base, yours: { state: 'known', count: 0 } })).toEqual({
      tone: 'ok', headline: 'Nothing needs you', line: 'Nothing to approve · release lane free · 5 of 5 nodes ready' })
  })
  it('counts his alerts with his waiting items', () => {
    const v = ownerVerdict({ ...base, approvals: 1, yours: yoursCount({ state: 'known', count: 1 }, { state: 'known', count: 1 }) })
    expect(v.headline).toBe('2 things are yours')
    expect(v.tone).toBe('attention')
    expect(v.line).toBe('1 request to approve · release lane free · 5 of 5 nodes ready')
  })
  it('alerts not read, or still loading, never add up to nothing (review 221 A1)', () => {
    const unread = yoursCount({ state: 'known', count: 0 }, { state: 'unknown', reason: 'Alerts could not be read: HTTP 503' })
    expect(unread).toEqual({ state: 'unknown', reason: 'Alerts could not be read: HTTP 503' })
    expect(ownerVerdict({ ...base, yours: unread })).toMatchObject({ tone: 'unknown', headline: 'Could not read everything waiting for you' })
    expect(yoursCount({ state: 'known', count: 0 }, { state: 'loading' })).toEqual({ state: 'loading' })
    expect(ownerVerdict({ ...base, yours: { state: 'loading' } }).headline).toBe('Checking what is yours…')
  })
  it('says what it could not read in the facts too', () => {
    const v = ownerVerdict({ ...base, approvals: null, nodes: null, yours: { state: 'unknown', reason: 'questions request failed' } })
    expect(v.line).toBe('questions request failed · approvals unknown · release lane free · nodes unknown')
  })
  it('makes a waiting item a row with its way in', () => {
    expect(waitingRow({ id: 'q', title: 'Q1', href: '#needs-you', instruction: 'Answer', since: '2026-10-19T12:00:00Z' }))
      .toEqual({ id: 'q', title: 'Q1', detail: 'Answer', tone: 'attention', href: '#needs-you', action: 'Open', since: '2026-10-19T12:00:00Z' })
  })
})

describe('work, plan and quota', () => {


  it('names the subject, not kube-state-metrics\' own pod, as where an alert is', () => {
    const job = { labels: { alertname: 'KubeJobFailed', severity: 'warning', namespace: 'data', job_name: 'drill', pod: 'kube-state-metrics-x', container: 'kube-state-metrics' }, annotations: {}, state: 'firing', active_at: '2026-10-16T10:00:00Z' }
    expect(splitAlerts([job], null, NOW).worth[0].detail).toBe('warning · data · since 10 h ago')
  })

})


describe('data tiles', () => {
  it('says unknown, never OK, when a source cannot be read', () => {
    expect(backupTile({ data: undefined, error: 'HTTP 503' }, NOW)).toMatchObject({ tone: 'unknown', state: 'Unknown', detail: 'HTTP 503' })
    expect(marketTile({ data: undefined, error: 'plugin did not answer' }, '2026-10-16').tone).toBe('unknown')
  })
  it('has no session of its own: an unreadable session is Unknown, not today in UTC (review 221 A5)', () => {
    expect(marketTile({ data: [{ last_run_at: '2026-10-16T21:00:00Z' }], error: null }, null)).toMatchObject({ tone: 'unknown', state: 'Unknown' })
    expect(marketTile({ data: [{ last_run_at: '2026-10-16T21:00:00Z' }], error: null }, undefined)).toMatchObject({ state: 'Loading' })
  })
  it('counts the session\'s feeds that ran', () => {
    const tile = marketTile({ data: [{ last_run_at: '2026-10-16T21:00:00Z' }, { last_run_at: '2026-10-15T21:00:00Z' }], error: null }, '2026-10-16')
    expect(tile).toMatchObject({ figure: '1/2 for session', state: 'Partly in', tone: 'warn' })
  })
  // TD-590 (market-data 0b463a60): Missing could not tell "due and not there" from "not due yet"; the plugin now sends
  // each feed's due_at and late, and the tile splits them: late is fail, not due yet names the due time, no contract warns.
  it('splits feeds with nothing for the session by the plugin deadline: late, not due yet, or outside the contract', () => {
    const ran = { dimension: 'bars', last_run_at: '2026-10-16T21:00:00Z', due_at: '2026-10-16T23:00:00Z', late: false }
    const late = marketTile({ data: [ran, { dimension: 'oi', last_run_at: '2026-10-15T21:00:00Z', due_at: '2026-10-16T22:00:00Z', late: true }], error: null }, '2026-10-16')
    expect(late).toMatchObject({ tone: 'fail', state: 'Late', figure: '1/2 for session' })
    expect(late.detail).toContain('late: oi')
    const notDue = marketTile({ data: [ran, { dimension: 'oi', last_run_at: '2026-10-15T21:00:00Z', due_at: '2026-10-17T01:30:00Z', late: false }], error: null }, '2026-10-16', undefined, 'America/Chicago')
    expect(notDue).toMatchObject({ tone: 'info', state: 'Not due yet' })
    expect(notDue.detail).toContain('due 20:30')
    const noContract = marketTile({ data: [ran, { dimension: 'x', last_run_at: '2026-10-15T21:00:00Z', due_at: null, late: null }], error: null }, '2026-10-16')
    expect(noContract).toMatchObject({ tone: 'warn', state: 'Partly in' })
  })
  // TD-590, 2026-12-09: the same evening run before its feed is due again; by the UTC date it passed for the new session's.
  it('a run before the session closed does not count for it: not due yet until the deadline', () => {
    const feed = [{ dimension: 'oi', last_run_at: '2026-12-09T05:31:00Z', due_at: '2026-12-09T23:00:00Z', late: false }]
    expect(marketTile({ data: feed, error: null }, '2026-12-09', '2026-12-09T21:00:00+00:00', 'America/Chicago'))
      .toMatchObject({ tone: 'info', state: 'Not due yet', figure: '0/1 for session' })
    const ran = [{ ...feed[0], last_run_at: '2026-12-09T22:01:46Z' }]
    expect(marketTile({ data: ran, error: null }, '2026-12-09', '2026-12-09T21:00:00+00:00')).toMatchObject({ state: 'OK' })
  })
  // TD-590, 2026-12-09: a run of 23:31 Chicago on 12-08 is 12-09 in UTC; the tile took it for the 12-09 session's and
  // would have read OK had that session's own run never come.
  it('a feed the plugin calls late is late, though last night\'s run carries the session\'s UTC date', () => {
    const tile = marketTile({ data: [{ dimension: 'stock_daily', last_run_at: '2026-12-09T05:31:32Z', due_at: '2026-12-10T02:00:00Z', late: true }], error: null }, '2026-12-09')
    expect(tile).toMatchObject({ tone: 'fail', state: 'Late', figure: '0/1 for session' })
  })
  it('names the degraded plugin first', () => {
    const tile = pluginsTile([{ name: 'IB', reach: 'degraded', loading: false }, { name: 'Massive', reach: 'ok', loading: false }, { name: 'IB Flex', reach: 'ok', loading: false }])
    expect(tile).toMatchObject({ figure: 'IB degraded', state: 'Degraded', detail: 'Massive ok · IB Flex ok' })
  })
  it('reads the research batch and the backups', () => {
    expect(researchTile({ data: { verdict: 'healthy', job_name: 'trading_day', overdue: false, detail: '', schedules_total: 39, schedules_running: 39,
      last_run_status: 'SUCCESS', last_run_ended_at: '2026-10-16T02:50:00Z' }, error: null }, NOW)).toMatchObject({ tone: 'ok', figure: '39/39 schedules', detail: 'last run ok 17 h ago' }) // 2026-11-23 箭10: Dagster's SUCCESS reads through the engine's table
    expect(backupTile({ data: { fresh: true, signal: 'ok', detail: '', max_age_hours: 26, backup_count: 9, last_completed_at: '2026-10-16T04:27:00Z', generated_at: '' }, error: null }, NOW))
      .toMatchObject({ tone: 'ok', figure: '15 h ago' })
  })
  it('takes the oldest test copy against the thresholds', () => {
    const tile = copiesTile({ data: { cluster_id: '', reference_db: 'bifrost_prod', cache_hit: false, generated_at: '', fresh_threshold_days: 3, stale_threshold_days: 7,
      databases: [{ name: 'bifrost_prod', environment: 'prod', verdict: 'reference' }, { name: 'bifrost_dev', environment: 'dev', verdict: 'stale', lag_vs_prod_days: 13.2 },
        { name: 'bifrost_stg', environment: 'stg', verdict: 'stale', lag_vs_prod_days: 12.8 }] }, error: null })
    // 2026-11-23 (箭10): Stale is older than its declared freshness, the design system's fail (was warn); the city aligns.
    expect(tile).toMatchObject({ tone: 'fail', state: 'Stale', figure: '13 days', detail: 'dev and stg copies of PROD, oldest' })
    const partly = copiesTile({ data: { cluster_id: '', reference_db: 'bifrost_prod', cache_hit: false, generated_at: '', fresh_threshold_days: 3, stale_threshold_days: 7,
      databases: [{ name: 'bifrost_dev', environment: 'dev', verdict: 'fresh', lag_vs_prod_days: 0 }, { name: 'bifrost_stg', environment: 'stg', verdict: 'unknown' }] }, error: null })
    expect(partly).toMatchObject({ tone: 'unknown', state: 'Unknown', detail: 'stg not read' })
  })
  it('writes ages in minutes, hours, then days', () => {
    expect([ago(NOW - 30_000, NOW), ago(NOW - 5 * 60_000, NOW), ago(NOW - 15 * 3600_000, NOW), ago(NOW - 13 * 86_400_000, NOW), ago('', NOW)])
      .toEqual(['just now', '5 min ago', '15 h ago', '13 days ago', 'time unknown'])
  })
})

describe('the one count', () => {
  it('shows what is yours, nothing while loading or at zero, and "?" when a source could not be read', () => {
    expect(yoursNavBadge({ state: 'known', count: 2 })).toEqual({ text: '2', title: 'Yours: 2', tone: 'attention' })
    expect(yoursNavBadge({ state: 'known', count: 120 })?.text).toBe('99+')
    expect(yoursNavBadge({ state: 'known', count: 0 })).toBeUndefined()
    expect(yoursNavBadge({ state: 'loading' })).toBeUndefined()
    expect(yoursNavBadge({ state: 'unknown', reason: 'Alerts could not be read: 502' }))
      .toEqual({ text: '?', title: 'Yours: unknown — Alerts could not be read: 502', tone: 'unknown' })
  })
})

// Ledger items 8/9 (2026-12-01): the Owner view used a page table of alert names for severity and domain; it now reads
// the rule's severity label and the map's namespace ownership, and lists an alert whose rule has no severity.
describe('alert severity and owner come from the alert and the map', () => {
  const raw = (labels: Record<string, string>) => ({ labels, annotations: {}, state: 'firing', active_at: '2026-10-16T10:00:00Z', value: '1' })
  it('lists an alert without a severity label as unrated instead of guessing from its name', () => {
    const out = splitAlerts([raw({ alertname: 'TargetDown', job: 'x', namespace: 'apps' })], null, NOW)
    expect(out).toMatchObject({ unrated: 1, critical: 0, warning: 0, noise: 0, total: 1 })
    expect(out.worth[0]).toMatchObject({ tone: 'unknown', whose: 'The rule gives no severity label' })
  })
  it('names the domain that owns the namespace', () => {
    const groups = new Map([['market-data', ['bifrost-plugins']]])
    const out = splitAlerts([raw({ alertname: 'KubePodCrashLooping', severity: 'warning', namespace: 'bifrost-plugins', pod: 'p' })], null, NOW, groups)
    expect(out.worth[0]?.whose).toBe('market-data · no goal yet')
  })
})
