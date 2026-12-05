import { type Evaluation, type Read, type Reading, NOT_MEASURED, pct, plainReason, rowsOf, secondsText } from './briefCells'
import { FAILURE_FLOOR, shortPipeline, stepName } from './briefModel'
import { CI_BLOCKS, CI_SECTIONS, type BriefSpec, type CiSectionId } from './briefSpec'
import { type Reach, behindOf, waitText } from './reachBlock'

/*
 * The CI page: the five ci-* blocks drawn as six named sections (At a glance, Got worse, Pipelines, By day, Merge flow,
 * Where it fails) for an address that names all five. Every number is a reading's own value or a plain sum of one
 * reading's rows, which the section's i names; the text face keeps the five blocks as they are.
 */

export type DayValue = number | 'few' | null
export type Tone = 'worse' | 'bad'

export type CiTile = {
  key: 'success' | 'time' | 'queue' | 'failed'
  label: string
  /** null: not measured, with why. */
  value: string | null
  why?: string
  sub: string
  shortSub: string
  delta?: { text: string; short: string; tone?: Tone }
  tone?: 'bad'
  spark?: { now: DayValue[]; before: DayValue[]; floor?: number; label: string; caption: string }
  info: string
}

export type CiCompare = { key: string; where: string; name: string; now: number; before: number | null }
export type CiPipeline = {
  name: string
  runs: number | null
  runsShare: number
  success: string
  successDelta?: { text: string; worse: boolean }
  median: string
  medianDelta?: { text: string; worse: boolean }
  queue: string
  worse: boolean
  most: string | null
  failed: string | null
}
export type CiSeries = { key: string; name: string; values: DayValue[]; summary: string }
export type CiStep = { key: string; name: string; now: number; before: number | null; tests?: { name: string; now: number; before: number | null }[] }
export type CiStop = { key: string; name: string; value: string | null; note: string; tone?: 'warn' }
export type CiStopLine = { key: string; name: string; at: string; reading: string }

export type CiPage = {
  sections: CiSectionId[]
  verdict: { tone: 'worse' | 'quiet'; strong: string; rest: string; detail?: string }
  tiles: CiTile[]
  tilesMeta: string
  worse: { items: CiCompare[]; more: number; empty?: string }
  pipelines: { rows: CiPipeline[]; empty?: string }
  trend: { days: number; ticks: string[]; success: CiSeries[]; time: CiSeries[]; fail: CiSeries[]; why?: string }
  flow: { stops: CiStop[]; lines: CiStopLine[]; more: number; meta: string; why?: string }
  failures: { groups: { name: string; steps: CiStep[] }[]; scale: number; empty?: string }
  /** How it is measured, one line each, for the fold at the page foot. */
  method: string[]
  /** Raw errors behind the plain reasons, for the i. */
  details: string[]
  /** The evaluation read failed: every section says so. */
  failed?: string
}

export const CI_SECTION_TITLES: Record<CiSectionId, string> = {
  glance: 'At a glance', worse: 'Got worse', pipelines: 'Pipelines', trend: 'By day', flow: 'Merge flow', failures: 'Where it fails',
}

/** Rows a section shows before "more" (Got worse; Merge flow's lines). */
export const WORSE_ROWS = 6
export const FLOW_LINES = 6

/** An address that names the five CI blocks and nothing else is drawn as the CI page (not its text face, not another
 *  view); one with fewer keeps the blocks' tables. */
export function isCiPage(spec: BriefSpec): boolean {
  return spec.as === 'page' && spec.view === 'table' && spec.notes.length === 0 && spec.blocks.length === CI_BLOCKS.length && CI_BLOCKS.every(b => spec.blocks.includes(b))
}

/** How many days the per-day read covers: this window and the one before, within what the readout serves. */
export function ciSeriesDays(days: number): number {
  return Math.min(days * 2, 31)
}

const DAY_MS = 86_400_000
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const CT_WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short' })
const CT_MD = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric' })

const range = (from?: string, to?: string) => {
  if (!from || !to) return null
  const a = CT_DAY.format(new Date(from))
  const b = CT_DAY.format(new Date(new Date(to).getTime() - 1))
  return a === b ? a : `${a} – ${b}`
}

