import { defineBlocks } from './blockRegistry'
import { type Block, type Cell, type Evaluation, type Read, type Reading, muted, plainReason, rowsOf } from './briefCells'
import { blockSource } from './blockSource'
import type { BriefSpec } from './briefSpec'
import type { LineageGraphCommit, LineageRepoGraph, LineageResponse } from '@/api/lineage'
import { CT_DAY } from './briefKit'

/*
 * The CI report's release blocks (8-5-ci-brief, task m_01M97D44): ci-rhythm, how often each repository released to
 * STG and PROD and how long a commit on main took to reach PROD, beside the window before; ci-merges, what was merged
 * into main in the last 24 hours and what still waits on open branches. Both read the lineage graph (GET
 * lineage?days=N&graph=true, ciLineagePath; the engine's agents/lineage for the page), one read for both blocks, and count
 * only what it served: its release markers, main commits and branch lanes. How many releases reached STG and PROD, in all
 * and by day, is not counted here: the evaluation readings stg_deploys and prod_deploys say it (LAW-8).
 */

export const CI_REPORT_BLOCKS = defineBlocks('ci-rhythm', 'ci-merges', 'ci-branches')
export type CiReportBlockId = (typeof CI_REPORT_BLOCKS)[number]
export const CI_REPORT_READINGS: Record<CiReportBlockId, string[]> = { 'ci-rhythm': ['stg_deploys', 'prod_deploys'], 'ci-merges': [], 'ci-branches': [] }

/** The engine's lineage read takes days up to 30 (days INT(30)). */
export const LINEAGE_MAX_DAYS = 30
/** ci-merges counts merges in the last 24 hours; its open branches go back as far as the read, so it reads 14 days
 *  (measured on PROD 2026-12-06: a 2-day read put the oldest open branch at 1d 22h, the 14-day read at 13d 23h). */
export const MERGES_HOURS = 24
const MERGES_READ_DAYS = 14

const readsMerges = (spec: Pick<BriefSpec, 'blocks'>) => spec.blocks.includes('ci-merges') || spec.blocks.includes('ci-branches')

/** The days of lineage the recipe reads, or null when it asks for neither block: ci-rhythm wants its window and the
 *  one before (days × 2), ci-merges 14 days; at most 30. */
export function ciLineageDays(spec: Pick<BriefSpec, 'blocks' | 'days'>): number | null {
  // + 1: the report's rhythm card ends its window at the start of today (CT), up to a day before the read's end.
  if (spec.blocks.includes('ci-rhythm')) return Math.min(Math.max(spec.days * 2 + 1, readsMerges(spec) ? MERGES_READ_DAYS : 0), LINEAGE_MAX_DAYS)
  if (readsMerges(spec)) return MERGES_READ_DAYS
  return null
}

/*
 * The read's path and answer check, shared by the page (through the engine, briefReadList's ciLineage read) and get_brief's
 * text face (readBriefSources, straight from the platform), so both read the same thing and refuse the same answers.
 */
export const ciLineagePath = (days: number) => `/api/v1/lineage?${new URLSearchParams({ days: String(days), graph: 'true' })}`
export function ciLineageOf(body: unknown): LineageResponse {
  const o = body as LineageResponse | null
  if (!o || typeof o !== 'object' || !Array.isArray(o.graph) || !o.graph.every(g => g && typeof g.repo === 'string' && Array.isArray(g.main) && Array.isArray(g.markers)))
    throw new Error('lineage: unexpected answer (no commit graph)')
  return o
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ms = (at: string | undefined) => (at ? Date.parse(at) : NaN)
const CT_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' })

/** A span as people say it: 45m, 3h 10m, 2d 4h. */
export function spanText(d: number): string {
  const m = Math.max(0, Math.round(d / 60_000))
  if (m < 60) return `${m}m`
  if (m < 24 * 60) return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`
  const h = Math.round(m / 60)
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h / 24}d`
}

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const k = Math.floor(s.length / 2)
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2
}

