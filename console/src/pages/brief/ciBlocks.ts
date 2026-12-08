import { type Block, type BriefSources, type Evaluation, deltaText, plainReason, prevText, rowsOf, valueText, NOT_MEASURED } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { CI_LINE, WORSE_ROWS, ciGlance, shortPipeline, stepName } from './ciGlance'
import { defineBlocks } from './blockRegistry'
import { blockModule } from './blockModule'

/*
 * The CI blocks: runs and success, run time, queue, where CI fails, and what stands out, each from the evaluation
 * readings against the window before. A failed evaluation read empties each with its reason.
 */

export const CI_BLOCKS = defineBlocks('ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures')
export type CiBlockId = (typeof CI_BLOCKS)[number]

export const CI_READINGS: Record<CiBlockId, string[]> = {
  'ci-runs': ['ci_success_ratio'],
  'ci-duration': ['ci_run_p50_seconds'],
  'ci-queue': ['ci_queue_p50_seconds'],
  'ci-failures': ['ci_failures'],
  'ci-highlights': ['ci_success_ratio', 'ci_run_p50_seconds', 'main_to_prod_p50_seconds', 'ci_queue_p50_seconds', 'ci_failures'],
}

function inScope(label: string | undefined, spec: BriefSpec): boolean {
  return spec.pipeline == null || shortPipeline(label) === spec.pipeline
}

/** The rows whose change is for the worse, as "name change". */
function worseLead(rows: Block['rows']): string | undefined {
  const worse = rows.filter(r => r.at(-1)?.tone === 'down').map(r => `${r[0].text} ${r.at(-1)!.text}`)
  return worse.length ? `Worse than before: ${worse.join(', ')}` : undefined
}

function ciBlock(id: CiBlockId, ev: Evaluation, spec: BriefSpec, sources?: BriefSources): Block {
  const src = 'evaluation readings, the window before beside each'
  const none = (what: string) => (spec.pipeline ? 'no reading for this pipeline in the window' : what)
  if (id === 'ci-highlights') return highlightsBlock(ev, spec, sources)
  if (id === 'ci-runs') {
    const rs = rowsOf(ev, 'ci_success_ratio').filter(r => inScope(r.labels?.pipeline, spec))
    return {
      id, title: 'CI runs and success', columns: ['Pipeline', 'Runs', 'Success', 'Before', 'Change'], source: src,
      rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, { text: String(r.samples ?? 0) }, valueText(r), prevText(r), deltaText(r, false)]),
      ...(rs.length ? {} : { empty: none('no CI run finished in the window') }),
    }
  }
  if (id === 'ci-duration') {
    const rs = rowsOf(ev, 'ci_run_p50_seconds').filter(r => inScope(r.labels?.pipeline, spec))
    return {
      id, title: 'CI run time (median)', columns: ['Pipeline', 'Median', 'Before', 'Change'], source: src,
      rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, valueText(r), prevText(r), deltaText(r, true)]),
      ...(rs.length ? {} : { empty: none('no CI run finished in the window') }),
    }
  }
  if (id === 'ci-queue') {
    const rs = rowsOf(ev, 'ci_queue_p50_seconds').filter(r => inScope(r.labels?.run_prefix, spec))
    return {
      id, title: 'CI queue before start (median)', columns: ['Runs', 'Median wait', 'Before', 'Change'], source: src,
      rows: rs.map(r => [{ text: shortPipeline(r.labels?.run_prefix) }, valueText(r), prevText(r), deltaText(r, true)]),
      ...(rs.length ? {} : { empty: none('no queue reading in the window') }),
    }
  }
  const rs = rowsOf(ev, 'ci_failures').filter(r => inScope(r.labels?.pipeline, spec)).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  return {
    id, title: 'Where CI fails', columns: ['Pipeline', 'Failed step', 'Runs', 'Before'], source: src,
    // "PIPELINE" holds its heading at 26%; the step takes 43% and folds a long test name inside a word only when it must.
    cols: [{ width: '26%' }, { width: '43%', role: 'wrap', wrap: 'word' }],
    rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, { text: stepName(r.labels?.failed_task), ...(r.labels?.failed_task?.startsWith('reason:') ? { title: r.labels.failed_task } : {}) }, valueText(r), prevText(r)]),
    ...(rs.length ? {} : { empty: none('no failed CI run in the window') }),
  }
}

