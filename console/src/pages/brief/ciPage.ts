import { type Evaluation, type Read, type Reading, NOT_MEASURED, pct, plainReason, rowsOf, secondsText } from './briefCells'
import { type CiTarget, type GlanceMeasure, WORSE_ROWS, before, changeLine, ciGlance, pts, shortPipeline, signedSeconds as signed, span, stepName } from './ciGlance'
import type { BriefSpec, CiSectionId } from './briefSpec'
import { CI_BLOCKS } from './ciBlocks'
import { type Reach, behindAt, waitText } from './reachBlock'
import { CT_DAY } from './briefKit'

/*
 * The CI page: the five ci-* blocks drawn as six named sections (At a glance, Got worse, Pipelines, By day, Merge flow,
 * Where it fails) for an address that names all five. Every number is a reading's own value or a plain sum of one
 * reading's rows, which the section's i names; the text face keeps the five blocks as they are.
 */

export type DayValue = number | 'few' | null
export type Tone = 'worse' | 'bad'

export type CiTile = {
  key: GlanceMeasure['key']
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
  /** The CI line's target on this reading, and whether this window missed it. */
  target?: { text: string; missed: boolean; value: number; better: 'higher' | 'lower' }
}

export type CiCompare = { key: string; where: string; name: string; now: number; before: number | null; added: number; tests: { name: string; now: number; before: number | null; added: number }[] }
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
  worse: { items: CiCompare[]; more: number; empty?: string; nowLabel: string; beforeLabel: string }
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

/** The page's sections in order: briefSpec's CI_SECTIONS, kept here as a type-checked copy so that this file imports no
 *  value from briefSpec (briefSpec → blockModules → ciSections → here would be a cycle at load). */
const PAGE_SECTIONS = ['glance', 'worse', 'pipelines', 'trend', 'flow', 'failures'] as const satisfies readonly CiSectionId[]

export const CI_SECTION_TITLES: Record<CiSectionId, string> = {
  glance: 'At a glance', worse: 'Got worse', pipelines: 'Pipelines', trend: 'By day', flow: 'Merge flow', failures: 'Where it fails',
}

/** Rows Merge flow shows before "more"; Got worse's is ciGlance's WORSE_ROWS, the text face's too. */
export { WORSE_ROWS }
export const FLOW_LINES = 6

/** The landing and deploy readings Merge flow reads besides the CI blocks' own (I39). */
export const CI_FLOW_READINGS = ['ready_queue_length', 'ready_queue_oldest_seconds', 'ready_to_main_p50_seconds', 'main_to_stg_p50_seconds', 'stg_deploys']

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
const CT_WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short' })
const CT_MD = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric' })

const range = (from?: string, to?: string) => {
  if (!from || !to) return null
  const a = CT_DAY.format(new Date(from))
  const b = CT_DAY.format(new Date(new Date(to).getTime() - 1))
  return a === b ? a : `${a} – ${b}`
}

const count = (n: number) => n.toLocaleString('en-US')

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
    if ((spec.pipeline && p !== spec.pipeline) || !r.value) continue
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