/** The reference time: when the platform built the answer (its window ends there), else the caller's now. */
export const lineageNow = (data: LineageResponse, now: number) => (Number.isFinite(ms(data.generated_at)) ? ms(data.generated_at) : now)

/** The start of the CT day holding t: the end of a window of whole days, as the page head counts them. */
export function ctDayStart(t: number): number {
  const key = CT_KEY.format(new Date(t))
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' })
  return [5, 6].map(h => Date.parse(`${key}T0${h}:00:00Z`)).find(x => Number(hour.format(new Date(x))) === 0) ?? t
}

// ---------- ci-rhythm ----------

/** One window's numbers for a repository (or all of them): its releases, and main→PROD. The total's releases are the
 *  readings' (null: not measured); a repository's are counted from its markers. */
export type RhythmCounts = { stg: number | null; prod: number | null; toProd: number; medianMs: number | null; notYet: number | null }
export type RhythmRow = { repo: string; now: RhythmCounts; before: RhythmCounts | null }
export type RhythmDay = { day: string; label: string; stg: number | null; prod: number | null }
export type RhythmModel = {
  /** The window in days (the address's, at most 30) and whether the window before was read. */
  days: number
  beforeMeasured: boolean
  from: number
  to: number
  rows: RhythmRow[]
  total: RhythmRow
  /** Per Chicago day of the window, oldest first: releases to STG and to PROD, the readings' own (null: not measured). */
  byDay: RhythmDay[]
  /** Per day of byDay: the report's main → PROD reading, with its target and whether it is met (undefined: no row). */
  toProdByDay: (Reading | undefined)[]
  /** Repositories the read served with nothing in the window. */
  quiet: string[]
}

type Span = { from: number; to: number }
const inSpan = (t: number, s: Span) => t >= s.from && t < s.to

/** The releases reading of each environment: what reached it, in all and by day. */
const DEPLOYS = { stg: 'stg_deploys', prod: 'prod_deploys' } as const

/** The report's main → PROD time, a day's of it in the same read: the rhythm's goal is judged a day at a time. */
const MAIN_TO_PROD = 'main_to_prod_p50_seconds'

/** The releases by day, for the default window (a source's path is fixed); another window draws no days. Each day costs
 *  the platform a look back over 30 days: 30 days of it took 11 s cold on PROD, 2026-12-09. */
export const BY_DAY_OF = 7
const SERIES_PARAMS = { series: 'day', days: String(BY_DAY_OF), name: [...Object.values(DEPLOYS), MAIN_TO_PROD].join(',') }
export const CI_RELEASES_SOURCE = blockSource<Evaluation>({
  name: 'ci-releases', label: 'releases per day', path: `/api/v1/readings/evaluation?${new URLSearchParams(SERIES_PARAMS)}`,
  engine: { group: 'bus', name: 'evaluation', params: SERIES_PARAMS },
  parse: body => {
    if (typeof body === 'object' && body != null && Array.isArray((body as { readings?: unknown }).readings)) return body as Evaluation
    throw new Error('releases per day: the answer has no readings')
  },
  for: ['ci-rhythm'], page: { staleTime: 60_000, retry: false },
})

/** The platform's own release counts: the window's readings against the window before, and the per-day series. */
export type ReleaseReads = { window?: Read<Evaluation>; byDay?: Read<Evaluation> }

/** The releases that brought this repository something new: a deploying run whose built commit differs from the run
 *  before it in the same lane and environment. A platform release carries the bifrost-ui and infra commits it pins
 *  every time (PROD 2026-12-06: bifrost-ui had 408 PROD markers in 14 days, nearly all the same commit), so counting
 *  every marker would credit each pinned repository with every platform release. */
export function newReleases(g: LineageRepoGraph, env: string, s: Span): LineageRepoGraph['markers'] {
  const all = g.markers.filter(m => m.deploys && m.env === env).sort((a, b) => ms(a.at) - ms(b.at))
  const last = new Map<string, string>()
  const out: LineageRepoGraph['markers'] = []
  for (const m of all) {
    if (last.get(m.lane) !== m.sha && inSpan(ms(m.at), s)) out.push(m)
    last.set(m.lane, m.sha)
  }
  return out
}

