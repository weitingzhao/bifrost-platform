import { linesPlanBlock } from './linesBlocks'
import { type Block, type BriefSources, type Evaluation, type Reading, NOT_MEASURED, NOT_READ_HERE, deltaText, plainReason, muted, prevText, rowsOf, valueText } from './briefCells'
import type { BlockId, BriefSpec, CiBlockId } from './briefSpec'
import { SERVICE_READINGS, TWO_WINDOW_READINGS, isServiceBlock, serviceBlock } from './servicesBlocks'
import { drawn } from './briefViews'
import { linePlanBlock } from './lineBlocks'
import { needsOwnerBlock } from './ownerBlocks'
import { lineAliveBlock } from './aliveBlocks'
import { BRIEF_USE_READINGS, briefUseBlock } from './useBlock'
import { defineBlocks } from './blockRegistry'
import { STATION_READINGS, isStationBlock, serviceCard, stationBlock } from './stationBlocks'
import { OWED_READINGS, isOwedBlock, owedBlock } from './owedBlocks'
import { AUDIT_READINGS, auditBlock, isAuditBlock } from './auditBlocks'
import { CI_REPORT_READINGS, ciReportBlock, isCiReportBlock } from './ciRhythm'
import type { LinePlanView } from './planView'

/** The registered blocks this module draws (console/ui-blocks.json). */
defineBlocks('ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures')

export * from './briefCells'

/*
 * The brief's blocks, built from what the system answered: the services blocks (servicesBlocks) and the CI blocks
 * here. A read that failed is that block's reason; a reading the readout has no value for says "not measured" (LAW-8).
 */

export const READINGS_FOR: Record<BlockId, string[]> = {
  ...SERVICE_READINGS,
  ...STATION_READINGS,
  ...OWED_READINGS,
  ...AUDIT_READINGS,
  ...CI_REPORT_READINGS,
  'lines-plan': [],
  'line-plan': [],
  'needs-owner': [],
  'line-alive': [],
  'brief-use': BRIEF_USE_READINGS,
  'ci-runs': ['ci_success_ratio'],
  'ci-duration': ['ci_run_p50_seconds'],
  'ci-queue': ['ci_queue_p50_seconds'],
  'ci-failures': ['ci_failures'],
  'ci-highlights': ['ci_success_ratio', 'ci_run_p50_seconds', 'ci_queue_p50_seconds', 'ci_failures'],
}

/** The reading names a recipe needs, in one read. */
export function readingNames(blocks: readonly BlockId[]): string[] {
  const out: string[] = []
  for (const b of blocks) for (const n of READINGS_FOR[b]) if (!out.includes(n)) out.push(n)
  return out
}

/** The counts a recipe needs over two windows, for the window before. */
export function twoWindowNames(blocks: readonly BlockId[]): string[] {
  return readingNames(blocks).filter(n => TWO_WINDOW_READINGS.includes(n))
}

/** A CI pipeline's or run's short name: bifrost-ci-platform and ci-platform are platform. */
export function shortPipeline(label: string | undefined): string {
  return (label ?? '').replace(/^bifrost-/, '').replace(/^ci-/, '') || '?'
}

function inScope(label: string | undefined, spec: BriefSpec): boolean {
  return spec.pipeline == null || shortPipeline(label) === spec.pipeline
}

/** The rows whose change is for the worse, as "name change". */
function worseLead(rows: Block['rows']): string | undefined {
  const worse = rows.filter(r => r.at(-1)?.tone === 'down').map(r => `${r[0].text} ${r.at(-1)!.text}`)
  return worse.length ? `Worse than before: ${worse.join(', ')}` : undefined
}

/** A failed step as people say it: the run's reason without its "reason:" prefix, a timeout as "timed out". */
export function stepName(label: string | undefined): string {
  const s = (label ?? '?').replace(/^reason:/, '')
  return s === 'PipelineRunTimeout' ? 'timed out' : s
}

function ciBlock(id: CiBlockId, ev: Evaluation, spec: BriefSpec): Block {
  const src = 'evaluation readings, the window before beside each'
  const none = (what: string) => (spec.pipeline ? 'no reading for this pipeline in the window' : what)
  if (id === 'ci-highlights') return highlightsBlock(ev, spec)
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
    rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, { text: stepName(r.labels?.failed_task), ...(r.labels?.failed_task?.startsWith('reason:') ? { title: r.labels.failed_task } : {}) }, valueText(r), prevText(r)]),
    ...(rs.length ? {} : { empty: none('no failed CI run in the window') }),
  }
}