const span = (days: number) => (days === 7 ? 'this week' : days === 1 ? 'the last day' : `the last ${days} days`)
const before = (days: number) => (days === 7 ? 'the week before' : days === 1 ? 'the day before' : `the ${days} days before`)
const count = (n: number) => n.toLocaleString('en-US')
const pts = (d: number) => `${d > 0 ? '+' : '−'}${(Math.round(Math.abs(d) * 1000) / 10).toFixed(1)} pts`
const signed = (d: number) => `${d > 0 ? '+' : '−'}${secondsText(d)}`

/** The day starts of a per-day read, oldest first; a reading's day is the one whose start is within two hours of its
 *  window's start (a day across a clock change is 23 or 25 hours long). */
function dayStarts(ev: Evaluation | undefined, n: number): number[] {
  const to = ev?.window?.to ? new Date(ev.window.to).getTime() : null
  if (to == null) return []
  return Array.from({ length: n }, (_, i) => to - (n - i) * DAY_MS)
}

/** One value per day for the rows `match` keeps, summed when several rows share a day; few: too few to judge. */
function perDay(series: Evaluation | undefined, starts: number[], name: string, match: (r: Reading) => boolean, scale = 1): DayValue[] {
  const out: DayValue[] = starts.map(() => null)
  for (const r of rowsOf(series ?? {}, name)) {
    if (!match(r) || !r.window?.from) continue
    const t = new Date(r.window.from).getTime()
    const i = starts.findIndex(s => Math.abs(s - t) <= 2 * 3_600_000)
    if (i < 0) continue
    if (r.value == null) { if (r.status === 'too_few' && out[i] == null) out[i] = 'few'; continue }
    const had = out[i]
    out[i] = (typeof had === 'number' ? had : 0) + r.value * scale
  }
  return out
}

/** A series of 2×days values (the window before, then this one), padded in front when the read is shorter. */
function weeks(values: DayValue[], days: number): { before: DayValue[]; now: DayValue[] } {
  const full = [...Array.from({ length: Math.max(0, days * 2 - values.length) }, () => null as DayValue), ...values]
  return { before: full.slice(0, days), now: full.slice(days) }
}

type Scope = { label: string; name: string; match: (l: string | undefined) => boolean }

function scopeOf(spec: BriefSpec): Scope {
  if (spec.pipeline) return { label: spec.pipeline, name: spec.pipeline, match: l => shortPipeline(l) === spec.pipeline }
  return { label: 'all pipelines', name: 'all', match: l => l === 'all' }
}

const isAll = (l: string | undefined) => l === 'all'

/** Failure rows of the scope, as steps grouped by pipeline: a test row (task/Test) under its task. */
function failureGroups(ev: Evaluation, spec: BriefSpec): { name: string; steps: CiStep[]; total: number; before: number | null }[] {
  const groups = new Map<string, Map<string, CiStep>>()
  for (const r of rowsOf(ev, 'ci_failures')) {
    const p = shortPipeline(r.labels?.pipeline)
    if ((spec.pipeline && p !== spec.pipeline) || r.value == null) continue
    const label = r.labels?.failed_task ?? '?'
    const slash = label.startsWith('reason:') ? -1 : label.indexOf('/')
    const task = slash > 0 ? label.slice(0, slash) : label
    const prev = r.prev_status === 'absent' ? null : r.prev ?? null
    const steps = groups.get(p) ?? new Map<string, CiStep>()
    const step = steps.get(task) ?? { key: `${p}/${task}`, name: stepName(task), now: 0, before: null }
    step.now += r.value
    if (prev != null) step.before = (step.before ?? 0) + prev
    if (slash > 0) step.tests = [...(step.tests ?? []), { name: label.slice(slash + 1), now: r.value, before: prev }]
    steps.set(task, step)
    groups.set(p, steps)
  }
  return [...groups].map(([name, steps]) => {
    const list = [...steps.values()].map(s => (s.tests ? { ...s, tests: [...s.tests].sort((a, b) => b.now - a.now) } : s)).sort((a, b) => b.now - a.now)
    const total = list.reduce((s, x) => s + x.now, 0)
    const had = list.filter(x => x.before != null)
    return { name, steps: list, total, before: had.length ? had.reduce((s, x) => s + (x.before ?? 0), 0) : null }
  }).sort((a, b) => b.total - a.total)
}