/** Whether the read records any PROD release of the repository; one that reaches PROD another way (the UI engine and
 *  the plugins by an infra pin, infra by Argo) has none, and its main→PROD is not measured. */
const hasProd = (g: LineageRepoGraph) => g.markers.some(m => m.deploys && m.env === 'prod')

/** Each main commit of the span with how long until the first PROD release that carried it: a PROD marker (deploys)
 *  of the same repository built from it or a newer main commit, released at or after it; null when none has yet. */
export function mainToProd(g: LineageRepoGraph, s: Span): { sha: string; at: string; ms: number | null }[] {
  const index = new Map(g.main.map((c, i) => [c.sha, i]))
  // Sorted by time once: the page works this out on every draw, and a marker's time read per commit took 0.9 s.
  const prod = g.markers.flatMap(m => { const main = m.deploys && m.env === 'prod' ? index.get(m.sha) : undefined; return main == null ? [] : [{ main, at: ms(m.at) }] }).filter(m => Number.isFinite(m.at)).sort((a, b) => a.at - b.at)
  const out: { sha: string; at: string; ms: number | null }[] = []
  g.main.forEach((c, i) => {
    const at = ms(c.at)
    if (!inSpan(at, s)) return
    let lo = 0
    for (let hi = prod.length; lo < hi;) { const mid = (lo + hi) >> 1; if (prod[mid]!.at < at) lo = mid + 1; else hi = mid }
    while (lo < prod.length && prod[lo]!.main > i) lo++
    out.push({ sha: c.sha, at: c.at, ms: lo < prod.length ? prod[lo]!.at - at : null })
  })
  return out
}

/** One repository counts the releases that brought it something new; the total takes the readings' (releases). */
function countsOf(graphs: readonly LineageRepoGraph[], s: Span, releases?: Pick<RhythmCounts, 'stg' | 'prod'>): RhythmCounts {
  const runs = (env: string) => new Set(graphs.flatMap(g => newReleases(g, env, s)).map(m => m.run)).size
  const measured = graphs.filter(hasProd)
  const reach = measured.flatMap(g => mainToProd(g, s))
  const done = reach.flatMap(r => (r.ms == null ? [] : [r.ms]))
  return { ...(releases ?? { stg: runs('stg'), prod: runs('prod') }), toProd: done.length, medianMs: median(done), notYet: measured.length ? reach.length - done.length : null }
}

/** The window is whole CT days ending at the start of the read's day, the days the page head names (8-5-ci-brief,
 *  2026-12-06: the head said Nov 29 – Dec 5 while a rolling window ran into Dec 6). */
