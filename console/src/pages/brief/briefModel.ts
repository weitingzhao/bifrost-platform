import { linesPlanBlock } from './linesBlocks'
import { type Block, type BriefSources, type Evaluation, NOT_MEASURED, NOT_READ_HERE, deltaText, plainReason, prevText, rowsOf, valueText } from './briefCells'
import type { BlockId, BriefSpec, CiBlockId } from './briefSpec'
import { SERVICE_READINGS, TWO_WINDOW_READINGS, isServiceBlock, serviceBlock } from './servicesBlocks'
import { drawn } from './briefViews'
import { linePlanBlock } from './lineBlocks'
import { needsOwnerBlock } from './ownerBlocks'
import { lineAliveBlock } from './aliveBlocks'
import { FOUNDATION_READINGS, foundationBlock, isFoundationBlock } from './foundationBlocks'
import { lineCapabilitiesBlock } from './capabilityBlocks'
import { WIDGET_READINGS, isWidgetBlock, widgetBlock } from './widgetBlocks'
import { conclusionLine } from './conclusionFormat'
import { BRIEF_USE_READINGS, briefUseBlock } from './useBlock'
import { defineBlocks } from './blockRegistry'
import { STATION_READINGS, isStationBlock, serviceCard, stationBlock } from './stationBlocks'
import { OWED_READINGS, isOwedBlock, owedBlock } from './owedBlocks'
import { AUDIT_READINGS, auditBlock, isAuditBlock } from './auditBlocks'
import { LAW_READINGS, isLawBlock, lawBlock } from './lawBlocks'
import { CI_REPORT_READINGS, ciReportBlock, isCiReportBlock } from './ciRhythm'
import type { LinePlanView } from './planView'
import { CI_LINE, WORSE_ROWS, ciGlance, shortPipeline, stepName } from './ciGlance'
import { CI_CARD_READINGS, ciCardBlock, isCiCardBlock, lineageCard } from './ciReport'
import { COMPUTE_READINGS, computeBlock, isComputeBlock } from './computeBlocks'
import { isMailBlock, mailBlock } from './mailBlocks'
import { APPROVALS_READINGS, approvalsBlock, isApprovalsBlock } from './approvalsBlocks'
import { MAP_READINGS, isMapBlock, mapBlock } from './mapBlocks'
import { interfaceLine } from './capabilityBlocks'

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
  ...LAW_READINGS,
  ...CI_REPORT_READINGS,
  ...CI_CARD_READINGS,
  ...COMPUTE_READINGS,
  ...APPROVALS_READINGS,
  'bus-conclusion': [],
  'mail-backlog': [],
  'mail-asks': [],
  'bus-traffic': [],
  ...MAP_READINGS,
  'lines-plan': [],
  'line-plan': [],
  'needs-owner': [],
  'line-alive': [],
  'foundation-conclusion': FOUNDATION_READINGS,
  'foundation-walls': [],
  'line-capabilities': [],
  ...WIDGET_READINGS,
  'brief-use': BRIEF_USE_READINGS,
  'ci-runs': ['ci_success_ratio'],
  'ci-duration': ['ci_run_p50_seconds'],
  'ci-queue': ['ci_queue_p50_seconds'],
  'ci-failures': ['ci_failures'],
  'ci-highlights': ['ci_success_ratio', 'ci_run_p50_seconds', 'main_to_prod_p50_seconds', 'ci_queue_p50_seconds', 'ci_failures'],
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

export { shortPipeline, stepName } from './ciGlance'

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

/** The longest second line of a cell the text face keeps beside its value. */
const SUB_IN_TEXT = 24

/**
 * "Is anything wrong with CI": the CI page's At a glance and Got worse as rows (ciGlance, the page's own algorithm),
 * so this text face and the page say the same numbers in the same order: Success, Run time, Main → PROD, Failed runs
 * (and Queue when it has a value), each with the window before, the change and the CI line's target; then the steps
 * whose failed runs rose, the most added first, their tests that rose under them as a note.
 */
