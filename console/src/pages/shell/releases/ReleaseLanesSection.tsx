import { useState, type CSSProperties } from 'react'
import { StatusChip, useLayoutProvided } from '@bifrost/ui'
import { LongIds } from '@/pages/shell/releases/LongIds'
import { shortenIds } from '@/pages/shell/releases/longIdModel'
import { Lamp } from '@/components/layout/consoleLayoutV0'
import { instantTitle, operatorInstant } from '@/lib/shell/operatorClock'
import { Panel } from '@/components/layout/consoleLayoutV0'
import type { ApprovalItem } from '@/api/approvals'
import type { DeliveryPipelineRunView, DeliveryPipelineView } from '@/api/deliveryTypes'
import type { ReleaseRecord, ReleaseRule, RunningImageCell } from '@/api/releases'
import { environmentRegistry, useEnvironmentRegistry } from '@/api/environmentRegistry'
import { formatPipelineRunStatus, isPipelineRunFailed, isPipelineRunRunning, isPipelineRunSucceeded } from '@/lib/delivery/pipelineRunAskPack'
import { RELEASE_RECORD_LIMIT, approvalHref, formatBuiltFrom, formatBuiltFromTitle, formatDuration, shortSha,
  type ReleaseWindowView, releaseWindowWord } from '@/pages/shell/releases/releaseView'


/** One read: `data` once answered, `error` once failed, neither while it is read. */
export type LaneRead<T> = { data?: T; error: string | null }

export type ReleaseLanesProps = {
  now: number
  hasToken: boolean
  window: ReleaseWindowView
  records: LaneRead<ReleaseRecord[]>
  /** config/release-rules.yaml as the platform loaded it (GET /api/v1/releases status.rule_list): the lines come from it. */
  rules: LaneRead<ReleaseRule[]>
  /** The release pipelines delivery/pipelines lists, with the repositories each clones. */
  pipelines: LaneRead<DeliveryPipelineView[]>
  /** By pipeline; a pipeline missing here was not read. */
  runs: Record<string, LaneRead<DeliveryPipelineRunView[]>>
  images: LaneRead<RunningImageCell[]>
  approvals: ApprovalItem[]
  /** One row a line that opens in place (a phone); by default from the layout's width tier. */
  narrow?: boolean
}

/**
 * One release line, read from release-rules.yaml (LAW-8, 2026-11-17: no hand-kept list): `deploy` maps each
 * environment the platform's registry names (GET /api/v1/environments) to the pipeline whose runs deploy it, `prefixes` the run-name rules of an environment (runs no pipeline label
 * finds), `builds` the image builds a pin or GitOps sync deploys later. A line with neither STG nor PROD shows live images.
 */
type Line = { id: string; deploy: Record<string, string>; prefixes: { env: string; prefix: string }[]; builds: string[] }

const isEnvironment = (env: string) => environmentRegistry().some(e => e.id === env)

/** The registry's environments, in its order, that some rule deploys: one column each. */
function laneEnvs(rules: ReleaseRule[]): string[] {
  return environmentRegistry().map(e => e.id).filter(env => rules.some(r => r.deploys && r.env === env))
}

function releaseLines(rules: ReleaseRule[]): Line[] {
  const lines: Line[] = []
  for (const rule of rules) {
    let line = lines.find(l => l.id === rule.lane)
    if (line == null) lines.push(line = { id: rule.lane, deploy: {}, prefixes: [], builds: [] })
    const pipeline = rule.match.pipeline ?? ''
    const env = isEnvironment(rule.env) ? rule.env : null
    if (rule.deploys && env != null) {
      if (pipeline !== '' && line.deploy[env] == null) line.deploy[env] = pipeline
      if ((rule.match.name_prefix ?? '') !== '') line.prefixes.push({ env, prefix: rule.match.name_prefix! })
    } else if (pipeline !== '' && !line.builds.includes(pipeline)) line.builds.push(pipeline)
  }
  return lines
}

const deploys = (line: Line) => Object.keys(line.deploy).length > 0
/** The pipelines whose results a line's cells show. */
const shown = (line: Line) => (deploys(line) ? Object.values(line.deploy) : line.builds)

/** explain: how the cell is read (not news about the line); it sits behind the cell's "?", not on its face. */
type Note = { text: string; title?: string; href?: string; explain?: boolean }
/** `at`: when what the cell shows finished, NaN when unknown. */
type Cell = { text: string; title?: string; notes: Note[]; mono?: boolean; at?: number }