/** Failure rows that rose, ranked as What stands out ranks them: failures added over what it was, at least FAILURE_FLOOR. */
function worseItems(ev: Evaluation, spec: BriefSpec): CiCompare[] {
  const picks: (CiCompare & { score: number })[] = []
  for (const r of rowsOf(ev, 'ci_failures')) {
    const p = shortPipeline(r.labels?.pipeline)
    if ((spec.pipeline && p !== spec.pipeline) || r.value == null) continue
    const fresh = r.prev_status === 'absent'
    if (!fresh && r.prev == null) continue
    const was = fresh ? 0 : (r.prev as number)
    if (r.value <= was) continue
    const label = r.labels?.failed_task ?? '?'
    const slash = label.startsWith('reason:') ? -1 : label.indexOf('/')
    picks.push({
      key: `${r.labels?.pipeline}/${label}`,
      where: slash > 0 ? `${p} · ${label.slice(0, slash)}` : p,
      name: slash > 0 ? label.slice(slash + 1) : stepName(label),
      now: r.value,
      before: fresh ? null : was,
      score: (r.value - was) / Math.max(was, FAILURE_FLOOR),
    })
  }
  return picks.sort((a, b) => b.score - a.score || b.now - a.now).map(({ score: _s, ...c }) => c)
}

function tile(key: CiTile['key'], label: string, r: Reading | undefined, scope: Scope, days: number, details: string[], info: string, spark: CiTile['spark'], runs?: boolean): CiTile {
  const sub = runs && r?.samples != null ? `${scope.label}, ${count(r.samples)} runs` : key === 'time' ? `${scope.label}, median` : key === 'queue' ? `${scope.label}, median wait` : scope.label
  const base = { key, label, sub, shortSub: scope.label, info, ...(spark ? { spark } : {}) }
  if (!r || r.value == null) {
    const why = !r ? `no ${scope.name === 'all' ? 'all-pipelines' : scope.label} row in the readout` : r.status === 'too_few' ? `too few runs (${r.samples ?? 0})` : plainReason(r.note ?? 'no value in the window').text
    if (r?.note) { const raw = plainReason(r.note).raw; if (raw && !details.includes(raw)) details.push(raw) }
    return { ...base, value: null, why }
  }
  const unitText = (v: number) => (r.unit === 'ratio' ? pct(v) : secondsText(v))
  const value = unitText(r.value)
  let delta: CiTile['delta']
  if (r.prev_status === 'absent' || r.prev_status === undefined) delta = { text: `no ${before(days).replace(/^the /, '')} to compare`, short: `none ${days === 7 ? 'the week' : 'the window'} before` }
  else if (r.prev == null) delta = { text: `${before(days)}: ${r.prev_status === 'too_few' ? 'too few' : NOT_MEASURED}`, short: r.prev_status === 'too_few' ? 'too few before' : 'before not measured' }
  else {
    const d = r.value - r.prev
    if (Math.abs(d) < (r.unit === 'ratio' ? 0.0005 : 0.5)) delta = { text: `same as ${unitText(r.prev)}`, short: 'same' }
    else {
      const worse = r.unit === 'ratio' ? d < 0 : d > 0
      const text = r.unit === 'ratio' ? pts(d) : signed(d)
      delta = { text: `${text} from ${unitText(r.prev)}`, short: text, ...(worse ? { tone: 'worse' as const } : {}) }
    }
  }
  return { ...base, value, delta }
}