export function ciRhythmModel(data: LineageResponse, days: number, now: number, releases: ReleaseReads = {}): RhythmModel {
  const to = ctDayStart(lineageNow(data, now))
  const w = Math.min(days, LINEAGE_MAX_DAYS)
  // Day starts, not w × 24 h: a window across a clock change is an hour longer or shorter.
  const cur: Span = { from: ctDayStart(to - w * DAY + 2 * HOUR), to }
  const prev: Span = { from: ctDayStart(cur.from - w * DAY + 2 * HOUR), to: cur.from }
  // The window before is measured when the read reaches back to its start (the read takes days × 2 + 1, ciLineageDays).
  const beforeMeasured = days * 2 <= LINEAGE_MAX_DAYS && (Number.isFinite(ms(data.since)) ? ms(data.since) <= prev.from : data.days == null || data.days >= days * 2 + 1)
  const graphs = data.graph ?? []
  const active = (g: LineageRepoGraph) => g.markers.some(m => inSpan(ms(m.at), cur)) || g.main.some(c => inSpan(ms(c.at), cur))
  const rows = graphs.filter(active).map(g => ({ repo: g.repo, now: countsOf([g], cur), before: beforeMeasured ? countsOf([g], prev) : null }))
  const all = (env: 'stg' | 'prod') => (releases.window?.ok ? rowsOf(releases.window.data, DEPLOYS[env])[0] : undefined)
  const total = {
    repo: 'Total',
    now: countsOf(graphs, cur, { stg: all('stg')?.value ?? null, prod: all('prod')?.value ?? null }),
    before: beforeMeasured ? countsOf(graphs, prev, { stg: all('stg')?.prev ?? null, prod: all('prod')?.prev ?? null }) : null,
  }
  const readOn = (name: string, day: string) => (w === BY_DAY_OF && releases.byDay?.ok
    ? rowsOf(releases.byDay.data, name).find(r => r.window && CT_KEY.format(new Date(ms(r.window.from))) === day) : undefined)
  const byDay: RhythmDay[] = []
  for (let t = cur.from; t < to + 6 * HOUR; t += 6 * HOUR) {
    const at = Math.min(t, to - 1)
    const day = CT_KEY.format(new Date(at))
    if (byDay.some(d => d.day === day)) continue
    byDay.push({ day, label: CT_DAY.format(new Date(at)), stg: readOn(DEPLOYS.stg, day)?.value ?? null, prod: readOn(DEPLOYS.prod, day)?.value ?? null })
  }
  return { days: w, beforeMeasured, from: cur.from, to, rows, total, byDay, toProdByDay: byDay.map(d => readOn(MAIN_TO_PROD, d.day)), quiet: graphs.filter(g => !active(g)).map(g => g.repo) }
}

const beforeSub = (v: string | null) => (v == null ? {} : { sub: `before ${v}` })
const spanOrDash = (m: number | null) => (m == null ? null : spanText(m))

const releases = (n: number | null): Cell => (n == null ? muted('–', 'the releases reading was not read') : { text: String(n) })

function rhythmCells(r: RhythmRow): Cell[] {
  const b = r.before
  return [
    { text: r.repo },
    { ...releases(r.now.stg), ...beforeSub(b && b.stg != null ? String(b.stg) : null) },
    { ...releases(r.now.prod), ...beforeSub(b && b.prod != null ? String(b.prod) : null) },
    { text: String(r.now.toProd), ...beforeSub(b ? String(b.toProd) : null) },
    r.repo === 'Total' ? muted('–', TOTAL_P50) : r.now.medianMs == null ? { ...muted('–', 'no commit of the window reached PROD'), ...beforeSub(b ? spanOrDash(b.medianMs) ?? '–' : null) } : { text: spanText(r.now.medianMs), ...beforeSub(b ? spanOrDash(b.medianMs) ?? '–' : null) },
    r.now.notYet == null ? muted('–', 'no PROD release of this repository is recorded: it reaches PROD another way (an infra pin, Argo)') : r.now.notYet ? { text: String(r.now.notYet) } : muted('0'),
  ]
}

/*
 * The report says one main→PROD time, evaluation main_to_prod_p50_seconds (per change, the CI report's head card), so
 * this block's per-commit p50 stays in the repository rows under its own name, never in the total or the lead
 * (8-5-ci-brief, 2026-12-06: two numbers for one question on one page).
 */
// At most 140 characters: a longer cell title reads as a raw error (plainReason) and the text face says "could not be read".
const TOTAL_P50 = "per repository only; the report's main→PROD time is main_to_prod_p50_seconds (per change), in the head card"

/** What got worse than the window before, as "name change": fewer STG or PROD releases. */
export function rhythmWorse(m: RhythmModel): string[] {
  const out: string[] = []
  for (const r of [m.total, ...m.rows]) {
    const b = r.before
    if (!b) continue
    const name = r.repo === 'Total' ? 'all repos' : r.repo
    if (r.now.prod != null && b.prod != null && r.now.prod < b.prod) out.push(`${name} PROD releases ${b.prod}→${r.now.prod}`)
    if (r.now.stg != null && b.stg != null && r.now.stg < b.stg) out.push(`${name} STG releases ${b.stg}→${r.now.stg}`)
  }
  return out
}