const READING: Cell = { text: 'Reading…', notes: [] }
const unknown = (why: string): Cell => ({ text: 'Unknown', notes: [{ text: why }] })
const short = (repo: string) => repo.replace(/^bifrost-/, '')

/** Milliseconds, or NaN for a missing, unparsable or Go zero time. */
const time = (iso: string | undefined) => (iso == null || iso.startsWith('0001-') ? Number.NaN : Date.parse(iso))
const rank = (iso: string | undefined) => (Number.isFinite(time(iso)) ? time(iso) : -1)

function ago(iso: string | undefined, now: number): string | null {
  return Number.isFinite(time(iso)) ? `${formatDuration(now - time(iso))} ago` : null
}

const when = (iso: string | undefined, now: number) => (ago(iso, now) == null ? 'time unknown' : `${operatorInstant(iso)} · ${ago(iso, now)}`)
/** A note saying when: in the viewer's zone, the exact instant on hover. */
const whenNote = (iso: string | undefined, now: number): Note => ({ text: when(iso, now), title: instantTitle(iso) })

/** A revision names a commit only as a full SHA; a branch such as `main` moved since, so its commit is not recorded. */
const revisionText = (rev: string | undefined) => (rev == null || rev.trim() === '' ? 'revision not recorded'
  : /^[0-9a-f]{40}$/i.test(rev.trim()) ? shortSha(rev) : `${rev.trim()} (commit not recorded)`)

function recordCell(record: ReleaseRecord, now: number): Cell {
  const built = formatBuiltFrom(record)
  // `missing` holds clone tasks whose commit is unknown, and build tasks owing an image digest ("build-x (digest)").
  const digests = (record.missing ?? []).filter(m => m.endsWith(' (digest)')).map(m => m.replace(/ \(digest\)$/, ''))
  const commits = (record.missing ?? []).filter(m => !m.endsWith(' (digest)'))
  const lost = [...(commits.length > 0 ? [{ text: `commit not recorded: ${commits.join(', ')}` }] : []),
    ...(digests.length > 0 ? [{ text: `digest not recorded: ${digests.join(', ')}` }] : [])]
  return { mono: true, at: time(record.completed_at), text: built !== '—' ? built : revisionText(record.revision), title: `${record.run}\n${formatBuiltFromTitle(record)}`,
    notes: [whenNote(record.completed_at, now), ...lost] }
}

/** The repository a pipeline's `revision` parameter clones (delivery/pipelines revision_repo), short; undefined when unknown. */
const revOf = (p: ReleaseLanesProps, pipeline: string) => {
  const repo = p.pipelines.data?.find(x => x.name === pipeline)?.revision_repo
  return repo != null && repo !== '' ? short(repo) : undefined
}

/** A run's revision, named by the repository its `revision` parameter clones when there is one. */
const runRevision = (run: DeliveryPipelineRunView, rev?: string) => (rev != null ? `${rev} ${revisionText(run.revision)}` : revisionText(run.revision))

const runCell = (run: DeliveryPipelineRunView, now: number, rev?: string): Cell => ({ mono: true, at: time(run.completion_time),
  text: runRevision(run, rev), title: run.name, notes: [whenNote(run.completion_time, now)] })

/** Why a pipeline's run list is unread: the reason, null once read, undefined while the list or the pipelines are read. */
function unreadWhy(p: ReleaseLanesProps, pipeline: string): string | null | undefined {
  const list = p.runs[pipeline]
  if (list != null) return list.error ?? (list.data == null ? undefined : null)
  return p.pipelines.error != null ? `pipelines: ${p.pipelines.error}` : p.pipelines.data == null ? undefined : 'pipeline not listed'
}

/**
 * What a line last shipped: the newest matching release record against the newest successful run, the later by
 * completion time. Only run identity makes them one release (the record names the run): then the record's exact commits
 * show. A shared revision proves nothing (`main` moves; each repository is cloned on its own), so different runs each
 * show their own. Times that cannot be compared show the one whose time is known and name the other; never the older alone.
 */