export const HIGHLIGHT_ROWS = 6

/**
 * "Is anything wrong with CI": the rows of the other CI blocks that got worse than the window before, the most first.
 * How much worse is relative to the window before, so a success ratio, a time and a count line up: success lost over
 * success before, time added over time before, failures added over failures before (at least FAILURE_FLOOR, so a
 * step that failed once does not top the list; one that did not fail before says "new"). A failure row shows the count
 * added with the percentage under it. Rows too few to judge are left out; the blocks below keep them.
 */
/** Failures added are weighed against at least this many before, so a step that failed once does not top the list. */
export const FAILURE_FLOOR = 10

/** The longest second line of a cell the text face keeps beside its value. */
const SUB_IN_TEXT = 24

function highlightsBlock(ev: Evaluation, spec: BriefSpec): Block {
  const base = { id: 'ci-highlights' as const, title: 'What stands out in CI', columns: ['Where', 'Now', 'Before', 'Worse'], source: 'evaluation readings (the four CI blocks below), each against the window before' }
  type Pick = { what: string; where: string; r: Reading; score: number; fresh: boolean; added?: number }
  const picks: Pick[] = []
  let compared = 0
  const take = (what: string, name: string, label: 'pipeline' | 'run_prefix', worse: (r: Reading) => number | null) => {
    for (const r of rowsOf(ev, name)) {
      if (!inScope(r.labels?.[label], spec) || r.value == null || r.prev == null) continue
      compared++
      const w = worse(r)
      if (w != null && w > 0) picks.push({ what, where: shortPipeline(r.labels?.[label]), r, score: w / Math.max(Math.abs(r.prev), Number.EPSILON), fresh: false })
    }
  }
  take('Success', 'ci_success_ratio', 'pipeline', r => r.prev! - r.value!)
  take('Run time', 'ci_run_p50_seconds', 'pipeline', r => r.value! - r.prev!)
  take('Queue wait', 'ci_queue_p50_seconds', 'run_prefix', r => r.value! - r.prev!)
  for (const r of rowsOf(ev, 'ci_failures')) {
    if (!inScope(r.labels?.pipeline, spec) || r.value == null) continue
    const fresh = r.prev_status === 'absent'
    if (!fresh && r.prev == null) continue
    compared++
    const before = fresh ? 0 : r.prev!
    // Ranked by failures added over a floor of FAILURE_FLOOR, so 1→12 does not rank over 15→79 (STG walk 2026-12-04); the
    // percentage stays under the count.
    if (r.value > before) picks.push({ what: 'Failures', where: `${shortPipeline(r.labels?.pipeline)} · ${stepName(r.labels?.failed_task)}`, r, score: (r.value - before) / Math.max(before, FAILURE_FLOOR), fresh, added: r.value - before })
  }
  const top = picks.sort((a, b) => b.score - a.score).slice(0, HIGHLIGHT_ROWS)
  const rows = top.map(p => [
    { text: p.where, sub: p.what }, valueText(p.r),
    p.fresh ? muted('0', 'no failure of this step in the window before') : valueText({ ...p.r, value: p.r.prev ?? null, status: 'ok' }),
    p.added != null
      ? { text: `+${Math.round(p.added)}`, tone: 'down' as const, sub: p.fresh || !p.r.prev ? 'new' : `+${Math.round((p.added / p.r.prev) * 100)}%` }
      : { text: `+${Math.round(p.score * 100)}%`, tone: 'down' as const },
  ])
  const notes = [
    ...(picks.length > top.length ? [`${picks.length - top.length} more got worse; the blocks below list every row.`] : []),
    'Worse: against the window before (success lost or time added, over what it was; failures added, with the percentage under it); under each place, what got worse.',
    `Order: success and time by how much worse over what it was; failures by failures added over what it was, counted as at least ${FAILURE_FLOOR}, so a step that failed once before does not top the list.`,
    `Thresholds: ${NOT_MEASURED} — the evaluation readout carries no threshold for the CI readings, so a row is picked only for getting worse.`,
  ]
  const empty = compared === 0
    ? (spec.pipeline ? 'no reading for this pipeline has the window before' : `${NOT_MEASURED}: no CI reading has the window before to compare with`)
    : 'nothing got worse than the window before'
  return { ...base, rows, notes, ...(rows.length ? {} : { empty }) }
}

