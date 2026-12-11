import type { Block } from '@bifrost/ui/city/cards'
import { instantTitle, operatorInstant } from '@/lib/shell/operatorClock'
import type { ApprovalItem } from '@/api/approvals'
import { heldWords } from '@/lib/delivery/releaseWindowWords'
import type { DeliveryPipelineRunView, GitOpsApplicationView, ReleaseWindowResponse } from '@/api/deliveryTypes'
import type { ReleaseRecord, ReleaseRule, RunningImageCell } from '@/api/releases'
import {
  formatPipelineRunStatus,
  isPipelineRunFailed,
  isPipelineRunRunning,
  isPipelineRunSucceeded,
} from '@/lib/delivery/pipelineRunAskPack'

/** Catalog id for Argo rollback. PROD application names classify as C on create. */
export const RELEASE_ROLLBACK_ACTION = 'gitops_rollback_app'

export const REQUEST_ROLLBACK_LABEL = 'Request rollback'

export const RELEASE_RECORD_LIMIT = 40

/**
 * The rows of the version table: every line the release rules name (config/release-rules.yaml, as the platform
 * loaded it), then any other line the running-images read reports, in the order first seen. A line added to the
 * rules shows up here without a change to the console.
 */
export function versionLanes(rules: readonly ReleaseRule[] | undefined, cells: readonly RunningImageCell[] | undefined): string[] {
  const out: string[] = []
  for (const lane of [...(rules ?? []).map(r => r.lane), ...(cells ?? []).map(c => c.lane)]) if (lane && !out.includes(lane)) out.push(lane)
  return out
}

export type VersionCell = {
  text: string
  title: string
}

export type AttentionRun = {
  pipeline: string
  name: string
  status: string
  kind: 'running' | 'failed'
  /** In the viewer's zone ("Dec 2, 1:12 PM CST"); the exact instant is `startedAt`. */
  started: string
  startedAt?: string
  revision: string
}

export function rollbackReason(appName: string): string {
  return `Roll back Argo CD application ${appName} to the previous revision`
}

export function rollbackUndo(): string {
  return 'Sync the application forward to its target revision'
}

/**
 * The pipelines whose runs are releases: those the release rules name by pipeline (rules matched by run-name prefix
 * are inline runs with no pipeline of their own). Null while the rules are not read: which pipelines count is unknown.
 */
export function releasePipelines(rules: readonly ReleaseRule[] | undefined): Set<string> | null {
  if (rules == null) return null
  return new Set(rules.map(r => r.match.pipeline ?? '').filter(name => name !== ''))
}

/** A recorded instant on the operator's clock ("Dec 2, 13:12 CST"), or "—"; kept for the pages that call it by this name. */
export function formatInstant(iso: string | undefined): string {
  return operatorInstant(iso)
}

export function shortSha(value: string | undefined): string {
  const v = value?.trim() ?? ''
  if (v === '') return ''
  if (v.length <= 12) return v
  return v.slice(0, 7)
}

function shortRepo(repo: string): string {
  return repo.replace(/^bifrost-/, '')
}

export function formatBuiltFrom(record: ReleaseRecord): string {
  const parts = Object.entries(record.repos ?? {})
    .filter(([, build]) => (build?.sha ?? '') !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([repo, build]) => `${shortRepo(repo)} ${shortSha(build.sha)}`)
  return parts.length > 0 ? parts.join(' · ') : '—'
}

export function formatBuiltFromTitle(record: ReleaseRecord): string {
  return Object.entries(record.repos ?? {})
    .filter(([, build]) => (build?.sha ?? '') !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([repo, build]) => `${repo} ${build.sha}`)
    .join('\n')
}

function formatReleaseVersion(record: ReleaseRecord): string {
  const tag = record.tag?.trim() ?? ''
  const built = formatBuiltFrom(record)
  const hasBuilt = built !== '—'
  if (tag !== '' && hasBuilt) return `${tag} · ${built}`
  if (tag !== '') return tag
  if (hasBuilt) return built
  const rev = shortSha(record.revision)
  return rev
}

function newestDeploy(records: ReleaseRecord[], lane: string, env: string): ReleaseRecord | undefined {
  const wantLane = lane.toLowerCase()
  const wantEnv = env.toLowerCase()
  return records
    .filter(r => r.deploys && r.lane.toLowerCase() === wantLane && r.env.toLowerCase() === wantEnv)
    .sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at))[0]
}