function shipped(p: ReleaseLanesProps, pipeline: string, keep: (r: ReleaseRecord) => boolean): Cell | null {
  const rev = revOf(p, pipeline)
  const record = (p.records.data ?? []).filter(keep).sort((a, b) => rank(b.completed_at) - rank(a.completed_at))[0]
  const run = (p.runs[pipeline]?.data ?? []).filter(isPipelineRunSucceeded).sort((a, b) => rank(b.completion_time) - rank(a.completion_time))[0]
  // Records are written only for successful runs, every five minutes (releases.Service.Tick); an unread run list hides what came since.
  const unread = unreadWhy(p, pipeline)
  const stale = record != null && unread != null ? [{ text: `runs not read: ${unread}; a newer run may not be recorded yet` }] : []
  const pick = (): Cell | null => {
    if (record == null || run == null) return record != null ? recordCell(record, p.now) : run != null ? runCell(run, p.now, rev) : null
    const [fromRecord, fromRun] = [recordCell(record, p.now), runCell(run, p.now, rev)]
    const [recordAt, runAt] = [time(record.completed_at), time(run.completion_time)]
    if (record.run === run.name) {
      return rank(run.completion_time) > rank(record.completed_at) ? { ...fromRecord, at: runAt, notes: [...fromRun.notes, ...fromRecord.notes.slice(1)] } : fromRecord
    }
    if (Number.isFinite(recordAt) && Number.isFinite(runAt)) return runAt > recordAt ? fromRun : fromRecord
    const [shown, other] = Number.isFinite(runAt) ? [fromRun, fromRecord] : [fromRecord, fromRun]
    return { ...shown, notes: [...shown.notes, { text: `also ${other.text} · ${other.notes[0]?.text ?? 'time unknown'}; which is newer is unknown`, title: other.title }] }
  }
  const cell = pick()
  return cell == null ? null : { ...cell, notes: [...cell.notes, ...stale] }
}

function missing(p: ReleaseLanesProps, pipeline: string): Cell {
  const unread = unreadWhy(p, pipeline)
  const why = [p.records.error != null ? `release records: ${p.records.error}` : '', unread != null ? `${pipeline} runs not read (${unread})` : ''].filter(Boolean)
  if (why.length > 0) return unknown(why.join('; '))
  if (p.records.data == null || unread === undefined) return READING
  return { text: `None in the newest ${RELEASE_RECORD_LIMIT} records or the run list`, notes: [] }
}

/** Runs of this pipeline in flight, and pending requests to start it (#approvals?id=). */
function inFlight(pipeline: string | undefined, verb: string, p: ReleaseLanesProps): Note[] {
  const rev = revOf(p, pipeline ?? '')
  const running = (p.runs[pipeline ?? '']?.data ?? []).filter(isPipelineRunRunning)
    .map(run => ({ text: `${verb} ${runRevision(run, rev)} · started ${ago(run.start_time, p.now) ?? 'at an unrecorded time'}`, title: run.name }))
  const waiting = p.approvals.filter(a => a.action === 'start_pipeline_run' && a.params?.name === pipeline)
    .map(a => ({ text: 'Approval waiting ›', title: a.id, href: approvalHref(a.id) }))
  return [...running, ...waiting]
}

/** The last successful delivery. deliver-* roll out before they verify, so a later run that ended unsuccessfully may have rolled out. */
function deployCell(row: Line, env: string, p: ReleaseLanesProps): Cell {
  const pipeline = row.deploy[env]
  if (pipeline == null) return { text: `No ${env.toUpperCase()} for this line`, notes: [{ text: `release-rules.yaml has no deploying ${env} rule for ${row.id}`, explain: true }] }
  const cell = shipped(p, pipeline, r => r.deploys && r.lane === row.id && r.env === env) ?? missing(p, pipeline)
  const shownAt = cell.at ?? Number.NaN
  const ended = (r: DeliveryPipelineRunView) => r.completion_time ?? r.start_time
  const failed = (p.runs[pipeline]?.data ?? []).filter(isPipelineRunFailed).filter(r => !Number.isFinite(shownAt) || rank(ended(r)) > shownAt)
    .sort((a, b) => rank(ended(b)) - rank(ended(a)))[0]
  const risk = failed == null ? [] : [{ title: failed.name,
    text: `${Number.isFinite(shownAt) ? 'newer ' : ''}run ${failed.name} ${formatPipelineRunStatus(failed)} at ${when(ended(failed), p.now)} — it may have rolled out; what runs now is not confirmed` }]
  // Run-name rules (release-rules.yaml name_prefix) find runs this pipeline's run list does not hold.
  const prefixed = row.prefixes.filter(x => x.env === env).map(x => ({ explain: true, text: `runs named ${x.prefix}* are releases too but not in this run list: `
    + 'one shows here only once the recorder has recorded it, so one in flight or one that failed its checks after rolling out does not' }))
  return { ...cell, notes: [...cell.notes, ...risk, ...inFlight(pipeline, 'Delivering', p), ...prefixed] }
}