const BASE_RHYTHM = { id: 'ci-rhythm' as const, title: 'Release rhythm', columns: ['Repo', 'STG releases', 'PROD releases', 'To PROD (n)', 'Commit main→PROD p50', 'Not on PROD, to yesterday'] }

/** Why a block has no lineage to count: never read, or the read's reason in plain words. */
function unread(read: Read<LineageResponse> | undefined): { empty: string; details?: string[] } | null {
  if (!read) return { empty: 'not read: the lineage was not asked for' }
  if (read.ok) return null
  const { text, raw } = plainReason(read.reason)
  return { empty: `not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
}

const readErrors = (d: LineageResponse) => (d.errors?.length ? { details: d.errors.map(e => `lineage: ${e}`) } : {})

export function ciRhythmBlock(read: Read<LineageResponse> | undefined, spec: Pick<BriefSpec, 'days'>, now: number, releaseReads?: ReleaseReads): Block {
  const source = 'releases in all and by day: evaluation readings stg_deploys and prod_deploys; per repository: lineage graph (graph=true), release markers and main commits'
  const no = unread(read)
  if (no || !read?.ok) return { ...BASE_RHYTHM, rows: [], source, ...no }
  const m = ciRhythmModel(read.data, spec.days, now, releaseReads)
  const worse = rhythmWorse(m)
  const notes = [
    ...(m.days === BY_DAY_OF ? [`By day (CT, STG/PROD): ${m.byDay.map(d => `${d.label} ${d.stg ?? '–'}/${d.prod ?? '–'}`).join(', ')}.`] : [`By day: drawn for the default ${BY_DAY_OF} days only.`]),
    'Releases: per repository, the release runs that deployed (deploys true) a main commit of it the run before had not; the total and the days are the readings stg_deploys and prod_deploys (successful deploys).',
    'Commit main→PROD p50: per repository, per commit, from a commit\'s time on main to the first PROD release built from it or a newer main commit. A commit\'s time is its commit time on main; bifrost-land rebases, so it is about when it landed.',
    'Not on PROD, to yesterday: commits of the window (it ends at today 00:00 CT) no PROD release carried by the time of the read; today\'s are in Stuck in delivery; – for a repository with no PROD release recorded (it reaches PROD by an infra pin or Argo), left out of the total.',
    ...(m.beforeMeasured ? ['Before: the window before, the same length, beside each count.'] : [`Window before: not measured; ${spec.days} days × 2 is past the lineage read's ${LINEAGE_MAX_DAYS} days.`]),
    ...(spec.days > LINEAGE_MAX_DAYS ? [`The window is cut to the lineage read's ${LINEAGE_MAX_DAYS} days.`] : []),
    ...(m.quiet.length ? [`No release or main commit in the window: ${m.quiet.join(', ')}.`] : []),
  ]
  const rows = m.rows.length ? [...m.rows.map(rhythmCells), rhythmCells(m.total)] : []
  return {
    ...BASE_RHYTHM, rows, source, notes, ...readErrors(read.data),
    ...(worse.length ? { lead: `Worse than before: ${worse.join(', ')}` } : {}),
    ...(rows.length ? {} : { empty: 'no release and no main commit in the window' }),
  }
}

// ---------- ci-merges ----------

/** One commit a drawing can place: on main (merged in the last 24 h) or on an open branch (not on main in any form). */
export type MergeCommit = { repo: string; sha: string; short: string; subject: string; at: string; on: 'main' | string }
export type MergeRow = { repo: string; merged: number; open: number; oldestOpenAt: string | null }
export type MergesModel = { from: number; to: number; readDays: number; rows: MergeRow[]; total: MergeRow; commits: MergeCommit[]; quiet: string[] }

/** A branch lane still holding work: open, or no status (an older server). */
const isOpenBranch = (b: LineageRepoGraph['branches'][number]) => b.status == null || b.status === 'open'
const notLanded = (c: LineageGraphCommit) => !c.landed_by && !c.landed_sha