export function ciPage(spec: BriefSpec, evaluation: Read<Evaluation>, series: Read<Evaluation> | undefined, reach: Read<Reach> | undefined, targets?: Read<CiTarget[]>): CiPage {
  const days = spec.days
  // One day has no days to draw: By day leaves the page and the tiles keep no small line (task m_01M979QGHS point 6).
  const sections = (spec.ciPart ?? [...PAGE_SECTIONS]).filter(id => days > 1 || id !== 'trend' || spec.ciPart?.length === 1)
  const details: string[] = []
  const scope = scopeOf(spec)
  const empty: CiPage = {
    sections, verdict: { tone: 'quiet', strong: '', rest: '' }, tiles: [], tilesMeta: '', worse: { items: [], more: 0, ...windowLabels(days) }, pipelines: { rows: [] },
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

  const spark = (values: DayValue[], label: string, floor?: number): CiTile['spark'] => {
    if (!se || days === 1) return undefined
    const w = weeks(values, days)
    return { ...w, ...(floor != null ? { floor } : {}), label, caption: `by day, ${before(days)} dashed` }
  }
  const glance = ciGlance(ev, spec, targets)
  const pipeOf = (m: GlanceMeasure) => (m.where === 'all pipelines' || m.where === 'every pipeline' ? 'all' : m.where)
  const matchPipe = (p: string) => (r: Reading) => (p === 'all' ? isAll(r.labels?.pipeline) : shortPipeline(r.labels?.pipeline) === p)
  const groups = failureGroups(ev, spec)
  const sparkOf = (m: GlanceMeasure): CiTile['spark'] => {
    if (m.key === 'success') {
      const success = perDay(se, starts, 'ci_success_ratio', matchPipe(pipeOf(m)), 100)
      const lowest = Math.min(100, ...success.filter((v): v is number => typeof v === 'number'))
      return spark(success, `${m.label} by day`, Math.max(0, Math.floor(lowest / 10) * 10 - 10))
    }
    if (m.key === 'time') return spark(perDay(se, starts, 'ci_run_p50_seconds', matchPipe(pipeOf(m))), 'Median run time by day')
    if (m.key === 'queue') return spark(perDay(se, starts, 'ci_queue_p50_seconds', r => scope.match(r.labels?.run_prefix)), 'Queue wait by day')
    if (m.key === 'failed') return spark(perDay(se, starts, 'ci_failures', r => !spec.pipeline || shortPipeline(r.labels?.pipeline) === spec.pipeline), 'Failed runs by day')
    return undefined
  }
  const tiles: CiTile[] = glance.measures.map(m => {
    const sp = sparkOf(m)
    const base = { key: m.key, label: m.label, sub: m.also ?? m.where, shortSub: m.where, info: m.info, ...(sp ? { spark: sp } : {}), ...(m.target ? { target: { text: m.target.text, missed: m.target.missed, value: m.target.value, better: m.target.better } } : {}) }
    if (m.text == null) return { ...base, value: null, ...(m.why ? { why: m.why } : {}) }
    const short = m.change ? m.change.text : m.before
    const tone = m.key === 'failed' ? ('bad' as const) : ('worse' as const)
    return {
      ...base, value: m.text,
      delta: { text: changeLine(m), short: m.target ? `${short} · target ${m.target.text}` : short, ...(m.change?.worse ? { tone } : {}) },
      ...(m.target?.missed ? { tone: 'bad' as const } : m.key === 'failed' && (m.value ?? 0) > 0 ? { tone: 'bad' as const } : {}),
    }
  })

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

  // The headline: only a missed target is yellow; a measure with no target stays out of it (point 2).
  const verdict: CiPage['verdict'] = glance.headline
  const items: CiCompare[] = glance.worse.map(w => ({ ...w, where: w.tests.length ? `${w.where} · most: ${w.tests[0].name} +${count(w.tests[0].added)}` : w.where }))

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
    `Got worse: steps whose failed runs rose against ${before(days)}, the most failed runs added first; a step's tests are counted under it, and the test that rose most is named beside it.`,
    'Where it fails: a step\'s count adds its own row and its tests\' rows; a run that failed two tests counts at each.',
    `Targets: the CI line's standards on these readings (${CI_TARGET_IDS(glance)}), judged on this window's value, not on the ledger's one-day score. No threshold on a change is set, so the headline is yellow only for a missed target; a change for the worse is yellow on its own tile.${glance.targetsWhy ? ` ${glance.targetsWhy}.` : ''}`,
    'Merge flow: ready is the landing queue (ready_queue_length, ready_queue_oldest_seconds, ready_to_main_p50_seconds); STG and PROD, what each environment runs against main (GET /api/v1/delivery/released, /unreleased) with the main → STG and main → PROD medians. Trade PROD is released by the Owner, so a place waiting on it is not counted as stuck.',
    'By day: the number at a small chart\'s top left is the top of its scale, the highest day of either window; on the right, the whole window\'s reading.',
  ]

  const failuresEmpty = groups.length === 0 ? (spec.pipeline ? 'no failed run of this pipeline in the window' : 'no failed CI run in the window') : undefined
  return {
    sections, verdict, tiles,
    tilesMeta: `${scope.label} · ${range(ev.window?.from, ev.window?.to) ?? span(days)} against ${range(ev.previous_window?.from, ev.previous_window?.to) ?? before(days)}`,
    worse: { items: items.slice(0, WORSE_ROWS), more: Math.max(0, items.length - WORSE_ROWS), ...windowLabels(days), ...(items.length ? {} : { empty: `no step failed more than ${before(days)}` }) },
    pipelines: { rows, ...(rows.length ? {} : { empty: spec.pipeline ? 'no reading for this pipeline in the window' : 'no CI run finished in the window' }) },
    trend,
    flow: flowOf(reach, details, ev),
    failures: { groups: groups.map(g => ({ name: g.name, steps: g.steps })), scale: failScale, ...(failuresEmpty ? { empty: failuresEmpty } : {}) },
    method, details,
  }
}