export function versionCell(input: {
  records: ReleaseRecord[]
  lane: string
  env: 'stg' | 'prod'
  runningImages?: RunningImageCell[]
}): VersionCell {
  // The live image or operator-plane version, where the running-images read reports this line and environment.
  const cell = input.runningImages?.find(item => item.lane === input.lane && item.env === input.env)
  if (cell != null && cell.text !== '') return { text: cell.text, title: cell.title ?? '' }
  const record = newestDeploy(input.records, input.lane, input.env)
  if (record != null) {
    const text = formatReleaseVersion(record)
    if (text !== '') {
      const built = formatBuiltFromTitle(record)
      const title = [record.run, record.tag?.trim() ?? '', built].filter(part => part !== '').join('\n')
      return { text, title }
    }
  }
  // No hand-kept lane → namespace map to fall back on (LAW-8, 2026-11-17): without a record the version is unknown.
  return { text: 'Unknown', title: `No deploying release record for ${input.lane} ${input.env} in the newest ${RELEASE_RECORD_LIMIT} records` }
}

/**
 * The PROD applications a rollback is offered for: those the platform marks prod (GET /api/v1/gitops/apps, prod).
 * Nothing here judges a name; an application without the mark is not offered a button (see unmarkedApps).
 */
export function prodRollbackApps(apps: GitOpsApplicationView[]): GitOpsApplicationView[] {
  return apps
    .filter(app => app.prod === true)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The applications the platform did not mark either way (an older platform gives no prod field). */
export function unmarkedApps(apps: GitOpsApplicationView[]): GitOpsApplicationView[] {
  return apps.filter(app => typeof app.prod !== 'boolean').sort((a, b) => a.name.localeCompare(b.name))
}

export type SupersededRun = AttentionRun & {
  /** The later successful run of the same pipeline. */
  supersededBy: string
}

export type ReleaseRunSplit = {
  /** Running runs, then failed runs no later success has covered. */
  inProgress: AttentionRun[]
  /** Failed runs a later success of the same pipeline covered. History only. */
  superseded: SupersededRun[]
}

function instantMs(iso: string | undefined): number {
  if (iso == null || iso === '' || iso.startsWith('0001-')) return Number.NaN
  return Date.parse(iso)
}

function newestFirst(a: AttentionRun, b: AttentionRun): number {
  if (a.started === b.started) return a.name.localeCompare(b.name)
  return a.started < b.started ? 1 : -1
}

/**
 * A failed run moves to history once a later run of the same pipeline
 * succeeded. Each release pipeline ships to one environment
 * (release-rules.yaml), so the pipeline name is the pipeline-and-environment
 * key. Successes come from the run list and from release records, which
 * outlive the CI system's run retention.
 */
export function splitReleaseRuns(
  groups: Array<{ pipeline: string; runs: DeliveryPipelineRunView[] }>,
  records: ReleaseRecord[] = [],
): ReleaseRunSplit {
  const inProgress: AttentionRun[] = []
  const superseded: SupersededRun[] = []
  for (const group of groups) {
    const successes = [
      ...group.runs
        .filter(isPipelineRunSucceeded)
        .map(run => ({ name: run.name, at: instantMs(run.start_time) })),
      ...records
        .filter(record => record.pipeline === group.pipeline)
        .map(record => ({ name: record.run, at: instantMs(record.started_at) })),
    ]
      .filter(success => Number.isFinite(success.at))
      .sort((a, b) => a.at - b.at)

    for (const run of group.runs) {
      let kind: AttentionRun['kind'] | null = null
      if (isPipelineRunRunning(run)) kind = 'running'
      else if (isPipelineRunFailed(run)) kind = 'failed'
      if (kind == null) continue
      const row: AttentionRun = {
        pipeline: group.pipeline,
        name: run.name,
        status: formatPipelineRunStatus(run),
        kind,
        started: operatorInstant(run.start_time),
        startedAt: instantTitle(run.start_time),
        revision: run.revision?.trim() || '—',
      }
      const startedAt = instantMs(run.start_time)
      const later =
        kind === 'failed' && Number.isFinite(startedAt)
          ? successes.find(success => success.at > startedAt && success.name !== run.name)
          : undefined
      if (later != null) superseded.push({ ...row, supersededBy: later.name })
      else inProgress.push(row)
    }
  }
  inProgress.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'running' ? -1 : 1
    return newestFirst(a, b)
  })
  superseded.sort(newestFirst)
  return { inProgress, superseded }
}