export function ciMergesModel(data: LineageResponse, now: number): MergesModel {
  const to = lineageNow(data, now)
  const from = to - MERGES_HOURS * HOUR
  const commits: MergeCommit[] = []
  const rows: MergeRow[] = []
  const quiet: string[] = []
  const one = (repo: string, c: LineageGraphCommit, on: string): MergeCommit => ({ repo, sha: c.sha, short: c.sha.slice(0, 8), subject: c.subject, at: c.at, on })
  for (const g of data.graph ?? []) {
    const merged = g.main.filter(c => ms(c.at) >= from && ms(c.at) <= to)
    const open = g.branches.filter(isOpenBranch).flatMap(b => b.commits.filter(notLanded).map(c => one(g.repo, c, b.name)))
    if (!merged.length && !open.length) { quiet.push(g.repo); continue }
    commits.push(...merged.map(c => one(g.repo, c, 'main')), ...open)
    const oldest = open.map(c => c.at).filter(a => Number.isFinite(ms(a))).sort((a, b) => ms(a) - ms(b))[0] ?? null
    rows.push({ repo: g.repo, merged: merged.length, open: open.length, oldestOpenAt: oldest })
  }
  const oldest = rows.map(r => r.oldestOpenAt).filter((a): a is string => a != null).sort((a, b) => ms(a) - ms(b))[0] ?? null
  commits.sort((a, b) => ms(b.at) - ms(a.at))
  return { from, to, readDays: data.days, rows, total: { repo: 'Total', merged: rows.reduce((s, r) => s + r.merged, 0), open: rows.reduce((s, r) => s + r.open, 0), oldestOpenAt: oldest }, commits, quiet }
}

const BASE_MERGES = { id: 'ci-merges' as const, title: 'Merged today', columns: ['Repo', 'Merged to main 24h', 'On open branches', 'Oldest open'] }

export function ciMergesBlock(read: Read<LineageResponse> | undefined, now: number): Block {
  const source = 'lineage graph (graph=true): main commits and open branch lanes per repository'
  const no = unread(read)
  if (no || !read?.ok) return { ...BASE_MERGES, rows: [], source, ...no }
  const m = ciMergesModel(read.data, now)
  const cells = (r: MergeRow): Cell[] => [
    { text: r.repo },
    r.merged ? { text: String(r.merged) } : muted('0'),
    r.open ? { text: String(r.open) } : muted('0'),
    r.oldestOpenAt ? { text: spanText(m.to - ms(r.oldestOpenAt)), sub: CT_DAY.format(new Date(r.oldestOpenAt)) } : muted('–', 'no open branch commit'),
  ]
  const rows = m.rows.length ? [...m.rows.map(cells), cells(m.total)] : []
  const notes = [
    'Merged: commits on the default branch whose time on main is in the last 24 hours (bifrost-land rebases, so about when they landed).',
    `On open branches: commits on a branch with work not on main in any form (status open; superseded agentd attempts left out) that are not on main themselves. The lineage read covers ${m.readDays} days: older branch commits are not seen, so the oldest open is at most that old.`,
    ...(m.quiet.length ? [`Nothing merged and no open branch: ${m.quiet.join(', ')}.`] : []),
  ]
  return {
    ...BASE_MERGES, rows, source, notes, ...readErrors(read.data),
    ...(rows.length ? { lead: `${m.total.merged} commit${m.total.merged === 1 ? '' : 's'} merged to main in the last 24 hours; ${m.total.open} on open branches${m.total.oldestOpenAt ? `, the oldest ${spanText(m.to - ms(m.total.oldestOpenAt))} old` : ''}` } : { empty: 'nothing merged to main in the last 24 hours and no open branch' }),
  }
}

export function ciReportBlock(id: CiReportBlockId, spec: Pick<BriefSpec, 'days'>, read: Read<LineageResponse> | undefined, now: number, releaseReads?: ReleaseReads): Block {
  if (id === 'ci-rhythm') return ciRhythmBlock(read, spec, now, releaseReads)
  const b = ciMergesBlock(read, now)
  return id === 'ci-branches' ? { ...b, id, title: 'Old branches' } : b
}