/**
 * "Is anything wrong with CI": the CI page's At a glance and Got worse as rows (ciGlance, the page's own algorithm),
 * so this text face and the page say the same numbers in the same order: Success, Run time, Main → PROD, Failed runs
 * (and Queue when it has a value), each with the window before, the change and the CI line's target; then the steps
 * whose failed runs rose, the most added first, their tests that rose under them as a note.
 */
function highlightsBlock(ev: Evaluation, spec: BriefSpec, src?: BriefSources): Block {
  const g = ciGlance(ev, spec, src?.ciTargets)
  const base = { id: 'ci-highlights' as const, nameSubInText: true as const, title: 'What stands out in CI', columns: ['Where', 'Now', 'Before', 'Change', 'Target'], cols: [{ width: '52%', wrap: 'word' as const }], source: `evaluation readings, each against the window before; targets: the CI line's standards (GET /api/v1/agentrt/ledger/lines/${CI_LINE})` }
  const rows: Block['rows'] = g.measures.map(m => [
    { text: m.label, sub: m.where },
    m.text == null ? { text: NOT_MEASURED, tone: 'muted' as const, ...(m.why ? { title: m.why } : {}) } : { text: m.text },
    { text: m.before },
    m.change ? { text: m.change.text, ...(m.change.worse ? { tone: 'down' as const } : {}) } : { text: '–', title: 'no window before to compare' },
    m.target ? { text: `${m.target.text} ${m.value == null ? '' : m.target.missed ? 'missed' : 'met'}`.trim(), ...(m.target.missed ? { tone: 'down' as const } : {}) } : { text: '–', title: 'no target set' },
  ])
  const shown = g.worse.slice(0, WORSE_ROWS)
  for (const w of shown)
    rows.push([{ text: `${w.where} · ${w.name}`, sub: 'Failed runs' }, { text: w.now.toLocaleString('en-US') }, { text: w.before == null ? '–' : w.before.toLocaleString('en-US') }, { text: `+${w.added.toLocaleString('en-US')}`, tone: 'down' as const, sub: w.before ? `+${Math.round((w.added / w.before) * 100)}%` : 'new' }, { text: '–', title: 'no target set' }])
  const tests = shown.filter(w => w.tests.length).map(w => `${w.where} · ${w.name}: ${w.tests.map(t => `${t.name} +${t.added}`).join(', ')}`)
  const notes = [
    ...(g.headline.detail ? [g.headline.detail] : []),
    ...(g.worse.length > shown.length ? [`${g.worse.length - shown.length} more steps failed more; Where CI fails lists every row.`] : []),
    ...tests.map(t => `tests that rose under ${t}`),
    'Got worse: steps whose failed runs rose, by failed runs added, a step\'s tests counted under it.',
    'Targets: the CI line\'s standards on these readings, judged on this window\'s value; no threshold on a change is set, so only a missed target makes the headline yellow.',
    ...(g.targetsWhy ? [g.targetsWhy] : []),
  ]
  return { ...base, lead: `${g.headline.strong}${g.headline.rest}`, rows, notes }
}

function ciBuilt(id: CiBlockId, spec: BriefSpec, src: BriefSources): Block {
  if (!src.evaluation.ok) {
    const b = ciBlock(id, {}, spec)
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...b, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const b = ciBlock(id, src.evaluation.data, spec, src)
  const lead = id === 'ci-failures' || id === 'ci-highlights' ? undefined : worseLead(b.rows)
  return lead ? { ...b, lead } : b
}

/** The CI blocks (Brief spec 3b). */
export const CI = blockModule({ ids: CI_BLOCKS, readings: CI_READINGS, build: ciBuilt, card: false })