const CI_TARGET_IDS = (g: ReturnType<typeof ciGlance>) => {
  const ids = g.measures.filter(m => m.target).map(m => `${m.target!.id.replace(/^.*\//, '')} ${m.label} ${m.target!.text}`)
  return ids.length ? ids.join(', ') : 'none read'
}

/** Got worse's legend follows the window (point 6). */
function windowLabels(days: number): { nowLabel: string; beforeLabel: string } {
  return days === 7 ? { nowLabel: 'this week', beforeLabel: 'week before' } : days === 1 ? { nowLabel: 'last day', beforeLabel: 'day before' } : { nowLabel: `last ${days} days`, beforeLabel: `${days} days before` }
}

function definitions(ev: Evaluation): string {
  const seen = new Map<string, string>()
  for (const r of ev.readings ?? []) if ((r.name.startsWith('ci_') || r.name === 'main_to_prod_p50_seconds') && r.definition?.version && !seen.has(r.name)) seen.set(r.name, r.definition.version)
  return seen.size ? `definitions: ${[...seen].map(([n, v]) => `${n} v${v}`).join(', ')}` : 'definitions not served'
}

/** Trade PROD is released by the Owner (CORE-1): a place waiting on it waits for him, it is not stuck. */
const ownerReleases = (deliverable: string, environment: string) => environment === 'prod' && deliverable.startsWith('trade-')

/** ready → main → STG → PROD: the landing queue from its readings (I39), each environment from what it runs, with the
 *  medians between; the places behind main, stuck ones first (longest wait first), those waiting on the Owner after. */