export function ciPage(spec: BriefSpec, evaluation: Read<Evaluation>, series: Read<Evaluation> | undefined, reach: Read<Reach> | undefined): CiPage {
  const sections = spec.ciPart ?? [...CI_SECTIONS]
  const days = spec.days
  const details: string[] = []
  const scope = scopeOf(spec)
  const empty: CiPage = {
    sections, verdict: { tone: 'quiet', strong: '', rest: '' }, tiles: [], tilesMeta: '', worse: { items: [], more: 0 }, pipelines: { rows: [] },
    trend: { days, ticks: [], success: [], time: [], fail: [] }, flow: { stops: [], lines: [], more: 0, meta: '' }, failures: { groups: [], scale: 1 }, method: [], details,
  }
  if (!evaluation.ok) {
    const { text, raw } = plainReason(evaluation.reason)
    if (raw) details.push(raw)
    return { ...empty, failed: `readings not read: ${text}` }
  }
  const ev = evaluation.data
  const se = series?.ok ? series.data : undefined
  const n = ciSeriesDays(days)
  const starts = dayStarts(se, n)
  const seriesWhy = !series ? 'the per-day readings are not read yet' : !series.ok ? `per-day readings not read: ${plainReason(series.reason).text}` : undefined
  if (series && !series.ok) { const raw = plainReason(series.reason).raw; if (raw) details.push(raw) }
  const nowTicks = starts.slice(-days).map(s => (days <= 7 ? CT_WEEKDAY : CT_MD).format(new Date(s + 12 * 3_600_000)))

  const pick = (name: string, label: 'pipeline' | 'run_prefix') => rowsOf(ev, name).find(r => scope.match(label === 'pipeline' ? r.labels?.pipeline : r.labels?.run_prefix))
  const spark = (values: DayValue[], label: string, floor?: number): CiTile['spark'] => {
    if (!se) return undefined
    const w = weeks(values, days)
    return { ...w, ...(floor != null ? { floor } : {}), label, caption: `by day, ${before(days)} dashed` }
  }
  const sMatch = (r: Reading) => scope.match(r.labels?.pipeline)
  const success = perDay(se, starts, 'ci_success_ratio', sMatch, 100)
  const lowest = Math.min(100, ...success.filter((v): v is number => typeof v === 'number'))
  const tiles: CiTile[] = [
    tile('success', 'Success', pick('ci_success_ratio', 'pipeline'), scope, days, details, 'Runs that succeeded over runs that finished in the window, every CI pipeline together (pipeline=all). Against the same reading of the window before.', spark(success, 'Success by day', Math.max(0, Math.floor(lowest / 10) * 10 - 10)), true),
    tile('time', 'Run time', pick('ci_run_p50_seconds', 'pipeline'), scope, days, details, 'The median time from a run\'s start to its end, every CI pipeline together. Against the same reading of the window before.', spark(perDay(se, starts, 'ci_run_p50_seconds', sMatch), 'Median run time by day')),
    tile('queue', 'Queue', pick('ci_queue_p50_seconds', 'run_prefix'), scope, days, details, 'The median wait from a run\'s pods being created to their start, ci-* and land-* runs together (run_prefix=all). A ring on a day: too few runs to judge.', spark(perDay(se, starts, 'ci_queue_p50_seconds', r => scope.match(r.labels?.run_prefix)), 'Queue wait by day')),
  ]
  const groups = failureGroups(ev, spec)
  const most = groups[0]
  if (!most) tiles.push({ key: 'failed', label: 'Failed steps', value: '0', sub: `${scope.label}, no failed run`, shortSub: scope.label, info: 'Failed runs by the step that failed; no CI run failed in the window.' })
  else {
    const others = groups.slice(1).reduce((s, g) => s + g.total, 0)
    const d = most.before == null ? null : most.total - most.before
    tiles.push({
      key: 'failed', label: 'Failed steps', value: count(most.total), tone: 'bad',
      sub: `${most.name}, the most of any pipeline${others ? ` (the others ${count(others)})` : ''}`, shortSub: most.name,
      ...(most.before == null ? { delta: { text: `no failures ${before(days)}`, short: 'none before' } } : d === 0 ? { delta: { text: `same as ${count(most.before)}`, short: 'same' } } : { delta: { text: `${d! > 0 ? '+' : '−'}${count(Math.abs(d!))} from ${count(most.before)}`, short: `${d! > 0 ? '+' : '−'}${count(Math.abs(d!))}`, ...(d! > 0 ? { tone: 'bad' as const } : {}) } }),
      info: 'The readout counts failed runs by pipeline and step, and has no row for every pipeline together: this is the pipeline with the most, its steps\' rows added up. A run that failed at two steps counts at each.',
      ...(se ? { spark: spark(perDay(se, starts, 'ci_failures', r => shortPipeline(r.labels?.pipeline) === most.name), `Failed steps by day, ${most.name}`) } : {}),
    })
  }

  // Pipelines: one row each, busiest first.
  const pipeNames = [...new Set([...rowsOf(ev, 'ci_success_ratio'), ...rowsOf(ev, 'ci_run_p50_seconds')].map(r => r.labels?.pipeline).filter(l => l && !isAll(l)).map(l => shortPipeline(l)))]
    .filter(p => !spec.pipeline || p === spec.pipeline)
  const byPipe = (name: string, p: string) => rowsOf(ev, name).find(r => !isAll(r.labels?.pipeline) && shortPipeline(r.labels?.pipeline) === p)
  const queueOf = (p: string) => rowsOf(ev, 'ci_queue_p50_seconds').find(r => shortPipeline(r.labels?.run_prefix) === p)
  const maxRuns = Math.max(1, ...pipeNames.map(p => byPipe('ci_success_ratio', p)?.samples ?? 0))
  const rows: CiPipeline[] = pipeNames.map(p => {
    const s = byPipe('ci_success_ratio', p)
    const t = byPipe('ci_run_p50_seconds', p)
    const q = queueOf(p)
    const g = groups.find(x => x.name === p)
    const sd = s?.value != null && s.prev != null && s.prev_status !== 'absent' ? s.value - s.prev : null
    const td = t?.value != null && t.prev != null && t.prev_status !== 'absent' ? t.value - t.prev : null
    const val = (r: Reading | undefined) => (!r ? NOT_MEASURED : r.value == null ? (r.status === 'too_few' ? 'too few' : NOT_MEASURED) : r.unit === 'ratio' ? pct(r.value) : secondsText(r.value))
    return {
      name: p, runs: s?.samples ?? null, runsShare: (s?.samples ?? 0) / maxRuns,
      success: val(s), ...(sd != null && Math.abs(sd) >= 0.0005 ? { successDelta: { text: pts(sd).replace(' pts', ''), worse: sd < 0 } } : sd != null ? { successDelta: { text: '±0', worse: false } } : {}),
      median: val(t), ...(td != null && Math.abs(td) >= 0.5 ? { medianDelta: { text: signed(td), worse: td > 0 } } : {}),
      queue: val(q), worse: (sd != null && sd < -0.0005) || (td != null && td > 0.5),
      most: g?.steps[0] ? `${g.steps[0].name} ${count(g.steps[0].now)}` : null,
      failed: g ? g.steps.map(x => `${x.name} ${count(x.now)}`).join(' · ') : null,
    }
  }).sort((a, b) => (b.runs ?? -1) - (a.runs ?? -1))

  // The verdict: success first (the question is "is CI good"), then time, then the step that rose most.
  const fell = rows.filter(r => r.successDelta?.worse).length
  const slower = rows.filter(r => r.medianDelta?.worse).length
  const items = worseItems(ev, spec)
  const top = items.slice(0, 2).map(i => `${i.where} ${i.name}: ${count(i.now)} failed runs, ${i.before == null ? 'none before' : `was ${count(i.before)}`}`).join(' · ')
  const verdict: CiPage['verdict'] = fell > 0
    ? { tone: 'worse', strong: `Success fell on ${fell === rows.length && rows.length > 1 ? 'every one' : fell} of ${rows.length} pipeline${rows.length === 1 ? '' : 's'}`, rest: ` ${span(days)}.`, ...(top ? { detail: top } : {}) }
    : slower > 0
      ? { tone: 'worse', strong: `Runs got slower on ${slower} of ${rows.length} pipeline${rows.length === 1 ? '' : 's'}`, rest: ` ${span(days)}.`, ...(top ? { detail: top } : {}) }
      : items.length > 0
        ? { tone: 'worse', strong: `${items[0].where} ${items[0].name} failed more`, rest: ` ${span(days)}.`, ...(items.length > 1 ? { detail: top } : {}) }
        : { tone: 'quiet', strong: 'Nothing got worse', rest: ` than ${before(days)}.` }

  // By day: one small chart per pipeline, busiest first.
  const ser = (name: string, label: 'pipeline' | 'run_prefix', fmt: (v: number) => string, scale = 1, only?: string[]) =>
    (only ?? pipeNames).map(p => {
      const values = perDay(se, starts, name, r => !isAll(r.labels?.[label]) && shortPipeline(r.labels?.[label]) === p, scale)
      const w = weeks(values, days)
      const whole = name === 'ci_failures' ? groups.find(g => g.name === p)?.total ?? null : byPipe(name, p)?.value ?? null
      return { key: p, name: p, values: [...w.before, ...w.now], summary: whole == null ? '–' : fmt(name === 'ci_success_ratio' ? whole * 100 : whole) }
    })
  const order = rows.map(r => r.name)
  const trend: CiPage['trend'] = {
    days, ticks: nowTicks,
    success: se ? ser('ci_success_ratio', 'pipeline', v => `${(Math.round(v * 10) / 10).toFixed(1)}%`, 100, order) : [],
    time: se ? ser('ci_run_p50_seconds', 'pipeline', secondsText, 1, order) : [],
    fail: se ? ser('ci_failures', 'pipeline', v => count(v), 1, order.filter(p => groups.some(g => g.name === p))) : [],
    ...(seriesWhy ? { why: seriesWhy } : {}),
  }

  const failScale = Math.max(1, ...groups.flatMap(g => g.steps.map(s => Math.max(s.now, s.before ?? 0))))
  const method = [
    `Success, run time: the event ledger's CI runs (pipeline_seen kind=ci) finished in the window; queue: Prometheus, pods of ci-* and land-* runs; failures: failed runs by pipeline and step, a failed Go test a wall claims counted as its own row (${definitions(ev)}).`,
    `Window: ${span(days)}${range(ev.window?.from, ev.window?.to) ? ` (${range(ev.window?.from, ev.window?.to)})` : ''} against ${before(days)}${range(ev.previous_window?.from, ev.previous_window?.to) ? ` (${range(ev.previous_window?.from, ev.previous_window?.to)})` : ''}, days in America/Chicago.`,
    'Got worse: failure rows that rose, ranked by failures added over what it was, counted as at least ' + FAILURE_FLOOR + ', so a step that failed once before does not top the list.',
    'Where it fails: a step\'s count adds its own row and its tests\' rows; a run that failed two tests counts at each.',
    'Thresholds: not measured. The readout carries none for CI, so colour says only that something got worse (yellow) or failed (red).',
    'Merge flow: what each environment runs against main\'s commits that PROD lacks (GET /api/v1/delivery/released, /unreleased).',
  ]

  const worseAll = items
  const failuresEmpty = groups.length === 0 ? (spec.pipeline ? 'no failed run of this pipeline in the window' : 'no failed CI run in the window') : undefined
  return {
    sections, verdict, tiles,
    tilesMeta: `${scope.label} · ${range(ev.window?.from, ev.window?.to) ?? span(days)} against ${range(ev.previous_window?.from, ev.previous_window?.to) ?? before(days)}`,
    worse: { items: worseAll.slice(0, WORSE_ROWS), more: Math.max(0, worseAll.length - WORSE_ROWS), ...(worseAll.length ? {} : { empty: 'no step failed more than the window before' }) },
    pipelines: { rows, ...(rows.length ? {} : { empty: spec.pipeline ? 'no reading for this pipeline in the window' : 'no CI run finished in the window' }) },
    trend,
    flow: flowOf(reach, details),
    failures: { groups: groups.map(g => ({ name: g.name, steps: g.steps })), scale: failScale, ...(failuresEmpty ? { empty: failuresEmpty } : {}) },
    method, details,
  }
}