function highlightsBlock(ev: Evaluation, spec: BriefSpec, src?: BriefSources): Block {
  const g = ciGlance(ev, spec, src?.ciTargets)
  const base = { id: 'ci-highlights' as const, title: 'What stands out in CI', columns: ['Where', 'Now', 'Before', 'Change', 'Target'], cols: [{ width: '52%', wrap: 'word' as const }], source: `evaluation readings, each against the window before; targets: the CI line's standards (GET /api/v1/agentrt/ledger/lines/${CI_LINE})` }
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
    const b = withLineNote(drawn(withDefinitions(withNotes(buildBlock(id, spec, src)), src), spec, src), src)
    // A services block the address asks for as a card (the station's page) works its card out from the table built.
    if (!b.card && spec.cards?.includes(id as never)) {
      const card = serviceCard(b, spec, src)
      if (card) return { ...b, card }
    }
    return b
  })
}

/** A conclusion's card carries its line's newest note when one was found; none found adds nothing (the card's own
 *  words stand alone, and the note is the line's, not the system's). */
export function withLineNote(b: Block, src: Pick<BriefSources, 'conclusionNotes'>): Block {
  const line = conclusionLine(b.id)
  const n = line ? src.conclusionNotes?.get(line) : undefined
  if (!b.card || !n || 'missing' in n) return b
  return { ...b, card: { ...b.card, lineNote: { text: n.text, by: n.seat ?? n.by, at: n.at } } }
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
  const b = linePlanFrom(spec, src)
  // plan-conclusion is worked out from this block's view, not from the reads: the Interface line rides on the view.
  return b.plan?.kind === 'line' && spec.line ? { ...b, plan: { ...b.plan, iface: interfaceLine(src.capabilities, spec.line).text } } : b
}