/** The short name of the chosen pipeline as the readings name it, or null when no reading has it (never the address's text). */
export function knownPipeline(ev: Evaluation | undefined, pipeline: string | null): string | null {
  if (!ev || pipeline == null) return null
  for (const r of ev.readings ?? []) {
    for (const l of [r.labels?.pipeline, r.labels?.run_prefix]) if (l && shortPipeline(l) === pipeline) return shortPipeline(l)
  }
  return null
}

function withNotes(b: Block): Block {
  // One line per reason, naming every row it applies to.
  const why = new Map<string, string[]>()
  for (const row of b.rows)
    for (const c of row)
      // A CI "–" says why only on hover; a phone has no hover, so its reason is a note too (design review 2026-12-04).
      if (c.title && (c.text === NOT_MEASURED || c.text === NOT_READ_HERE || c.text.startsWith('too few') || (c.text === '–' && b.id.startsWith('ci-')))) {
        const names = why.get(c.title) ?? []
        if (!names.includes(row[0].text)) names.push(row[0].text)
        why.set(c.title, names)
      }
  const details: string[] = [...(b.details ?? [])]
  const lines = new Map<string, string[]>()
  for (const [title, names] of why) {
    const { text, raw } = plainReason(title)
    if (raw && !details.includes(raw)) details.push(raw)
    lines.set(text, [...new Set([...(lines.get(text) ?? []), ...names])])
  }
  const notes = [...(b.notes ?? []), ...[...lines].map(([text, names]) => `${names.join(', ')}: ${text}`)]
  return { ...b, ...(notes.length ? { notes } : {}), ...(details.length ? { details } : {}) }
}

/** The blocks a recipe asks for, in its order. A failed evaluation read empties the CI blocks with its reason. */
export function buildBlocks(spec: BriefSpec, src: BriefSources): Block[] {
  return spec.blocks.map(id => {
    const b = drawn(withDefinitions(withNotes(buildBlock(id, spec, src)), src), spec, src)
    // A services block the address asks for as a card (the station's page) works its card out from the table built.
    if (!b.card && spec.cards?.includes(id as never)) {
      const card = serviceCard(b, spec, src)
      if (card) return { ...b, card }
    }
    return b
  })
}

/** The definition version of each reading a block shows, after its source ("definitions: ci_failures v3"), so a reader
 *  can tell when a number changed because its rule did (step 2, 2026-12-04). Only the readings the readout answered. */
export function withDefinitions(b: Block, src: BriefSources): Block {
  if (!src.evaluation.ok) return b
  const seen = new Map<string, string>()
  for (const r of src.evaluation.data.readings ?? [])
    if (READINGS_FOR[b.id].includes(r.name) && r.definition?.version && !seen.has(r.name)) seen.set(r.name, r.definition.version)
  if (seen.size === 0) return b
  const defs = `definitions: ${[...seen].map(([n, v]) => `${n} v${v}`).join(', ')}`
  return { ...b, source: `${b.source} · ${defs}` }
}

