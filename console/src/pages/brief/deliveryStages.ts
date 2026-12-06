import type { Read } from './briefCells'
import { commitsByWork, type Lineage, type LineageCommit, LINEAGE_PATH } from './liveActivity'
import type { LedgerEntry } from './lineBlocks'
import { type CommitEvidence, NOTE_NO_RELEASE, NOTE_STEP_NOT_READ } from './stuckStage'

/*
 * How far a plan's work got through the release stages, and when each commit passed them (LANE-FACE2-STAGES).
 *
 * Stages: of the items that have commits, how many have every commit on main; of those whose commits release, how many
 * have every one of those on STG and on PROD. Read from the ledger's evidence on each item (where the lineage sees each
 * commit: not on main, on main, on PROD, applied, or on main with no release step); STG from the lineage's reached[]
 * (two days) where a commit is not yet on PROD. An item is at a stage only when all of its commits are: one commit left
 * behind holds the whole item back, and says so. What the counts leave out is said apart, never folded in: items whose
 * commits release nothing (governance files of bifrost-trade-infra: main is their end), items with no commit that are
 * measured by the line's word, items not started, items with a commit whose release step was not read.
 *
 * Rhythm: each item with a commit in the lineage's window is a row on one clock; each commit a run from its own time
 * (the lineage serves no time of reaching main) to when it reached STG and PROD.
 */

export type StageCount = { items: number; of: number; commits: number; commitsOf: number; short: string[] }
export type PlanStages = {
  main: StageCount
  stg: StageCount & { lineageRead: boolean }
  prod: StageCount
  /** Items whose commits release nothing, items measured with no commit, items not started: ids each. */
  noRelease: string[]
  /** Items with a commit not on PROD whose release step the ledger could not read: whether STG and PROD apply to it is
   *  unknown, so it is in neither count (counting it short would read a failed read as work not shipped). */
  stepNotRead: string[]
  noCommit: string[]
  notStarted: string[]
  /** Done items the ledger serves fewer of than it counts: the stages count only those served. */
  doneCut: { served: number; total: number } | null
}

export type RhythmRun = { main: number; stg: number | null; prod: number | null; title: string }
export type PlanRhythmRow = { id: string; title: string; state: 'done' | 'progress' | 'waiting' | 'overdue' | 'idle'; runs: RhythmRun[]; quiet: string | null; toProd: number; offMain: number }
export type PlanRhythm = {
  from: number
  to: number
  rows: PlanRhythmRow[]
  /** Commits on PROD in the window, the releases that carried them, and the median minutes from commit to PROD. */
  commits: number
  releases: number
  medianMinutes: number | null
  reason: string | null
}

const isCommit = (e: CommitEvidence) => e.kind === 'commit'
const onProd = (e: CommitEvidence) => e.note === 'on PROD' || (e.note ?? '').startsWith('applied')
const shaOf = (ref: string) => ref.slice(ref.indexOf('@') + 1)
const sameSha = (a: string, b: string) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a))
const short = (id: string) => id.slice(id.lastIndexOf('/') + 1)

/** The commits that count for an item: its evidence, less those it marks replaced or abandoned. */
function commitsOf(e: LedgerEntry): CommitEvidence[] {
  const gone = new Set(e.superseded ?? [])
  return (e.evidence ?? []).filter(c => isCommit(c) && !gone.has(c.ref))
}

/** The lineage's commits by sha, for when a commit reached STG. */
function reachedIndex(lineage: Read<Lineage> | undefined): LineageCommit[] | null {
  if (!lineage?.ok) return null
  return lineage.data.threads.flatMap(t => (t.repos ?? []).flatMap(r => r.commits ?? []))
}

/** One item's commits through main, STG and PROD: [reached, of] each. STG and PROD are null when its commits release
 *  nothing, when a release step was not read (whether they apply is unknown), or (STG) when the lineage was not read. */
export type ItemReach = { main: [number, number]; stg: [number, number] | null; prod: [number, number] | null; why: string | null }