function linePlanFrom(spec: BriefSpec, src: BriefSources): Block {
  const seat = spec.line && src.seats?.ok ? src.seats.data.find(e => e.seat === spec.line) : undefined
  return linePlanBlock(spec.line, src.ledger, Date.now(), spec.words, src.cards, seat?.thread ? seat.thread.replace(/^thread:/, '') : null, { ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, spec.goal, { ...(src.reach ? { reach: src.reach } : {}), ...(src.releaseWindow ? { window: src.releaseWindow } : {}), ...(src.lineNote ? { note: src.lineNote } : {}), ...(src.sessionManifests ? { sessions: src.sessionManifests } : {}), ...(src.lineage ? { lineage: src.lineage } : {}), ...(src.debt ? { debt: src.debt } : {}), ...(src.teamIdle ? { teamIdle: src.teamIdle } : {}), ...(src.unanswered ? { unanswered: src.unanswered } : {}), ...(src.workforce ? { workforce: src.workforce } : {}), ...(src.ledgerLines ? { lines: src.ledgerLines } : {}) }, src.tasks ?? (src.seats?.ok ? undefined : { ok: false, reason: src.seats && !src.seats.ok ? `roster: ${src.seats.reason}` : 'roster has not been read' }), spec.part, spec.round)
}

function buildBlock(id: BlockId, spec: BriefSpec, src: BriefSources): Block {
  if (isServiceBlock(id)) return serviceBlock(id, spec, src)
  if (isStationBlock(id)) return stationBlock(id, spec, src)
  if (isAuditBlock(id)) return auditBlock(id, spec, src)
  if (isLawBlock(id)) return lawBlock(id, spec, src)
  if (isCiReportBlock(id)) {
    const b = ciReportBlock(id, spec, src.ciLineage, Date.now())
    return { ...b, card: lineageCard(id, b, spec, src.ciLineage, Date.now(), src.evaluation.ok ? src.evaluation.data.window?.to : undefined) }
  }
  if (isCiCardBlock(id)) return ciCardBlock(id, spec, src)
  if (isComputeBlock(id)) return computeBlock(id, spec, src)
  if (isMapBlock(id)) return mapBlock(id, spec, src)
  if (isMailBlock(id)) return mailBlock(id, spec, src)
  if (isApprovalsBlock(id)) return approvalsBlock(id, spec, src)
  if (isOwedBlock(id)) return owedBlock(id, spec, src, spec.line && src.ledger ? (linePlanOf(spec, src).plan as LinePlanView | undefined) ?? null : null)
  if (id === 'line-plan') return linePlanBuilt(spec, src)
  if (isFoundationBlock(id)) return foundationBlock(id, src)
  if (id === 'line-alive') return lineAliveBlock(src.workforce, spec.line)
  if (isWidgetBlock(id)) return widgetBlock(id, spec.line)
  if (id === 'line-capabilities') return lineCapabilitiesBlock(src.capabilities, spec.scope ?? spec.line, Date.now(), src.capRefs)
  if (id === 'brief-use') return briefUseBlock(src, spec.days)
  if (id === 'lines-plan') return linesPlanBlock(src.ledgerLines, { ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, src.seats)
  if (id === 'needs-owner') return needsOwnerBlock({ ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) }, src.seats, spec.line)
  if (!src.evaluation.ok) {
    const b = ciBlock(id, {}, spec)
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...b, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const b = ciBlock(id, src.evaluation.data, spec, src)
  const lead = id === 'ci-failures' || id === 'ci-highlights' ? undefined : worseLead(b.rows)
  return lead ? { ...b, lead } : b
}

export const DIGEST_ROWS = 12

/** Compact rows: all plan rows, and a per-block limit elsewhere. */
/** Blocks whose text face keeps every row: the plan's sections, and the map's per-domain table (a row a domain, at
 *  most a few dozen; the map line, 12-07). */
const WHOLE_IN_TEXT = new Set<string>(['line-plan', 'map-conclusion', 'line-capabilities', 'widget-inventory'])

export function digestRows(b: Pick<Block, 'id' | 'rows'>, maxRows = DIGEST_ROWS): string[] {
  const out: string[] = []
  const whole = WHOLE_IN_TEXT.has(b.id)
  // A value's short second line (the percentage under a count, a date) belongs to it, and so does what got worse
  // under a highlights place; a name's second line elsewhere (what a service is for) is the page's, not the digest's.
  for (const row of b.rows.slice(0, whole ? undefined : maxRows))
    // A heading row's second line says what the rows under it are (an area's meaning and size): the agent needs it whole.
    out.push(row.map((c, i) => (c.head && c.sub ? `${c.text} (${c.sub})` : c.sub && c.sub.length <= SUB_IN_TEXT && (i > 0 || b.id === 'ci-highlights' || b.id === 'needs-owner' || b.id === 'line-alive') ? `${c.text} (${c.sub})` : c.text)).join(' | '))
  if (!whole && b.rows.length > maxRows) {
    const n = b.rows.length - maxRows
    out.push(`+${n} more row${n === 1 ? '' : 's'} (open the page for all)`)
  }
  return out
}

/**
 * The agent's face of the same blocks: compact text with the window said once at the top, each block's lead, its
 * columns once and its rows as "a | b | c" (the first DIGEST_ROWS, except line-plan, map-conclusion and line-capabilities keep every row),
 * then its notes. It is built from the very Block values the page draws, so both faces carry the same numbers; it
 * leaves out only what is there for a person's eye (hover text and the smaller second line).
 */
/** The address part a filter adds to the block (its href's query without b=), as " (line=0-2-catalog)"; empty for none. */
export function filterAsk(href: string): string {
  const q = new URLSearchParams(href.split('?')[1] ?? '')
  q.delete('b')
  const s = decodeURIComponent(q.toString())
  return s ? ` (${s})` : ''
}

export function briefDigest(head: string, blocks: Block[], maxRows = DIGEST_ROWS): string {
  const out = [head]
  for (const b of blocks) {
    out.push('', `## ${b.title}`)
    if (b.lead) out.push(b.lead)
    // Figures one row per group, the group named first; filters as the address picks them (the on one in brackets).
    const groups = [...new Set((b.figures ?? []).map(f => f.group ?? ''))]
    for (const g of groups) out.push(`${g ? `${g}: ` : ''}${(b.figures ?? []).filter(f => (f.group ?? '') === g).map(f => `${f.label} ${f.value}${f.aside ? ` (${f.aside})` : ''}`).join(' · ')}`)
    // Each filter with the address part that picks it, so an agent can ask for that view itself (Owner 12-08: the text
    // face is a summary; the detail is one address away, and the agent has to be able to see which).
    if (b.filters?.length) out.push(`by: ${b.filters.map(f => `${f.on ? `[${f.label}]` : f.label}${f.on ? '' : filterAsk(f.href)}`).join(' · ')}`)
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