/** The line's plan block as line-plan draws it; the owed page reads its observations from the same view. */
// The two owed blocks read the same view; it is worked out once per set of reads (LAW-7).
const planBySources = new WeakMap<BriefSources, Block>()
function linePlanOf(spec: BriefSpec, src: BriefSources): Block {
  const kept = planBySources.get(src)
  if (kept && kept.plan?.kind === 'line' && kept.plan.line === spec.line) return kept
  const b = linePlanBuilt(spec, src)
  planBySources.set(src, b)
  return b
}
function linePlanBuilt(spec: BriefSpec, src: BriefSources): Block {
  const seat = spec.line && src.seats?.ok ? src.seats.data.find(e => e.seat === spec.line) : undefined
  return linePlanBlock(spec.line, src.ledger, Date.now(), spec.words, src.cards, seat?.thread ? seat.thread.replace(/^thread:/, '') : null, { ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, spec.goal, { ...(src.reach ? { reach: src.reach } : {}), ...(src.releaseWindow ? { window: src.releaseWindow } : {}), ...(src.lineNote ? { note: src.lineNote } : {}), ...(src.sessionManifests ? { sessions: src.sessionManifests } : {}), ...(src.lineage ? { lineage: src.lineage } : {}), ...(src.debt ? { debt: src.debt } : {}), ...(src.teamIdle ? { teamIdle: src.teamIdle } : {}), ...(src.unanswered ? { unanswered: src.unanswered } : {}), ...(src.workforce ? { workforce: src.workforce } : {}), ...(src.ledgerLines ? { lines: src.ledgerLines } : {}) }, src.tasks ?? (src.seats?.ok ? undefined : { ok: false, reason: src.seats && !src.seats.ok ? `roster: ${src.seats.reason}` : 'roster has not been read' }), spec.part, spec.round)
}

function buildBlock(id: BlockId, spec: BriefSpec, src: BriefSources): Block {
  if (isServiceBlock(id)) return serviceBlock(id, spec, src)
  if (isStationBlock(id)) return stationBlock(id, spec, src)
  if (isAuditBlock(id)) return auditBlock(id, spec, src)
  if (isCiReportBlock(id)) return ciReportBlock(id, spec, src.ciLineage, Date.now())
  if (isOwedBlock(id)) return owedBlock(id, spec, src, spec.line && src.ledger ? (linePlanOf(spec, src).plan as LinePlanView | undefined) ?? null : null)
  if (id === 'line-plan') return linePlanBuilt(spec, src)
  if (id === 'line-alive') return lineAliveBlock(src.workforce, spec.line)
  if (id === 'brief-use') return briefUseBlock(src, spec.days)
  if (id === 'lines-plan') return linesPlanBlock(src.ledgerLines, { ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, src.seats)
  if (id === 'needs-owner') return needsOwnerBlock({ ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, src.seats, spec.line)
  if (!src.evaluation.ok) {
    const b = ciBlock(id, {}, spec)
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...b, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const b = ciBlock(id, src.evaluation.data, spec)
  const lead = id === 'ci-failures' || id === 'ci-highlights' ? undefined : worseLead(b.rows)
  return lead ? { ...b, lead } : b
}

export const DIGEST_ROWS = 12

/** Compact rows: all plan rows, and a per-block limit elsewhere. */
export function digestRows(b: Pick<Block, 'id' | 'rows'>, maxRows = DIGEST_ROWS): string[] {
  const out: string[] = []
  // A value's short second line (the percentage under a count, a date) belongs to it, and so does what got worse
  // under a highlights place; a name's second line elsewhere (what a service is for) is the page's, not the digest's.
  for (const row of b.rows.slice(0, b.id === 'line-plan' ? undefined : maxRows))
    out.push(row.map((c, i) => (c.sub && c.sub.length <= SUB_IN_TEXT && (i > 0 || b.id === 'ci-highlights' || b.id === 'needs-owner' || b.id === 'line-alive') ? `${c.text} (${c.sub})` : c.text)).join(' | '))
  if (b.id !== 'line-plan' && b.rows.length > maxRows) {
    const n = b.rows.length - maxRows
    out.push(`+${n} more row${n === 1 ? '' : 's'} (open the page for all)`)
  }
  return out
}

/**
 * The agent's face of the same blocks: compact text with the window said once at the top, each block's lead, its
 * columns once and its rows as "a | b | c" (the first DIGEST_ROWS, except line-plan keeps every section and handoff),
 * then its notes. It is built from the very Block values the page draws, so both faces carry the same numbers; it
 * leaves out only what is there for a person's eye (hover text and the smaller second line).
 */
export function briefDigest(head: string, blocks: Block[], maxRows = DIGEST_ROWS): string {
  const out = [head]
  for (const b of blocks) {
    out.push('', `## ${b.title}`)
    if (b.lead) out.push(b.lead)
    if (b.rows.length === 0) out.push(b.empty ?? 'no rows')
    else {
      out.push(b.columns.join(' | '))
      out.push(...digestRows(b, maxRows))
    }
    for (const n of b.notes ?? []) out.push(`note: ${n}`)
    for (const d of b.details ?? []) out.push(`detail: ${d}`)
    out.push(`source: ${b.source}`)
  }
  return out.join('\n')
}