/** Lines without a deploying pipeline: the live images (running-images), and under the last column each image build's last success. */
function imageCell(row: Line, env: string, last: boolean, p: ReleaseLanesProps): Cell {
  const live = p.images.data?.find(c => c.lane === row.id && c.env === env)
  const cell = p.images.error != null ? unknown(`running-images: ${p.images.error}`) : p.images.data == null ? READING
    : live == null ? unknown(`running-images has no ${env} cell for ${row.id}`)
    : live.absent === true ? { text: `No ${env.toUpperCase()} for this line`, notes: [{ text: `running-images: ${live.text}`, explain: true }] }
    : { mono: true, text: live.text, title: live.title, notes: [{ text: 'image in the Deployment spec; rollout state not read', explain: true }] }
  if (!last) return cell
  const built = row.builds.flatMap(build => {
    const last = shipped(p, build, r => r.pipeline === build)
    return [...(last == null ? [] : [{ text: `last ${short(build)} ${last.text} · ${last.notes.map(n => n.text).join('; ')}`, title: last.title }]),
      ...inFlight(build, 'Building', p)]
  })
  return { ...cell, notes: [...cell.notes, ...built] }
}

/** The repositories a line's pipelines clone (delivery/pipelines repos), or why they are not known. */
function lineRepos(row: Line, p: ReleaseLanesProps): string {
  if (p.pipelines.error != null) return `repositories unknown: pipelines: ${p.pipelines.error}`
  if (p.pipelines.data == null) return 'repositories: reading…'
  const listed = shown(row).map(name => p.pipelines.data!.find(x => x.name === name)).filter((x): x is DeliveryPipelineView => x != null)
  const repos = [...new Set(listed.flatMap(x => x.repos ?? []))]
  if (listed.length === 0) return `repositories unknown: ${shown(row).join(', ') || 'no pipeline'} not listed`
  return repos.length === 0 ? 'repositories unknown: its pipelines name no clone' : repos.map(short).join(' · ')
}

/** A cell's versions one repository a line: "a 1.2 · b 3.4" reads as a list, not a sentence. */
const versionLines = (cell: Cell): string[] => (cell.mono ? cell.text.split(' · ') : [cell.text])

/** A "?" that opens how a reading is read: explanation stays out of the line until asked for. */
function WhyMark({ label, notes }: { label: string; notes: readonly { text: string; title?: string }[] }) {
  return <details className="group/why relative">
    {/* The summary is the touch target (44px on a phone); the round mark inside it stays 20px. */}
    <summary aria-label={`${label}: how this is read`} className="inline-flex min-w-5 cursor-pointer list-none items-center justify-center [&::-webkit-details-marker]:hidden">
      <span aria-hidden className="inline-flex size-5 items-center justify-center rounded-full border border-[var(--card-border)] text-xs text-muted-foreground">?</span>
    </summary>
    <div className="mt-1 text-xs text-muted-foreground">{notes.map(n => <p key={n.text} className="m-0" title={n.title}>{n.text}</p>)}</div>
  </details>
}

function LaneCell({ label, cell }: { label: string; cell: Cell }) {
  const news = cell.notes.filter(n => !n.explain)
  const explain = cell.notes.filter(n => n.explain)
  return <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
    <div className="flex items-center gap-2">
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      {explain.length > 0 && <WhyMark label={label} notes={explain} />}
    </div>
    <div className={cell.mono ? 'font-mono-tabular' : ''} title={cell.title}>
      {versionLines(cell).map(line => <div key={line}><LongIds text={line} /></div>)}
    </div>
    {news.map(note => <div key={`${note.text}/${note.title ?? ''}`} className="text-xs text-muted-foreground" title={note.title}>
      {note.href != null ? <a href={note.href} aria-label={`${label}: approval waiting ${note.title ?? ''}`}>{note.text}</a> : note.text}
    </div>)}
  </div>
}

/** The line's runs, newest first: its run records, opened in place (Console has no page per run). */
function laneRunsOf(row: Line, p: ReleaseLanesProps) {
  return [...Object.values(row.deploy), ...row.builds].flatMap(name => p.runs[name]?.data ?? [])
    .sort((a, b) => (b.start_time ?? '').localeCompare(a.start_time ?? '')).slice(0, 6)
}

