import { type Evaluation, type Read, type Reading, NOT_MEASURED, pct, plainReason, rowsOf, secondsText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { LedgerLine } from './lineBlocks'
import { UI_PRESETS } from './blockRegistry'

/*
 * CI at a glance, worked out once for both faces (LANE-CIBRIEF-PAGE, task m_01M979QGHS): the CI page's tiles, headline
 * and Got worse, and the text face's ci-highlights rows, are this module's answer, so `get_brief as=text` and the page
 * carry the same numbers in the same order.
 *
 * Values are the page's own window (the evaluation readout over `days`); a target is the CI line's standard bound to
 * that reading (GET /api/v1/agentrt/ledger/lines/<CI_LINE>, standards[].reading), never the ledger's own
 * one-day score. Only a missed target colours the headline: the ledger sets no threshold on a change, and a measure
 * with no target stays out of the headline.
 */

/** The line whose standards hold the CI targets: the CI report's about_line in the block registry. */
export const CI_LINE = UI_PRESETS.find(p => p.id === 'ci')?.about_line ?? ''

export type CiTarget = { id: string; title: string; name: string; labels: Record<string, string>; target: number; better: 'higher' | 'lower' }

/** The CI line's standards bound to an evaluation reading with a target. */
export function ciTargetsOf(line: LedgerLine): CiTarget[] {
  const out: CiTarget[] = []
  for (const s of line.standards ?? []) {
    const r = s.reading
    if (!r?.name || typeof r.target !== 'number' || (r.source != null && r.source !== 'evaluation')) continue
    out.push({ id: s.id, title: s.title, name: r.name, labels: r.labels ?? {}, target: r.target, better: r.better === 'higher' ? 'higher' : 'lower' })
  }
  return out
}

/** The target bound to this reading row: same name, and every label the standard names equal. */
export function targetOf(targets: readonly CiTarget[], r: Reading | undefined): CiTarget | undefined {
  if (!r) return undefined
  return targets.find(t => t.name === r.name && Object.entries(t.labels).every(([k, v]) => r.labels?.[k] === v))
}

/** A CI pipeline's or run's short name: bifrost-ci-platform and ci-platform are platform. */
export function shortPipeline(label: string | undefined): string {
  return (label ?? '').replace(/^bifrost-/, '').replace(/^ci-/, '') || '?'
}

/** A failed step as people say it: the run's reason without its "reason:" prefix, a timeout as "timed out", and a run
 *  with no failed step recorded as "step not recorded". */
export function stepName(label: string | undefined): string {
  const s = (label ?? '?').replace(/^reason:/, '')
  return s === 'PipelineRunTimeout' ? 'timed out' : s === 'unrecorded' ? 'step not recorded' : s
}

export type GlanceKey = 'success' | 'time' | 'prod' | 'failed' | 'queue'

export type GlanceMeasure = {
  key: GlanceKey
  /** "Success · platform", "Run time", "Main → PROD", "Failed runs", "Queue". */
  label: string
  /** Whose number it is: "platform", "all pipelines", "every repository". */
  where: string
  value: number | null
  unit: 'ratio' | 'seconds' | 'count'
  /** The value as text; null: not measured, with why. */
  text: string | null
  why?: string
  /** The same measure over the window before, as text, or why there is none. */
  before: string
  /** The change against the window before ("−1.9 pts", "+50s"); worse when it moved away from good. */
  change?: { text: string; worse: boolean }
  target?: { id: string; value: number; text: string; better: 'higher' | 'lower'; missed: boolean }
  /** The second line: the other rows behind the number ("all pipelines 94.4% (−2.4)", "platform 253 · the others 92"). */
  also?: string
  /** How it is counted, for the tile's i and the text face's note. */
  info: string
  samples?: number
}

export type WorseTest = { name: string; now: number; before: number | null; added: number }
export type WorseStep = { key: string; where: string; name: string; now: number; before: number | null; added: number; tests: WorseTest[] }

export type CiGlance = {
  measures: GlanceMeasure[]
  headline: { tone: 'worse' | 'quiet'; strong: string; rest: string; detail?: string }
  /** Steps whose failed runs rose, the most added first, each with its tests that rose. */
  worse: WorseStep[]
  /** Why there are no targets, when the ledger was not read. */
  targetsWhy?: string
}

/** Rows Got worse shows before "more", on the page and in the text face alike. */
export const WORSE_ROWS = 6

const count = (n: number) => Math.round(n).toLocaleString('en-US')
export const pts = (d: number) => `${d > 0 ? '+' : '−'}${(Math.round(Math.abs(d) * 1000) / 10).toFixed(1)} pts`
export const signedSeconds = (d: number) => `${d > 0 ? '+' : '−'}${secondsText(d)}`
export const span = (days: number) => (days === 7 ? 'this week' : days === 1 ? 'the last day' : `the last ${days} days`)
export const before = (days: number) => (days === 7 ? 'the week before' : days === 1 ? 'the day before' : `the ${days} days before`)

const valueOf = (unit: GlanceMeasure['unit'], v: number) => (unit === 'ratio' ? pct(v) : unit === 'seconds' ? secondsText(v) : count(v))
const changeOf = (unit: GlanceMeasure['unit'], d: number) => (unit === 'ratio' ? pts(d) : unit === 'seconds' ? signedSeconds(d) : `${d > 0 ? '+' : '−'}${count(Math.abs(d))}`)
const same = (unit: GlanceMeasure['unit'], d: number) => Math.abs(d) < (unit === 'ratio' ? 0.0005 : 0.5)

/** One reading row as a measure: its value, the window before, the change and its target. */
function measureOf(key: GlanceKey, label: string, where: string, r: Reading | undefined, targets: readonly CiTarget[], days: number, info: string, whyNone: string): GlanceMeasure {
  const unit: GlanceMeasure['unit'] = r?.unit === 'ratio' ? 'ratio' : r?.unit === 'count' ? 'count' : 'seconds'
  const base = { key, label, where, unit, info, ...(r?.samples != null ? { samples: r.samples } : {}) }
  const t = targetOf(targets, r)
  if (!r || r.value == null) {
    const why = !r ? whyNone : r.status === 'too_few' ? `too few runs (${r.samples ?? 0})` : plainReason(r.note ?? 'no value in the window').text
    return { ...base, value: null, text: null, why, before: NOT_MEASURED, ...(t ? { target: { id: t.id, value: t.target, text: valueOf(unit, t.target), better: t.better, missed: false } } : {}) }
  }
  const higher = unit === 'ratio'
  let change: GlanceMeasure['change']
  let was: string
  if (r.prev_status === 'absent' || r.prev_status === undefined) was = `none ${before(days)}`
  else if (r.prev == null) was = r.prev_status === 'too_few' ? 'too few before' : NOT_MEASURED
  else {
    was = valueOf(unit, r.prev)
    const d = r.value - r.prev
    change = same(unit, d) ? { text: 'same', worse: false } : { text: changeOf(unit, d), worse: higher ? d < 0 : d > 0 }
  }
  const target = t ? { id: t.id, value: t.target, text: valueOf(unit, t.target), better: t.better, missed: t.better === 'higher' ? r.value < t.target : r.value > t.target } : undefined
  return { ...base, value: r.value, text: valueOf(unit, r.value), before: was, ...(change ? { change } : {}), ...(target ? { target } : {}) }
}

type Group = { name: string; total: number; before: number }

/** Failure rows of the scope, each test row (task/Test) folded under its task. */
function failureSteps(ev: Evaluation, spec: BriefSpec): { steps: WorseStep[]; groups: Group[] } {
  const steps = new Map<string, WorseStep>()
  for (const r of rowsOf(ev, 'ci_failures')) {
    const p = shortPipeline(r.labels?.pipeline)
    if ((spec.pipeline && p !== spec.pipeline) || r.value == null) continue
    const label = r.labels?.failed_task ?? '?'
    const slash = label.startsWith('reason:') ? -1 : label.indexOf('/')
    const task = slash > 0 ? label.slice(0, slash) : label
    // absent: the step had no failed run the window before (0); a row only before has no row now and is not here.
    const was = r.prev_status === 'absent' ? 0 : r.prev ?? null
    const key = `${p}/${task}`
    const s = steps.get(key) ?? { key, where: p, name: stepName(task), now: 0, before: 0, added: 0, tests: [] }
    s.now += r.value
    s.before = s.before == null || was == null ? null : s.before + was
    if (slash > 0) s.tests.push({ name: label.slice(slash + 1), now: r.value, before: was, added: r.value - (was ?? r.value) })
    steps.set(key, s)
  }
  const list = [...steps.values()].map(s => ({ ...s, added: s.before == null ? 0 : s.now - s.before, tests: s.tests.sort((a, b) => b.added - a.added || b.now - a.now) }))
  const groups = new Map<string, Group>()
  for (const s of list) {
    const g = groups.get(s.where) ?? { name: s.where, total: 0, before: 0 }
    g.total += s.now
    g.before += s.before ?? 0
    groups.set(s.where, g)
  }
  return { steps: list, groups: [...groups.values()].sort((a, b) => b.total - a.total) }
}

/** A fixed step: it failed in the window before and not once in this one. */
export type FixedStep = { key: string; where: string; name: string; before: number }

/**
 * The steps that failed the window before and not at all in this one (CI line m_01M97QKVJ4: the Fixed group). The
 * compare read has no row for them (a row only before has no row now), so they are the same reading over both windows
 * (`two`, days × 2) less this one: a step in `two` with no row now failed only before, all its count before.
 */
export function fixedSteps(ev: Evaluation, two: Evaluation, spec: BriefSpec): FixedStep[] {
  const now = new Set(failureSteps(ev, spec).steps.map(s => s.key))
  return failureSteps(two, spec).steps.filter(s => !now.has(s.key) && s.now > 0)
    .map(s => ({ key: s.key, where: s.where, name: s.name, before: s.now }))
    .sort((a, b) => b.before - a.before || a.key.localeCompare(b.key))
}

/** The steps whose failed runs rose, by failed runs added, most first. */
export function worseSteps(ev: Evaluation, spec: BriefSpec): WorseStep[] {
  return failureSteps(ev, spec).steps.filter(s => s.added > 0).map(s => ({ ...s, tests: s.tests.filter(t => t.added > 0) })).sort((a, b) => b.added - a.added || b.now - a.now)
}

export function ciGlance(ev: Evaluation, spec: BriefSpec, targetsRead: Read<CiTarget[]> | undefined): CiGlance {
  const days = spec.days
  const targets = targetsRead?.ok ? targetsRead.data : []
  const targetsWhy = !targetsRead ? 'the CI line\'s targets are not read yet' : !targetsRead.ok ? `the CI line's targets not read: ${plainReason(targetsRead.reason).text}` : undefined
  const scoped = spec.pipeline
  const byPipe = (name: string, label: 'pipeline' | 'run_prefix', p: string) => rowsOf(ev, name).find(r => (p === 'all' ? r.labels?.[label] === 'all' : shortPipeline(r.labels?.[label]) === p))

  // Success: the pipeline the address names; else the one the CI line set a success target on, all pipelines beside it.
  const successTarget = targets.find(t => t.name === 'ci_success_ratio' && t.labels.pipeline)
  const successPipe = scoped ?? (successTarget ? shortPipeline(successTarget.labels.pipeline) : 'all')
  const sRow = byPipe('ci_success_ratio', 'pipeline', successPipe)
  const success = measureOf('success', successPipe === 'all' ? 'Success' : `Success · ${successPipe}`, successPipe === 'all' ? 'all pipelines' : successPipe, sRow, targets, days,
    'Runs that succeeded over runs that finished in the window (the event ledger\'s CI runs), against the same reading of the window before. The target is the CI line\'s standard on this reading.',
    `no ${successPipe === 'all' ? 'all-pipelines' : successPipe} row in the readout`)
  const sAll = successPipe === 'all' ? undefined : byPipe('ci_success_ratio', 'pipeline', 'all')
  if (sAll?.value != null) success.also = `all pipelines ${pct(sAll.value)}${sAll.prev != null && sAll.prev_status === 'ok' ? ` (${pts(sAll.value - sAll.prev).replace(' pts', '')})` : ''}`
  else if (sRow?.samples != null) success.also = `${count(sRow.samples)} runs`

  const timeWhere = scoped ?? 'all'
  const time = measureOf('time', 'Run time', timeWhere === 'all' ? 'all pipelines' : timeWhere, byPipe('ci_run_p50_seconds', 'pipeline', timeWhere), targets, days,
    'The median time from a run\'s start to its end, against the same reading of the window before.', `no ${timeWhere === 'all' ? 'all-pipelines' : timeWhere} row in the readout`)
  time.also = `${time.where}, median${time.target ? '' : ' · no target set'}`

  const prodRow = rowsOf(ev, 'main_to_prod_p50_seconds')[0]
  const prod = measureOf('prod', 'Main → PROD', 'every repository', prodRow, targets, days,
    'The median time from a commit reaching main to its first PROD deploy, deployed commits only; every repository together, so a pipeline on the address does not narrow it.', 'no reading in the readout')
  prod.also = `median${prodRow?.samples != null ? `, ${count(prodRow.samples)} commits` : ''}${prod.target ? '' : ' · no target set'}`

  const { groups } = failureSteps(ev, spec)
  const total = groups.reduce((s, g) => s + g.total, 0)
  const totalBefore = groups.reduce((s, g) => s + g.before, 0)
  const failed: GlanceMeasure = {
    key: 'failed', label: 'Failed runs', where: scoped ?? 'every pipeline', value: total, unit: 'count', text: count(total),
    before: groups.length ? `${count(totalBefore)} on the same steps` : `none ${before(days)}`,
    ...(groups.length && totalBefore !== total ? { change: { text: changeOf('count', total - totalBefore), worse: total > totalBefore } } : {}),
    info: 'Failed runs by the step that failed, every step added up; a run that failed at two steps counts at each. The window before counts the same steps: a step that failed only then has no row now.',
  }
  if (groups.length > 1) failed.also = `${groups[0].name} ${count(groups[0].total)}, was ${count(groups[0].before)} · the others ${count(total - groups[0].total)}`
  else if (groups.length === 1) failed.also = `${groups[0].name}, was ${count(groups[0].before)}`
  else failed.also = 'no failed run'

  const measures = [success, time, prod, failed]
  // Queue takes a place only when it has a value (task m_01M979QGHS point 3).
  const queueRow = byPipe('ci_queue_p50_seconds', 'run_prefix', scoped ?? 'all')
  if (queueRow?.value != null) {
    const queue = measureOf('queue', 'Queue', scoped ?? 'ci-* and land-* runs', queueRow, targets, days, 'The median wait from a run\'s pods being created to their start (Prometheus).', '')
    queue.also = `${queue.where}, median wait${queue.target ? '' : ' · no target set'}`
    measures.push(queue)
  }

  const worse = worseSteps(ev, spec)
  const most = worse[0]
  const detail = most ? `most added: ${most.where} ${most.name} +${count(most.added)} (was ${count(most.before ?? 0)})` : undefined
  const sentence = (m: GlanceMeasure) => `${m.key === 'success' ? `${m.where === 'all pipelines' ? 'CI' : cap(m.where)} success` : m.label} ${m.text}`
  const targeted = measures.filter(m => m.target && m.value != null)
  const missed = targeted.filter(m => m.target!.missed)
  const headline: CiGlance['headline'] = missed.length
    ? { tone: 'worse', strong: missed.map(m => `${sentence(m)}, ${m.target!.better === 'higher' ? 'below' : 'over'} its ${m.target!.text} target`).join('; '), rest: ` ${span(days)}.`, ...(detail ? { detail } : {}) }
    : targeted.length
      ? { tone: 'quiet', strong: `${targeted.map(sentence).join(', ')}: ${targeted.length === 1 ? 'on its target' : 'on their targets'}`, rest: ` ${span(days)}.`, ...(detail ? { detail } : {}) }
      : { tone: 'quiet', strong: 'No CI target to judge by', rest: targetsWhy ? ` (${targetsWhy}).` : ` ${span(days)}.`, ...(detail ? { detail } : {}) }
  return { measures, headline, worse, ...(targetsWhy ? { targetsWhy } : {}) }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The measure's change and target as one line: "−1.9 pts · target 95.0%". */
export function changeLine(m: GlanceMeasure): string {
  const parts = [m.change ? (m.change.text === 'same' ? `same as ${m.before}` : `${m.change.text} from ${m.before}`) : m.before]
  parts.push(m.target ? `target ${m.target.text}` : '')
  return parts.filter(Boolean).join(' · ')
}