export function itemReach(e: LedgerEntry, lineage: Read<Lineage> | undefined): ItemReach | null {
  const cs = commitsOf(e)
  if (!cs.length) return null
  const main: [number, number] = [cs.filter(c => c.note !== 'not on main').length, cs.length]
  const rel = cs.filter(c => c.note !== NOTE_NO_RELEASE)
  if (!rel.length) return { main, stg: null, prod: null, why: 'its commits release nothing: counted at main' }
  if (rel.some(c => c.note === NOTE_STEP_NOT_READ)) return { main, stg: null, prod: null, why: 'a release step was not read: STG and PROD not judged' }
  const seen = reachedIndex(lineage)
  const onStg = (c: CommitEvidence) => onProd(c) || (seen?.some(l => sameSha(l.sha, shaOf(c.ref)) && (l.reached ?? []).some(r => r.env === 'stg')) ?? false)
  return { main, stg: seen ? [rel.filter(onStg).length, rel.length] : null, prod: [rel.filter(onProd).length, rel.length], why: seen ? null : 'STG beyond PROD not read' }
}

export function stagesOf(items: readonly LedgerEntry[], measured: (e: LedgerEntry) => string, hasKey: (e: LedgerEntry) => boolean, lineage: Read<Lineage> | undefined, done: { served: number; total: number }): PlanStages {
  const seen = reachedIndex(lineage)
  const onStg = (c: CommitEvidence) => onProd(c) || (seen?.some(l => sameSha(l.sha, shaOf(c.ref)) && (l.reached ?? []).some(r => r.env === 'stg')) ?? false)
  const count = (): StageCount => ({ items: 0, of: 0, commits: 0, commitsOf: 0, short: [] })
  const main = count(), stg = { ...count(), lineageRead: seen != null }, prod = count()
  const noRelease: string[] = [], stepNotRead: string[] = [], noCommit: string[] = [], notStarted: string[] = []
  for (const e of items) {
    const id = short(e.id)
    const cs = commitsOf(e)
    if (!cs.length) {
      const m = measured(e)
      ;(hasKey(e) || (m !== 'self' && m !== 'none') ? notStarted : noCommit).push(id)
      continue
    }
    main.of++
    main.commitsOf += cs.length
    const onMain = cs.filter(c => c.note !== 'not on main')
    main.commits += onMain.length
    if (onMain.length === cs.length) main.items++
    else main.short.push(`${id} has ${cs.length - onMain.length} commit${cs.length - onMain.length === 1 ? '' : 's'} not on main`)
    const rel = cs.filter(c => c.note !== NOTE_NO_RELEASE)
    if (!rel.length) { noRelease.push(id); continue }
    if (rel.some(c => c.note === NOTE_STEP_NOT_READ)) { stepNotRead.push(id); continue }
    for (const [s, at] of [[stg, onStg], [prod, onProd]] as const) {
      s.of++
      s.commitsOf += rel.length
      const n = rel.filter(at).length
      s.commits += n
      if (n === rel.length) s.items++
      else s.short.push(`${id} ${rel.length - n} of ${rel.length}`)
    }
  }
  return { main, stg, prod, noRelease, stepNotRead, noCommit, notStarted, doneCut: done.total > done.served ? done : null }
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
/** A time on the clock, with its day when it is not today's (Chicago). */
export function clockText(at: number, now: number): string {
  const day = CT_DAY.format(at)
  return `${day === CT_DAY.format(now) ? '' : `${day} `}${CT_TIME.format(at)}`
}

const STATE: Record<string, PlanRhythmRow['state']> = { ok: 'done', pending: 'progress', fail: 'progress', boundary: 'waiting', warn: 'overdue', unknown: 'idle' }

/** Each item's commits in the lineage's window as runs on one clock; open items without one say why. */
export function rhythmOf(open: readonly LedgerEntry[], done: readonly LedgerEntry[], hasKey: (e: LedgerEntry) => boolean, lineage: Read<Lineage> | undefined, now: number): PlanRhythm {
  // The lineage's window, from its path; read here, not at load (lineBlocks and liveActivity import each other's modules).
  const DAYS = Number(new URLSearchParams(LINEAGE_PATH.split('?')[1] ?? '').get('days') ?? 2)
  const empty = (reason: string): PlanRhythm => ({ from: now - DAYS * 86_400_000, to: now, rows: [], commits: 0, releases: 0, medianMinutes: null, reason })
  if (!lineage) return empty('not read: the commits were not asked for')
  if (!lineage.ok) return empty(lineage.reason)
  const byWork = commitsByWork(lineage.data)
  const rows: PlanRhythmRow[] = []
  const prodRuns = new Set<number>()
  const lags: number[] = []
  for (const e of [...open, ...done]) {
    const seen = new Set<string>()
    const commits = (e.work ?? []).flatMap(k => byWork.get(k) ?? []).filter(c => !seen.has(c.sha) && !!seen.add(c.sha))
    const runs = commits.map(c => {
      const first = (env: string) => { const t = (c.reached ?? []).filter(r => r.env === env).map(r => Date.parse(r.at)).filter(Number.isFinite); return t.length ? Math.min(...t) : null }
      const main = Date.parse(c.at), stg = first('stg'), prod = first('prod')
      return { main, stg, prod, title: `${c.repo.replace(/^bifrost-/, '')}@${c.sha.slice(0, 9)}${c.subject ? ` ${c.subject}` : ''} · committed ${clockText(main, now)}${stg != null ? ` · STG ${clockText(stg, now)}` : ''}${prod != null ? ` · PROD ${clockText(prod, now)}` : ''}` }
    }).filter(r => Number.isFinite(r.main)).sort((a, b) => a.main - b.main)
    const isDone = e.status === 'ok'
    if (!runs.length && isDone) continue
    for (const r of runs) if (r.prod != null) { prodRuns.add(r.prod); lags.push((r.prod - r.main) / 60_000) }
    const offMain = commitsOf(e).filter(c => c.note === 'not on main').length
    const cs = commitsOf(e)
    const quiet = runs.length ? null
      : !hasKey(e) ? 'no Work key'
        : !cs.length ? 'no commit yet'
          : cs.every(c => c.note === NOTE_NO_RELEASE) ? `on main, no release step · no commit in the last ${DAYS} days`
            : `no commit in the last ${DAYS} days`
    rows.push({ id: short(e.id), title: e.title, state: STATE[e.status ?? ''] ?? 'progress', runs, quiet, toProd: runs.filter(r => r.prod != null).length, offMain })
  }
  // Moving rows first, newest run first; then the quiet ones in the ledger's order.
  const newest = (r: PlanRhythmRow) => (r.runs.length ? Math.max(...r.runs.map(x => x.prod ?? x.stg ?? x.main)) : -Infinity)
  rows.sort((a, b) => newest(b) - newest(a))
  const first = Math.min(...rows.flatMap(r => r.runs.map(x => x.main)))
  const hour = 3_600_000
  const from = Number.isFinite(first) ? Math.max(now - DAYS * 86_400_000, Math.floor(first / hour) * hour) : now - DAYS * 86_400_000
  const commits = rows.reduce((n, r) => n + r.toProd, 0)
  const m = median(lags)
  return { from, to: now, rows, commits, releases: prodRuns.size, medianMinutes: m == null ? null : Math.round(m), reason: rows.some(r => r.runs.length) ? null : `no commit of these items in the last ${DAYS} days` }
}

/** Ticks on the clock, on whole Chicago hours: every hour up to 8 hours, every 3 up to a day, else every 6. */
export function clockTicks(from: number, to: number): { at: number; label: string }[] {
  const span = to - from, hour = 3_600_000
  const step = span <= 8 * hour ? 1 : span <= 26 * hour ? 3 : 6
  const hourOf = (t: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(t))
  const out: { at: number; label: string }[] = []
  for (let t = Math.ceil(from / hour) * hour; t < to - hour / 3; t += hour) {
    const h = hourOf(t)
    if (h % step) continue
    out.push({ at: t, label: h === 0 ? CT_DAY.format(t) : new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric' }).format(t) })
  }
  return out
}