function flowOf(reach: Read<Reach> | undefined, details: string[], ev: Evaluation): CiPage['flow'] {
  const all = (name: string) => rowsOf(ev, name).find(r => !r.labels?.repo || r.labels.repo === 'all')
  const median = (name: string) => { const r = all(name); return r?.value != null ? secondsText(r.value) : null }
  const queue = all('ready_queue_length')
  const oldest = all('ready_queue_oldest_seconds')
  const landing = median('ready_to_main_p50_seconds')
  const ready: CiStop = queue?.value != null
    ? { key: 'ready', name: 'ready', value: count(queue.value), note: ` waiting to land${queue.value > 0 && oldest?.value ? ` · oldest ${secondsText(oldest.value)}` : ''}${landing ? ` · ready → main ${landing} median` : ''}`, ...(queue.value > 0 ? { tone: 'warn' as const } : {}) }
    : { key: 'ready', name: 'ready', value: null, note: queue ? plainReason(queue.note ?? 'no value in the window').text : 'the landing readings are not read' }
  const toStg = median('main_to_stg_p50_seconds')
  const toProd = median('main_to_prod_p50_seconds')
  const deploys = rowsOf(ev, 'stg_deploys')[0]?.value
  const stgNote = `${toStg ? ` · main → STG ${toStg} median` : ''}${deploys != null ? `, ${count(deploys)} deploys` : ''}`
  const prodNote = toProd ? ` · main → PROD ${toProd} median` : ''
  if (!reach || !reach.ok) {
    const why = !reach ? 'not read yet' : plainReason(reach.reason).text
    if (reach && !reach.ok) { const raw = plainReason(reach.reason).raw; if (raw) details.push(raw) }
    return { stops: [ready, { key: 'main', name: 'main', value: null, note: why }, { key: 'stg', name: 'STG', value: null, note: `${why}${stgNote}` }, { key: 'prod', name: 'PROD', value: null, note: `${why}${prodNote}` }], lines: [], more: 0, meta: `what each environment runs: ${why}`, why }
  }
  const { released, unreleased } = reach.data
  const env = { stg: { places: 0, main: 0 }, prod: { places: 0, main: 0 } }
  const lines: (CiStopLine & { wait: number; owner: boolean })[] = []
  // A place whose read failed is counted as not read, never as one that runs main (LAW-8).
  let unread = 0, read = 0
  for (const r of released.running) {
    if (r.environment === '') continue
    if (r.reason || !r.commits) { unread++; continue }
    const e = r.environment === 'stg' ? env.stg : r.environment === 'prod' ? env.prod : null
    for (const repo of Object.keys(r.commits)) {
      const u = unreleased[repo]
      const b = u?.ok && !u.data.reason ? behindAt(r.deliverable, u.data) : ''
      if (typeof b === 'string') { unread++; continue }
      read++
      if (e) { e.places++; if (b.behind === 0) e.main++ }
      if (b.behind === 0) continue
      const wait = b.oldest?.entered_main_at ? b.oldest.waiting_seconds : -1
      const owner = ownerReleases(r.deliverable, r.environment)
      lines.push({ key: `${repo}@${r.deliverable}`, name: repo, at: `main → ${r.deliverable}`, reading: `${b.behind}${b.atLeast ? '+' : ''} behind${wait >= 0 ? ` · ${waitText(wait)}` : ''}${owner ? ' · waits on the Owner\'s release' : ''}`, wait, owner })
    }
  }
  lines.sort((a, b) => Number(a.owner) - Number(b.owner) || b.wait - a.wait)
  const lacking = Object.values(unreleased).reduce((s, u) => s + (u.ok && !u.data.reason ? u.data.count ?? u.data.commits?.length ?? 0 : 0), 0)
  const atLeast = Object.values(unreleased).some(u => u.ok && u.data.complete === false)
  const stops: CiStop[] = [
    ready,
    { key: 'main', name: 'main', value: `${lacking}${atLeast ? '+' : ''}`, note: ' commits PROD does not run yet' },
    { key: 'stg', name: 'STG', value: `${env.stg.main} of ${env.stg.places}`, note: ` places run main${stgNote}` },
    { key: 'prod', name: 'PROD', value: `${env.prod.main} of ${env.prod.places}`, note: ` places run main${prodNote}` },
  ]
  const stuck = lines.filter(l => !l.owner)
  const owner = lines.length - stuck.length
  const longest = stuck.find(l => l.wait >= 0)
  const dark = unread ? `${unread} place${unread === 1 ? '' : 's'} not read` : ''
  const meta = lines.length === 0
    ? (read === 0 ? dark || 'no place was named' : ['every place read runs main', dark].filter(Boolean).join(' · '))
    : [stuck.length ? `${stuck.length} place${stuck.length === 1 ? '' : 's'} behind main${longest ? ` · waiting longest: ${longest.name} on ${longest.at.replace('main → ', '')}, ${waitText(longest.wait)}` : ''}` : dark ? 'no place read is stuck' : 'nothing stuck', dark,
       owner ? `${owner} wait${owner === 1 ? 's' : ''} on the Owner's Trade PROD release` : ''].filter(Boolean).join(' · ')
  return { stops, lines: lines.slice(0, FLOW_LINES).map(({ wait: _w, owner: _o, ...l }) => l), more: Math.max(0, lines.length - FLOW_LINES), meta }
}

/** A test name has no spaces: a zero-width break after each word inside it (a lower-case letter or digit before a
 *  capital, and after _ / . -) lets it wrap by its words on a phone instead of being cut or broken letter by letter. */
export function breakable(name: string): string {
  return name.replace(/([a-z0-9](?=[A-Z])|[_/.-])/g, '$1\u200b')
}
