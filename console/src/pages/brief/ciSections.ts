import { type Block, type BriefSources, type Evaluation, NOT_MEASURED, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { UI_BLOCKS, defineBlocks } from './blockRegistry'
import { blockModule } from './blockModule'
import { blockSource } from './blockSource'
import { CI_BLOCKS, CI_READINGS, type CiBlockId, ciBuilt } from './ciBlocks'
import { span } from './ciGlance'
import { CT_DAY } from './briefKit'
import { CI_FLOW_READINGS, type CiPage, ciPage, ciSeriesDays } from './ciPage'
import type { CardChart, CardException, CardSummary } from './cards/cardTypes'

/*
 * The CI page's six sections as blocks of their own (block standard v2.0 W3, SDK · Widget task m_01M9CRG6HX): each
 * opened alone has a card (b=<id>@s) and a table, both picked from ciPage, the one computation the page draws, so a
 * section's card and the page's section say the same numbers. A card counts nothing of its own: it picks a value the
 * page worked out, an all row, or the page's own verdict on a row (worse, warn), never a sum or a threshold of its own.
 */

export const CI_SECTION_BLOCKS = defineBlocks('ci-glance', 'ci-worse', 'ci-pipelines', 'ci-trend', 'ci-flow', 'ci-failed-steps')
export type CiSectionBlockId = (typeof CI_SECTION_BLOCKS)[number]

/** What the CI page reads, the same for each section: one evaluation read serves them all. */
const READS = [...CI_READINGS['ci-highlights'], ...CI_FLOW_READINGS]
const READINGS = Object.fromEntries(CI_SECTION_BLOCKS.map(id => [id, READS])) as Record<CiSectionBlockId, string[]>

/** The default window's per-day readings (By day): a source's path is fixed, so it serves the default week, the two
 *  weeks the page's By day draws; another window's ci-trend card says so instead of drawing the wrong days. */
const SERIES_DAYS_OF = 7
const SERIES_NAMES = ['ci_success_ratio', 'ci_run_p50_seconds', 'ci_queue_p50_seconds', 'ci_failures']
const SERIES_PARAMS = { series: 'day', days: String(ciSeriesDays(SERIES_DAYS_OF)), name: SERIES_NAMES.join(',') }
/** The read briefReadList's seriesRead makes, written here: this module loads inside blockModules, which briefReadList
 *  imports, so it takes no value from briefReadList. */
export const CI_SERIES_SOURCE = blockSource<Evaluation>({
  name: 'ci-series', label: 'per-day readings', path: `/api/v1/readings/evaluation?${new URLSearchParams(SERIES_PARAMS)}`,
  engine: { group: 'bus', name: 'evaluation', params: SERIES_PARAMS },
  parse: body => {
    if (typeof body === 'object' && body != null && Array.isArray((body as { readings?: unknown }).readings)) return body as Evaluation
    throw new Error('per-day readings: the answer has no readings')
  },
  for: ['ci-trend'], page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const TITLE: Record<CiSectionBlockId, string> = {
  'ci-glance': 'CI at a glance', 'ci-worse': 'Steps that failed more', 'ci-pipelines': 'CI pipelines', 'ci-trend': 'CI by day',
  'ci-flow': 'Merge flow', 'ci-failed-steps': 'Where CI fails, by step',
}
/** Where a card's › goes: the section on the CI page, the way the registry's url opens it. */
const PART: Record<CiSectionBlockId, string> = {
  'ci-glance': 'glance', 'ci-worse': 'worse', 'ci-pipelines': 'pipelines', 'ci-trend': 'trend', 'ci-flow': 'flow', 'ci-failed-steps': 'failures',
}
const hrefOf = (id: CiSectionBlockId) => UI_BLOCKS.find(b => b.id === id)?.url ?? `#brief?b=${id}`
const SOURCE = 'the CI page: evaluation readings against the window before; Merge flow also what each environment runs'

function base(id: CiSectionBlockId, spec: BriefSpec): Omit<CardSummary, 'main' | 'say' | 'state' | 'exceptions'> {
  return { id, name: NAME.get(id) ?? TITLE[id], scope: `CI · ${span(spec.days)}`, at: null, every: 'on open', href: hrefOf(id), source: 'system', chart: null, size: 's', fit: true }
}
const unmeasured = (id: CiSectionBlockId, spec: BriefSpec, why: string): CardSummary => ({ ...base(id, spec), main: { value: NOT_MEASURED, unit: '' }, say: why, state: 'unmeasured', exceptions: [] })
const watchOr = (ex: CardException[], watch = ex.length > 0) => ({ state: watch ? ('watch' as const) : ('clear' as const), size: ex.length ? ('m' as const) : ('s' as const) })
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

function glance(id: CiSectionBlockId, spec: BriefSpec, p: CiPage): { block: Omit<Block, 'id'>; card: CardSummary } {
  const missed = p.tiles.filter(t => t.target?.missed)
  const targeted = p.tiles.filter(t => t.target && t.value != null)
  const ex: CardException[] = missed.slice(0, 3).map(t => ({ key: 'you', text: `${t.label} ${t.value}`, aside: `target ${t.target!.text}`, href: hrefOf(id) }))
  return {
    block: {
      title: TITLE[id], columns: ['Measure', 'Now', 'Change', 'Target'], source: SOURCE, lead: `${p.verdict.strong}${p.verdict.rest}`,
      cols: [{ width: '34%', wrap: 'word' }],
      rows: p.tiles.map(t => [{ text: t.label, sub: t.shortSub }, t.value == null ? { text: NOT_MEASURED, tone: 'muted' as const, ...(t.why ? { title: t.why } : {}) } : { text: t.value }, { text: t.delta?.text ?? '–', ...(t.delta?.tone ? { tone: 'down' as const } : {}) }, t.target ? { text: `${t.target.text} ${t.target.missed ? 'missed' : 'met'}`, ...(t.target.missed ? { tone: 'down' as const } : {}) } : { text: '–', title: 'no target set' }]),
      ...(p.tiles.length ? {} : { empty: 'no CI reading in the window' }),
    },
    card: {
      ...base(id, spec),
      main: { value: String(missed.length), unit: missed.length === 1 ? 'target missed' : 'targets missed', aside: `of ${plural(targeted.length, 'measure')} with a target`, tone: missed.length ? 'you' : 'done' },
      say: `${p.verdict.strong}${p.verdict.rest}`, exceptions: ex, ...watchOr(ex, p.verdict.tone === 'worse' || ex.length > 0),
    },
  }
}

function worse(id: CiSectionBlockId, spec: BriefSpec, p: CiPage): { block: Omit<Block, 'id'>; card: CardSummary } {
  const { items, more } = p.worse
  const ex: CardException[] = items.slice(0, 3).map(i => ({ key: 'you', text: `${i.where.replace(/ · most: .*/, '')} · ${i.name}`, aside: `+${i.added.toLocaleString('en-US')} failed runs`, href: hrefOf(id), title: `${i.where} · ${i.name}: ${i.now} failed runs, ${i.before ?? '–'} ${p.worse.beforeLabel}` }))
  const n = items.length + more
  return {
    block: {
      title: TITLE[id], columns: ['Step', p.worse.nowLabel, p.worse.beforeLabel, 'Added'], source: SOURCE, cols: [{ width: '46%', wrap: 'word' }],
      rows: items.map(i => [{ text: i.name, sub: i.where }, { text: i.now.toLocaleString('en-US') }, { text: i.before == null ? '–' : i.before.toLocaleString('en-US') }, { text: `+${i.added.toLocaleString('en-US')}`, tone: 'down' as const }]),
      ...(more ? { notes: [`${more} more steps failed more; Where CI fails lists every row.`] } : {}),
      ...(items.length ? {} : { empty: p.worse.empty ?? 'no step failed more' }),
    },
    card: {
      ...base(id, spec),
      main: { value: String(n), unit: n === 1 ? 'step failed more' : 'steps failed more', tone: n ? 'you' : 'done' },
      say: n ? `failed runs rose against ${p.worse.beforeLabel}; the most added first` : (p.worse.empty ?? 'no step failed more'), exceptions: ex, ...watchOr(ex),
    },
  }
}

function pipelines(id: CiSectionBlockId, spec: BriefSpec, p: CiPage): { block: Omit<Block, 'id'>; card: CardSummary } {
  const { rows } = p.pipelines
  const bad = rows.filter(r => r.worse)
  const ex: CardException[] = bad.slice(0, 3).map(r => ({ key: 'you', text: r.name, aside: [r.successDelta?.worse ? `success ${r.success} (${r.successDelta.text})` : '', r.medianDelta?.worse ? `median ${r.median} (${r.medianDelta.text})` : ''].filter(Boolean).join(' · '), href: hrefOf(id) }))
  return {
    block: {
      title: TITLE[id], columns: ['Pipeline', 'Runs', 'Success', 'Median', 'Queue'], source: SOURCE,
      rows: rows.map(r => [{ text: r.name, ...(r.most ? { sub: `most: ${r.most}` } : {}) }, { text: r.runs == null ? '–' : r.runs.toLocaleString('en-US') }, { text: r.success, ...(r.successDelta?.worse ? { tone: 'down' as const } : {}) }, { text: r.median, ...(r.medianDelta?.worse ? { tone: 'down' as const } : {}) }, { text: r.queue }]),
      ...(rows.length ? {} : { empty: p.pipelines.empty ?? 'no CI run finished in the window' }),
    },
    card: {
      ...base(id, spec),
      main: { value: String(rows.length), unit: rows.length === 1 ? 'pipeline' : 'pipelines', aside: bad.length ? `${bad.length} worse` : 'none worse', tone: bad.length ? 'you' : 'done' },
      say: rows.length ? `busiest ${rows[0].name}, ${plural(rows[0].runs ?? 0, 'run')}` : (p.pipelines.empty ?? 'no CI run finished in the window'), exceptions: ex, ...watchOr(ex),
    },
  }
}

function trend(id: CiSectionBlockId, spec: BriefSpec, p: CiPage): { block: Omit<Block, 'id'>; card: CardSummary } {
  const t = p.trend
  const block: Omit<Block, 'id'> = {
    title: TITLE[id], columns: ['Pipeline', 'Success', 'Median run', 'Failed runs'], source: `${SOURCE}; one reading a day`,
    rows: t.success.map(s => [{ text: s.name }, { text: s.summary }, { text: t.time.find(x => x.key === s.key)?.summary ?? '–' }, { text: t.fail.find(x => x.key === s.key)?.summary ?? '0' }]),
    ...(t.success.length ? {} : { empty: t.why ?? 'no per-day reading in the window' }),
  }
  const success = p.tiles.find(x => x.key === 'success')
  if (!success?.spark || success.value == null) return { block, card: unmeasured(id, spec, t.why ?? success?.why ?? 'no per-day reading in the window') }
  const days = success.spark.now
  // A day with too few runs or no reading is left out, never drawn as 0 (LAW-8); the sentence says how many.
  const left = days.filter(v => typeof v !== 'number').length
  const chart: CardChart = { kind: 'days', parts: days.flatMap((v, i) => (typeof v === 'number' ? [{ label: t.ticks[i] ?? '', value: v, title: `${t.ticks[i] ?? ''}: ${v.toFixed(1)}%` }] : [])) }
  const worseDelta = success.delta?.tone != null
  return {
    block,
    card: {
      ...base(id, spec), chart,
      main: { value: success.value, unit: 'success', aside: success.shortSub, tone: success.target?.missed ? 'you' : 'done' },
      say: `by day, ${success.delta?.text ?? 'no window before to compare'}${left ? `; ${plural(left, 'day')} not measured, left out` : ''}`, exceptions: [], state: worseDelta || success.target?.missed ? 'watch' : 'clear', size: 'm',
    },
  }
}

function flow(id: CiSectionBlockId, spec: BriefSpec, p: CiPage, end?: string): { block: Omit<Block, 'id'>; card: CardSummary } {
  const f = p.flow
  const ready = f.stops.find(s => s.key === 'ready')
  const block: Omit<Block, 'id'> = {
    title: TITLE[id], columns: ['Where', 'Now', 'What it means'], source: SOURCE, cols: [{ width: '22%' }, { width: '18%' }, { role: 'text', wrap: 'word' }],
    rows: [
      ...f.stops.map(s => [{ text: s.name }, s.value == null ? { text: NOT_MEASURED, tone: 'muted' as const } : { text: s.value, ...(s.tone ? { tone: 'down' as const } : {}) }, { text: s.note.trim().replace(/^· /, '') }]),
      ...f.lines.map(l => [{ text: l.name, sub: l.at }, { text: '' }, { text: l.reading }]),
    ],
    lead: f.meta,
    ...(f.more ? { notes: [`${f.more} more places behind main`] } : {}),
  }
  if (!ready || ready.value == null) return { block, card: unmeasured(id, spec, ready?.note ?? 'the landing readings are not read') }
  // The queue now: its length and its oldest wait are what the page's ready stop says (the readout's all row, end of
  // the window's last whole day). 0 is the answer, not nothing to say: no zero, so the card stays when opened alone.
  const queued = Number(ready.value.replace(/,/g, ''))
  const stuck = f.lines.filter(l => !/waits on the Owner/.test(l.reading))
  const ex: CardException[] = stuck.slice(0, 3).map(l => ({ key: 'idle', text: `${l.name} · ${l.at.replace('main → ', '')}`, aside: l.reading, href: hrefOf(id) }))
  return {
    block,
    card: {
      ...base(id, spec),
      main: { value: ready.value, unit: 'waiting to land', tone: queued > 0 ? 'waiting' : 'done', ...(end ? { aside: `end of ${end}` } : {}) },
      say: `${end ? `at the end of ${end}` : 'at the window\'s end'}: ${ready.note.trim().replace(/^waiting to land( · )?/, '') || 'no wait measured'}${f.meta ? ` · ${f.meta}` : ''}`, exceptions: ex, ...watchOr(ex, queued > 0 || ex.length > 0),
    },
  }
}

function failedSteps(id: CiSectionBlockId, spec: BriefSpec, p: CiPage): { block: Omit<Block, 'id'>; card: CardSummary } {
  const steps = p.failures.groups.flatMap(g => g.steps.map(s => ({ where: g.name, ...s }))).sort((a, b) => b.now - a.now)
  const failed = p.tiles.find(t => t.key === 'failed')
  const ex: CardException[] = steps.slice(0, 3).map(s => ({ key: 'you', text: `${s.where} · ${s.name}`, aside: plural(s.now, 'failed run'), href: hrefOf(id) }))
  const block: Omit<Block, 'id'> = {
    title: TITLE[id], columns: ['Pipeline', 'Step', 'Failed runs', 'Before'], source: SOURCE, cols: [{ width: '22%' }, { width: '48%', role: 'wrap', wrap: 'word' }],
    rows: steps.map(s => [{ text: s.where }, { text: s.name }, { text: s.now.toLocaleString('en-US') }, { text: s.before == null ? '–' : s.before.toLocaleString('en-US') }]),
    ...(steps.length ? {} : { empty: p.failures.empty ?? 'no failed CI run in the window' }),
  }
  if (!failed || failed.value == null) return { block, card: unmeasured(id, spec, failed?.why ?? 'no failed-runs reading in the window') }
  return {
    block,
    card: {
      ...base(id, spec),
      main: { value: failed.value, unit: 'failed runs', aside: failed.shortSub, tone: steps.length ? 'you' : 'done' },
      say: steps.length ? `${plural(steps.length, 'step')} failed; ${failed.delta?.text ?? 'no window before to compare'}` : (p.failures.empty ?? 'no failed CI run in the window'), exceptions: ex, ...watchOr(ex),
    },
  }
}

const SECTION: Record<CiSectionBlockId, (id: CiSectionBlockId, spec: BriefSpec, p: CiPage, end?: string) => { block: Omit<Block, 'id'>; card: CardSummary }> = {
  'ci-glance': glance, 'ci-worse': worse, 'ci-pipelines': pipelines, 'ci-trend': trend, 'ci-flow': flow, 'ci-failed-steps': failedSteps,
}

function build(id: CiSectionBlockId, spec: BriefSpec, src: BriefSources): Block {
  if (!src.evaluation.ok) {
    const { text, raw } = plainReason(src.evaluation.reason)
    return { id, title: TITLE[id], columns: [], rows: [], source: SOURCE, empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}), card: unmeasured(id, spec, `readings not read: ${text}`) }
  }
  const series = spec.days === SERIES_DAYS_OF ? CI_SERIES_SOURCE.of(src) : { ok: false as const, reason: `by day is drawn for the default ${SERIES_DAYS_OF} days; open the CI page for ${span(spec.days)}` }
  const page = ciPage({ ...spec, ciPart: [PART[id] as CiPage['sections'][number]] }, src.evaluation, series, src.reach, src.ciTargets)
  // The readout's window is closed: its queue is the one at the end of its last whole day (Chicago), not now.
  const to = src.evaluation.data.window?.to
  const end = to ? CT_DAY.format(new Date(Date.parse(to) - 1)) : undefined
  const { block, card } = SECTION[id](id, spec, page, end)
  return { id, ...block, card }
}

const isSection = (id: CiBlockId | CiSectionBlockId): id is CiSectionBlockId => (CI_SECTION_BLOCKS as readonly string[]).includes(id)

/** The CI line's reading blocks and the CI page's sections, each with its card (Brief spec 3b). */
export const CI = blockModule({
  ids: [...CI_BLOCKS, ...CI_SECTION_BLOCKS], readings: { ...CI_READINGS, ...READINGS }, card: true, sources: [CI_SERIES_SOURCE],
  build: (id: CiBlockId | CiSectionBlockId, spec: BriefSpec, src: BriefSources): Block => (isSection(id) ? build(id, spec, src) : ciBuilt(id, spec, src)),
})