/** Compact elapsed time: `45m`, `3h`, `2d 4h`. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const totalMin = Math.floor(ms / 60_000)
  if (totalMin < 60) return `${totalMin}m`
  const hours = Math.floor(totalMin / 60)
  if (hours < 48) return `${hours}h`
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return rest === 0 ? `${days}d` : `${days}d ${rest}h`
}

export type ReleaseWindowView = {
  state: 'no-token' | 'loading' | 'error' | 'free' | 'held'
  text: string
  detail: string
}

export const RELEASE_WINDOW_FREE = 'Release window free'

export const NO_VIEWER_TOKEN = 'This device has no viewer token'

export function releaseWindowView(input: {
  hasToken: boolean
  isLoading: boolean
  error: string | null
  data: ReleaseWindowResponse | undefined
  now?: number
}): ReleaseWindowView {
  if (!input.hasToken) return { state: 'no-token', text: 'Unknown', detail: NO_VIEWER_TOKEN }
  if (input.error != null) return { state: 'error', text: 'Unknown', detail: input.error }
  if (input.isLoading || input.data == null) return { state: 'loading', text: 'Loading…', detail: '' }
  const held = input.data.window
  if (!input.data.open || held == null) return { state: 'free', text: RELEASE_WINDOW_FREE, detail: '' }
  const now = input.now ?? Date.now()
  // The headline says what is releasing and the time left; the holder (often a run name) is the detail.
  const parts = [
    `held by ${held.who}`,
    held.what.trim() !== '' ? held.what : '',
    held.env.trim() !== '' ? held.env : '',
    `held ${formatDuration(now - instantMs(held.started_at))}`,
    held.reason?.trim() ?? '',
  ].filter(part => part !== '')
  return { state: 'held', text: heldWords(held, now), detail: parts.join(' · ') }
}

/** Pending release requests (actions the delivery domain owns, per the actions catalogue), longest waiting first. A drill is none: it ships nothing and waits for no one (review 480 B1). */
export function pendingReleaseApprovals(items: ApprovalItem[], domains: ReadonlyMap<string, string> | null): ApprovalItem[] {
  return items
    .filter(item => item.status === 'pending' && item.drill !== true && domains?.get(item.action) === 'delivery')
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
}