function LaneRunList({ row, p, runs, id, hidden }: { row: Line; p: ReleaseLanesProps; runs: DeliveryPipelineRunView[]; id?: string; hidden?: boolean }) {
  return <ul id={id} hidden={hidden} aria-label={`${row.id} runs`} className={`col-span-full m-0 list-none flex-col gap-1 p-0 pb-2 text-xs font-mono-tabular [overflow-wrap:anywhere] ${hidden ? 'hidden' : 'flex'}`}>
    {runs.length === 0 ? <li>No run read.</li> : runs.map(run => <li key={run.name}>
      {`${run.name} · ${formatPipelineRunStatus(run)} · started ${ago(run.start_time, p.now) ?? 'at an unrecorded time'} · ${runRevision(run, revOf(p, run.pipeline))}`}
    </li>)}
  </ul>
}

/** The line's runs, newest first: its run records, opened in place (Console has no page per run). */
function LaneRuns({ row, p }: { row: Line; p: ReleaseLanesProps }) {
  const runs = laneRunsOf(row, p)
  return <details className="group/runs col-span-full text-xs">
    <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-muted-foreground [&::-webkit-details-marker]:hidden">
      <span aria-hidden className="inline-block w-3 transition-transform group-open/runs:rotate-90">▸</span>{`${row.id} runs · ${runs.length}`}
    </summary>
    <LaneRunList row={row} p={p} runs={runs} />
  </details>
}

/**
 * A line on a desk: its name, repositories and the runs toggle in the first column, a cell an environment beside; the
 * run list opens under the whole row.
 */
function DeskLine({ line, envs, p, row }: { line: Line; envs: string[]; p: ReleaseLanesProps; row: string }) {
  const [open, setOpen] = useState(false)
  const runs = laneRunsOf(line, p)
  const listId = `release-lane-runs-${line.id}`
  return <li data-lane={line.id}
    className={`grid gap-x-4 gap-y-2 ${row} @3xl:grid-cols-[minmax(0,9rem)_repeat(var(--lane-envs,1),minmax(0,1fr))]`} style={{ '--lane-envs': Math.max(1, envs.length) } as CSSProperties}>
    <div className="min-w-0">
      <strong className="text-[13px]">{line.id}</strong>
      <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{lineRepos(line, p)}</div>
      <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(o => !o)}
        className="flex min-h-10 items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
        <span aria-hidden className={`inline-block w-3 transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>{`${line.id} runs · ${runs.length}`}
      </button>
    </div>
    {lineCells(line, envs, p).map(c => <LaneCell key={c.env} label={c.label} cell={c.cell} />)}
    <LaneRunList row={line} p={p} runs={runs} id={listId} hidden={!open} />
  </li>
}

/** Release pipelines no rule names: their runs are never recorded, so which line and environment they ship is unknown. */
function Unruled({ lines, p }: { lines: Line[]; p: ReleaseLanesProps }) {
  const named = new Set(lines.flatMap(l => [...Object.values(l.deploy), ...l.builds]))
  const rest = (p.pipelines.data ?? []).map(x => x.name).filter(name => !named.has(name)).sort()
  if (rest.length === 0) return null
  return <li data-lane="no-rule" className="border-t border-[var(--table-rule)] py-3 text-sm">
    <strong className="text-[13px]">No release rule</strong>
    <div className="text-xs text-muted-foreground">release-rules.yaml names no rule for these pipelines: their runs are not recorded as releases, and their line and environment are unknown.</div>
    <ul className="m-0 list-none p-0 text-xs font-mono-tabular [overflow-wrap:anywhere]">
      {rest.map(name => {
        const last = shipped(p, name, () => false)
        return <li key={name}>{`${name} · ${last == null ? (unreadWhy(p, name) != null ? `runs not read (${unreadWhy(p, name)})` : 'no successful run read') : `last success ${last.text} · ${last.notes[0]?.text ?? ''}`}`}</li>
      })}
    </ul>
  </li>
}

/** A cell in the four words: not read is unknown; a newer run that ended badly after the shown one is degraded. */
function cellHealth(cell: Cell): 'ok' | 'degraded' | 'unknown' {
  if (cell.text === 'Unknown' || cell.text === READING.text) return 'unknown'
  return cell.notes.some(n => n.text.includes('it may have rolled out')) ? 'degraded' : 'ok'
}

/** A line's cells, one an environment, as the desk and the phone both draw them. */
function lineCells(line: Line, envs: string[], p: ReleaseLanesProps): { env: string; label: string; cell: Cell }[] {
  return envs.map((env, i) => deploys(line)
    ? { env, label: `${env.toUpperCase()} · last successful delivery`, cell: deployCell(line, env, p) }
    : { env, label: `${env.toUpperCase()} · image in Deployment spec`, cell: imageCell(line, env, i === envs.length - 1, p) })
}

/** A line on a phone: one 44px row (name, each environment's state in short, ›) that opens in place to the full cells. */
function PhoneLine({ line, envs, p, row }: { line: Line; envs: string[]; p: ReleaseLanesProps; row: string }) {
  const cells = lineCells(line, envs, p)
  const health = cells.some(c => cellHealth(c.cell) === 'degraded') ? 'degraded' : cells.some(c => cellHealth(c.cell) === 'unknown') ? 'unknown' : 'ok'
  // A degraded line opens by itself, also when the read that shows it arrives later; a tap keeps the reader's choice.
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? health === 'degraded'
  const bodyId = `release-lane-${line.id}`
  return <li data-lane={line.id} data-open={open ? 'yes' : 'no'} className={row}>
    <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setChoice(!open)}
      className="flex min-h-11 w-full min-w-0 items-center gap-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
      <Lamp health={health} size="sm" label={health} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
        <strong className="text-[13px] [overflow-wrap:anywhere]">{line.id}</strong>
        {/* One line an environment, wrapped, never cut: what the line last delivered there. */}
        {cells.map(c => <span key={c.env} data-lane-env={c.env} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <span className="font-semibold">{c.env.toUpperCase()}</span>{` ${shortenIds(c.cell.text)}`}
        </span>)}
      </span>
      <span aria-hidden className={`flex-none text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
    </button>
    {open && <div id={bodyId} className="flex min-w-0 flex-col gap-2 pb-1">
      <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{lineRepos(line, p)}</div>
      {cells.map(c => <LaneCell key={c.env} label={c.label} cell={c.cell} />)}
      <LaneRuns row={line} p={p} />
    </div>}
  </li>
}