function definitions(ev: Evaluation): string {
  const seen = new Map<string, string>()
  for (const r of ev.readings ?? []) if (r.name.startsWith('ci_') && r.definition?.version && !seen.has(r.name)) seen.set(r.name, r.definition.version)
  return seen.size ? `definitions: ${[...seen].map(([n, v]) => `${n} v${v}`).join(', ')}` : 'definitions not served'
}

/** ready → main → STG → PROD from what each environment runs; the stretch each repository is stuck on, longest first. */
function flowOf(reach: Read<Reach> | undefined, details: string[]): CiPage['flow'] {
  const ready: CiStop = { key: 'ready', name: 'ready', value: null, note: 'no readout counts the ready branches yet' }
  if (!reach || !reach.ok) {
    const why = !reach ? 'not read yet' : plainReason(reach.reason).text
    if (reach && !reach.ok) { const raw = plainReason(reach.reason).raw; if (raw) details.push(raw) }
    return { stops: [ready, { key: 'main', name: 'main', value: null, note: why }, { key: 'stg', name: 'STG', value: null, note: why }, { key: 'prod', name: 'PROD', value: null, note: why }], lines: [], more: 0, meta: `what each environment runs: ${why}`, why }
  }
  const { released, unreleased } = reach.data
  const env = { stg: { places: 0, main: 0 }, prod: { places: 0, main: 0 } }
  const lines: (CiStopLine & { wait: number })[] = []
  for (const r of released.running) {
    if (r.environment === '' || r.reason || !r.commits) continue
    const e = r.environment === 'stg' ? env.stg : r.environment === 'prod' ? env.prod : null
    for (const [repo, commit] of Object.entries(r.commits)) {
      const u = unreleased[repo]
      if (!u?.ok || u.data.reason) continue
      const b = behindOf(commit, u.data)
      if (!b) continue
      if (e) { e.places++; if (b.behind === 0) e.main++ }
      if (b.behind === 0) continue
      const wait = b.oldest?.entered_main_at ? b.oldest.waiting_seconds : -1
      lines.push({ key: `${repo}@${r.deliverable}`, name: repo, at: `main → ${r.deliverable}`, reading: `${b.behind}${b.atLeast ? '+' : ''} behind${wait >= 0 ? ` · ${waitText(wait)}` : ''}`, wait })
    }
  }
  lines.sort((a, b) => b.wait - a.wait)
  const lacking = Object.values(unreleased).reduce((s, u) => s + (u.ok && !u.data.reason ? u.data.count ?? u.data.commits?.length ?? 0 : 0), 0)
  const atLeast = Object.values(unreleased).some(u => u.ok && u.data.complete === false)
  const stops: CiStop[] = [
    ready,
    { key: 'main', name: 'main', value: `${lacking}${atLeast ? '+' : ''}`, note: ' commits PROD does not run yet', ...(lacking > 0 ? { tone: 'warn' as const } : {}) },
    { key: 'stg', name: 'STG', value: `${env.stg.main} of ${env.stg.places}`, note: ' places run main' },
    { key: 'prod', name: 'PROD', value: `${env.prod.main} of ${env.prod.places}`, note: ' places run main' },
  ]
  const longest = lines.find(l => l.wait >= 0)
  const meta = lines.length === 0 ? 'every place read runs main' : `${lines.length} place${lines.length === 1 ? '' : 's'} behind main${longest ? ` · waiting longest: ${longest.name} on ${longest.at.replace('main → ', '')}, ${waitText(longest.wait)}` : ''}`
  return { stops, lines: lines.slice(0, FLOW_LINES).map(({ wait: _w, ...l }) => l), more: Math.max(0, lines.length - FLOW_LINES), meta }
}

/** A test name has no spaces: a zero-width break after each word inside it (a lower-case letter or digit before a
 *  capital, and after _ / . -) lets it wrap by its words on a phone instead of being cut or broken letter by letter. */
export function breakable(name: string): string {
  return name.replace(/([a-z0-9](?=[A-Z])|[_/.-])/g, '$1\u200b')
}
