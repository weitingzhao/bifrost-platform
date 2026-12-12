import { type Block, type BriefSources, type Evaluation, deltaText, plainReason, prevText, rowsOf, valueText, NOT_MEASURED } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { CI_LINE, WORSE_ROWS, type CiGlance, type GlanceKey, before, ciGlance, shortPipeline, span, stepName } from './ciGlance'
import { defineBlocks, BLOCK_NAME } from './blockRegistry'
import type { CardException, CardSummary } from './cards/cardTypes'

/*
 * The CI blocks: runs and success, run time, queue, where CI fails, and what stands out, each from the evaluation
 * readings against the window before. A failed evaluation read empties each with its reason.
 */

export const CI_BLOCKS = defineBlocks('ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures')
export type CiBlockId = (typeof CI_BLOCKS)[number]

export const CI_READINGS: Record<CiBlockId, string[]> = {
  'ci-runs': ['ci_success_ratio', 'ci_failed_runs'],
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

const LAND = 'bifrost-land'

function ciBlock(id: CiBlockId, ev: Evaluation, spec: BriefSpec, sources?: BriefSources): Block {
  const src = 'evaluation readings, the window before beside each'
  const none = (what: string) => (spec.pipeline ? 'no reading for this pipeline in the window' : what)
  if (id === 'ci-highlights') return highlightsBlock(ev, spec, sources)
  if (id === 'ci-runs') return runsBlock(ev, spec, src, none)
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
 * "How many runs failed, on which pipeline": ci_success_ratio's runs and share beside ci_failed_runs' count, each failed
 * run once (ci_failures counts a run once per failed step, so its rows do not add up to runs). The landing pipeline has
 * no success ratio and rides last on its own row: its failed runs are the refused landings plus the other failures, and
 * a refusal is any landing turned away at admission (a rebase conflict, a superseded branch), not only a red check.
 * The all row's failed count is the CI pipelines' own counts added: the landing is not in "all" (sdk-audit m_01M9M6ASH5).
 */
function runsBlock(ev: Evaluation, spec: BriefSpec, src: string, none: (what: string) => string): Block {
  const rs = rowsOf(ev, 'ci_success_ratio').filter(r => inScope(r.labels?.pipeline, spec))
  const failed = rowsOf(ev, 'ci_failed_runs')
  const count = (n: number | null | undefined) => (n == null ? NOT_MEASURED : n.toLocaleString('en-US'))
  const failedOf = (p: string | undefined): string => {
    if (!failed.length) return NOT_MEASURED
    if (p === 'all') return count(failed.filter(r => r.labels?.pipeline !== LAND && r.value != null).reduce((s, r) => s + r.value!, 0))
    return count(failed.find(r => r.labels?.pipeline === p)?.value)
  }
  const rows: Block['rows'] = rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, { text: String(r.samples ?? 0) }, { text: failedOf(r.labels?.pipeline) }, valueText(r), prevText(r), deltaText(r, false)])
  const land = failed.filter(r => r.labels?.pipeline === LAND)
  const refused = land.find(r => r.labels?.class === 'refused')?.value ?? 0
  const other = land.find(r => r.labels?.class === 'other')?.value ?? 0
  const showLand = land.length > 0 && inScope(LAND, spec)
  if (showLand) {
    rows.push([{ text: shortPipeline(LAND) }, { text: String(land[0]!.samples ?? 0) }, { text: count(refused + other), title: `${refused} refused at admission, ${other} other` }, { text: '–' }, { text: '–' }, { text: '–' }])
  }
  const notes = showLand ? [`${shortPipeline(LAND)}: ${count(refused + other)} failed = ${count(refused)} refused at admission + ${count(other)} other; a refusal is any landing turned away (rebase conflict, superseded branch, a red check), land_outcomes names each; land has no success ratio and is not in all`] : []
  return {
    id: 'ci-runs', title: 'CI runs and success', columns: ['Pipeline', 'Runs', 'Failed', 'Success', 'Before', 'Change'], source: src,
    rows, ...(notes.length ? { notes } : {}),
    ...(rows.length ? {} : { empty: none('no CI run finished in the window') }),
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

/*
 * The cards (block standard v2.0 W3, SDK · Widget task m_01M9CRG6HX): each picks from ciGlance, the same measures the
 * CI page's tiles and ci-highlights' rows carry, so card, page and text face say one number. A card counts nothing of its
 * own: the measure's all row (or the CI line's chosen row), its window before and its target come worked out.
 */
/** The measure each reading block's card shows. */
const MEASURE: Record<Exclude<CiBlockId, 'ci-highlights' | 'ci-failures'>, GlanceKey> = { 'ci-runs': 'success', 'ci-duration': 'time', 'ci-queue': 'queue' }
const UNIT: Record<GlanceKey, string> = { success: 'success', time: 'median run', queue: 'median wait', failed: 'failed runs', prod: 'main → PROD' }

function cardBase(id: CiBlockId, spec: BriefSpec): Omit<CardSummary, 'main' | 'say' | 'state' | 'exceptions'> {
  return { id, name: BLOCK_NAME.get(id) ?? id, scope: `CI · ${span(spec.days)}`, at: null, every: 'on open', href: `#brief?b=${id}`, source: 'system', chart: null, size: 's' }
}

function unread(id: CiBlockId, spec: BriefSpec, why: string): CardSummary {
  return { ...cardBase(id, spec), main: { value: NOT_MEASURED, unit: '' }, say: `readings not read: ${why}`, state: 'unmeasured', exceptions: [] }
}

/** One measure's card: its value, against the window before, red when its target is missed, amber when it only got worse. */
function measureCard(id: CiBlockId, spec: BriefSpec, g: CiGlance, key: GlanceKey, exceptions: CardException[]): CardSummary {
  const m = g.measures.find(x => x.key === key)
  if (!m || m.text == null) return { ...cardBase(id, spec), main: { value: NOT_MEASURED, unit: '' }, say: m?.why ?? 'no reading in the window', state: 'unmeasured', exceptions }
  const missed = m.target?.missed === true
  const was = m.change ? (m.change.text === 'same' ? `same as ${before(spec.days)}` : `${m.change.text} against ${before(spec.days)}`) : m.before
  return {
    ...cardBase(id, spec),
    main: { value: m.text, unit: UNIT[key], aside: m.where, tone: missed ? 'you' : m.change?.worse ? 'idle' : 'done' },
    say: `${was}${m.target ? ` · target ${m.target.text}${missed ? ', missed' : ''}` : ''}`,
    state: missed || exceptions.length ? 'watch' : 'clear', exceptions, size: exceptions.length ? 'm' : 's',
  }
}

/** The pipeline rows that moved the wrong way, as the table marks them (deltaText), three at most. */
function worseRows(b: Block, id: CiBlockId): CardException[] {
  return b.rows.filter(r => r.at(-1)?.tone === 'down').slice(0, 3).map(r => ({ key: 'you' as const, text: r[0].text, aside: `${r[1]?.text ?? ''} · ${r.at(-1)!.text}`, href: `#brief?b=${id}` }))
}

function cardOf(id: CiBlockId, b: Block, spec: BriefSpec, g: CiGlance): CardSummary {
  if (id === 'ci-highlights') {
    const missed = g.measures.filter(m => m.target?.missed)
    const exceptions: CardException[] = [
      ...missed.map(m => ({ key: 'you' as const, text: `${m.label} ${m.text}`, aside: `target ${m.target!.text}`, href: `#brief?b=${id}` })),
      ...g.worse.map(w => ({ key: 'you' as const, text: `${w.where} · ${w.name}`, aside: `+${w.added.toLocaleString('en-US')} failed runs`, href: `#brief?b=${id}` })),
    ].slice(0, 3)
    return {
      ...cardBase(id, spec),
      main: { value: String(missed.length), unit: missed.length === 1 ? 'target missed' : 'targets missed', aside: `${g.worse.length} step${g.worse.length === 1 ? '' : 's'} failed more`, tone: missed.length || g.worse.length ? 'you' : 'done' },
      say: `${g.headline.strong}${g.headline.rest}`, state: g.headline.tone === 'worse' || exceptions.length ? 'watch' : 'clear', exceptions, size: exceptions.length ? 'm' : 's',
    }
  }
  if (id === 'ci-failures') {
    // The table's own rows, most failed runs first: the steps that failed most are what to look at.
    const top = b.rows.slice(0, 3).map(r => ({ key: 'you' as const, text: `${r[0].text} · ${r[1].text}`, aside: `${r[2].text} runs`, href: `#brief?b=${id}` }))
    return measureCard(id, spec, g, 'failed', top)
  }
  return measureCard(id, spec, g, MEASURE[id], worseRows(b, id))
}

/** A CI reading block, with its card; ciSections.ts puts these and the page's sections in one module. */
export function ciBuilt(id: CiBlockId, spec: BriefSpec, src: BriefSources): Block {
  if (!src.evaluation.ok) {
    const b = ciBlock(id, {}, spec)
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...b, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}), card: unread(id, spec, text) }
  }
  const b = ciBlock(id, src.evaluation.data, spec, src)
  const lead = id === 'ci-failures' || id === 'ci-highlights' ? undefined : worseLead(b.rows)
  const card = cardOf(id, b, spec, ciGlance(src.evaluation.data, spec, src.ciTargets))
  return { ...b, ...(lead ? { lead } : {}), card }
}