function paramText(params: Record<string, unknown>, key: string): string {
  const value = params[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** What the request ships: pipeline or application, revision, tag. */
export function approvalSubject(item: ApprovalItem): string {
  const params = item.params ?? {}
  const revision = paramText(params, 'revision')
  const parts = [
    paramText(params, 'name'),
    revision === '' ? '' : shortSha(revision) || revision,
    paramText(params, 'tag'),
  ].filter(part => part !== '')
  return parts.length > 0 ? parts.join(' · ') : '—'
}

export function approvalHref(id: string): string {
  return `#approvals?id=${encodeURIComponent(id)}`
}

/** The release window in the engine's seven words: held is a release under way (info), free is ok, else unknown. */
export function releaseWindowWord(state: string): 'info' | 'ok' | 'unknown' {
  return state === 'held' ? 'info' : state === 'free' ? 'ok' : 'unknown'
}

function agoText(iso: string, now: number): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return 'at an unknown time'
  const min = Math.max(0, Math.round((now - t) / 60_000))
  if (min < 60) return `${min}m ago`
  const h = Math.round(min / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

export type ReleasesVerdict = { word: 'ok' | 'warn' | 'fail' | 'info' | 'unknown'; sentence: string }

/**
 * Releases' one-line verdict (every page leads with its verdict, one sentence with its numbers, from
 * the same reads the page shows): a failed delivery is fail, a release waiting for approval warn, the window held
 * info (a release under way), otherwise ok; the window or the records not read make it unknown, saying which.
 */
export function releasesVerdict(input: {
  window: ReleaseWindowView
  records: readonly ReleaseRecord[] | undefined
  recordsError: string | null
  runs: readonly AttentionRun[]
  pending: number
  now: number
}): ReleasesVerdict {
  const failed = input.runs.filter(r => r.kind === 'failed').length
  const prod = input.records?.find(r => r.env === 'prod' && r.deploys)
  const windowPart = input.window.state === 'free' ? 'window free' : input.window.state === 'held' ? 'window held' : input.window.state === 'loading' ? 'window …' : 'window not read'
  const prodPart = input.recordsError != null || input.records == null ? 'last PROD not read' : prod ? `last PROD ${agoText(prod.completed_at, input.now)}` : `no PROD in the newest ${RELEASE_RECORD_LIMIT} records`
  const extra = [failed > 0 ? `${failed} failed` : '', input.pending > 0 ? `${input.pending} waiting for approval` : ''].filter(Boolean)
  const word: ReleasesVerdict['word'] = failed > 0 ? 'fail'
    : input.pending > 0 ? 'warn'
    : input.window.state === 'no-token' || input.window.state === 'error' || input.recordsError != null ? 'unknown'
    : input.window.state === 'held' ? 'info'
    : input.window.state === 'free' ? 'ok' : 'unknown'
  // The sentence names the page's status word (VERDICT_STATUS), never the internal `info`.
  return { word, sentence: [`Releases ${VERDICT_STATUS[word]}`, windowPart, prodPart, ...extra].join(' · ') }
}

/**
 * Recent releases as one Ledger table (Ledger line, 2026-11-23: the newest RELEASE_RECORD_LIMIT records were drawn
 * whole with no filter; now filtered and sorted, 50 a page). Same columns as the dense table; a deploying run's kind is
 * info, a build plain.
 */
export function releaseLedgerTable(records: ReleaseRecord[]): Extract<Block, { kind: 'table' }> {
  return {
    kind: 'table',
    head: ['Lane', 'Env', 'Kind', 'Finished', 'Run', 'Tag', 'Built from'].map(label => ({ label })),
    rows: records.map(record => ({
      key: record.run,
      cells: [
        record.lane,
        record.deploys ? record.env.toUpperCase() : record.env,
        record.deploys ? { text: 'deploy', tone: 'info' as const } : 'build',
        // Shown on the operator's clock; the Ledger sorts the column by the ISO time behind it.
        { text: operatorInstant(record.completed_at), title: instantTitle(record.completed_at), sort: record.completed_at ?? '' },
        record.run,
        record.tag?.trim() || '—',
        { text: formatBuiltFrom(record), title: formatBuiltFromTitle(record) },
      ],
    })),
    empty: 'No release records.',
  }
}

/** History reads up to this many records (PROD keeps 1673, 1.1 MB, 2026-11-23; the table says when the read stops here). */
export const HISTORY_LIMIT = 1000

/**
 * What the History table holds, said plainly so nobody takes a cut list for the whole: all the platform keeps, or the
 * newest HISTORY_LIMIT when the read filled it (there may be more), or the page's newest 40 while the full read is
 * on its way or failed (and why).
 */
export function historyScope(p: { shown: number; full: boolean; reading: boolean; error: string | null }): string {
  if (p.full) return p.shown >= HISTORY_LIMIT
    ? `The newest ${HISTORY_LIMIT} release records; the platform may keep more (the read stops at ${HISTORY_LIMIT})`
    : `All ${p.shown} release records the platform keeps`
  if (p.error) return `Showing the newest ${p.shown} only: the full history could not be read (${p.error})`
  return p.reading ? `Showing the newest ${p.shown} · reading the full history…` : `Showing the newest ${p.shown} · open History to read all`
}

/** The four status words (layout rules v0) for the verdict's words: a held window is a release under way, not a fault. */
export const VERDICT_STATUS = { ok: 'ok', warn: 'degraded', fail: 'failing', info: 'ok', unknown: 'unknown' } as const

export type ReleasesAnswer = {
  status: (typeof VERDICT_STATUS)[ReleasesVerdict['word']]
  /** One sentence for the page's heading. */
  answer: string
  /** Every failed run and every waiting request, one cause each; failing and degraded, so never folded. */
  causes: { key: string; status: 'failing' | 'degraded'; text: string; href?: string }[]
}

/**
 * The page's answer from the same reads as the verdict: its headline names what is wrong first (failed runs, then
 * requests waiting), else what is happening (the window held), else that nothing is; the verdict's sentence stays the
 * reason line, and each failed run and waiting request is one cause.
 */
export function releasesAnswer(verdict: ReleasesVerdict, runs: readonly AttentionRun[], pending: readonly ApprovalItem[], window: ReleaseWindowView): ReleasesAnswer {
  const failed = runs.filter(r => r.kind === 'failed')
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const answer = failed.length > 0 ? `${plural(failed.length, 'release run failed', 'release runs failed')} with no later success`
    : pending.length > 0 ? `${plural(pending.length, 'release request waits', 'release requests wait')} for approval`
      : window.state === 'held' ? window.text
        : verdict.word === 'ok' ? 'No release run failed and the release window is free'
          : 'What is releasing is not fully read'
  return {
    status: VERDICT_STATUS[verdict.word],
    answer,
    causes: [
      ...failed.map(r => ({ key: `run:${r.pipeline}/${r.name}`, status: 'failing' as const, text: `${r.pipeline} · ${r.name} ${r.status} · started ${r.started} · ${shortSha(r.revision) || r.revision || 'revision not recorded'}` })),
      ...pending.map(a => ({ key: `approval:${a.id}`, status: 'degraded' as const, text: `Waiting for approval: ${a.action} ${approvalSubject(a)}`, href: approvalHref(a.id) })),
    ],
  }
}