/**
 * The release lanes as the body of the page's "Release lanes" section: what the lanes say, the one release window every
 * repository shares (said here once), then one row a line (its repositories, then a cell an environment).
 */
export function ReleaseLanesSection(p: ReleaseLanesProps) {
  const w = p.window
  const registry = useEnvironmentRegistry()
  const lines = p.rules.data == null || registry.length === 0 ? [] : releaseLines(p.rules.data)
  const envs = p.rules.data == null ? [] : laneEnvs(p.rules.data)
  const word = releaseWindowWord(w.state)
  const row = 'border-t border-[var(--table-rule)] py-3 text-sm'
  const layout = useLayoutProvided()
  const narrow = p.narrow ?? layout?.w === 'compact'
  return <Panel className="@container">
    <p className="m-0 text-xs text-muted-foreground">Each release line: the last successful delivery to each environment (what runs now is not confirmed), and the one release window every repository shares.</p>
    <div data-testid="release-lanes-window" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <StatusChip status={word} title={w.state}>{word === 'info' ? 'held' : word}</StatusChip>
      {/* Without a viewer token the page's answer says so once; here the window is only "not read". */}
      {w.state === 'no-token' ? <span className="text-xs text-muted-foreground">not read</span> : <>
        {w.text.toLowerCase() !== word && <span className="font-medium">{w.text}</span>}
        {w.detail !== '' && <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{w.detail}</span>}
      </>}
      {w.state === 'held' && <WhyMark label="Release window" notes={[{ text: 'Blocks releases in every repository until it is released or expires.' }]} />}
    </div>
    <ul aria-label="Release lanes: last successful delivery per environment" className="m-0 list-none p-0">
      {p.rules.data == null && <li data-lane="unread" className={row}>
        {p.rules.error != null ? `Unknown: the release lines come from release-rules.yaml, which was not read (${p.rules.error})` : 'Reading…'}</li>}
      {p.rules.data != null && registry.length === 0 && <li data-lane="unread" className={row}>
        Unknown: which environments a rule deploys is read from the environment registry (GET /api/v1/environments), not read yet.</li>}
      {p.rules.data?.length === 0 && <li data-lane="none" className={row}>release-rules.yaml has no rules: no release line.</li>}
      {narrow && lines.map(line => <PhoneLine key={line.id} line={line} envs={envs} p={p} row="border-t border-[var(--table-rule)] py-1 text-sm" />)}
      {!narrow && lines.map(line => <DeskLine key={line.id} line={line} envs={envs} p={p} row={row} />)}
      {p.rules.data != null && registry.length > 0 && <Unruled lines={lines} p={p} />}
    </ul>
  </Panel>
}
