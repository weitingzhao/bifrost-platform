import { type Block, type BriefSources, type Evaluation, NOT_MEASURED, NOT_READ_HERE, deltaText, prevText, rowsOf, valueText } from './briefCells'
import type { BlockId, BriefSpec, CiBlockId } from './briefSpec'
import { SERVICE_READINGS, TWO_WINDOW_READINGS, isServiceBlock, serviceBlock } from './servicesBlocks'

export * from './briefCells'

/*
 * The brief's blocks, built from what the system answered: the services blocks (servicesBlocks) and the CI blocks
 * here. A read that failed is that block's reason; a reading the readout has no value for says "not measured" (LAW-8).
 */

export const READINGS_FOR: Record<BlockId, string[]> = {
  ...SERVICE_READINGS,
  'ci-runs': ['ci_success_ratio'],
  'ci-duration': ['ci_run_p50_seconds'],
  'ci-queue': ['ci_queue_p50_seconds'],
  'ci-failures': ['ci_failures'],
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
  const notes = [...(b.notes ?? []), ...[...why].map(([title, names]) => `${names.join(', ')}: ${title}`)]
  return notes.length ? { ...b, notes } : b
}

/** The blocks a recipe asks for, in its order. A failed evaluation read empties the CI blocks with its reason. */
export function buildBlocks(spec: BriefSpec, src: BriefSources): Block[] {
  return spec.blocks.map(id => withNotes(buildBlock(id, spec, src)))
}

function buildBlock(id: BlockId, spec: BriefSpec, src: BriefSources): Block {
  if (isServiceBlock(id)) return serviceBlock(id, spec, src)
  if (!src.evaluation.ok) {
    const b = ciBlock(id, {}, spec)
    return { ...b, rows: [], empty: `readings not read: ${src.evaluation.reason}` }
  }
  const b = ciBlock(id, src.evaluation.data, spec)
  const lead = id === 'ci-failures' ? undefined : worseLead(b.rows)
  return lead ? { ...b, lead } : b
}

export const DIGEST_ROWS = 12

/**
 * The agent's face of the same blocks: compact text with the window said once at the top, each block's lead, its
 * columns once and its rows as "a | b | c" (the first DIGEST_ROWS in the block's own order, then how many are left),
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
      for (const row of b.rows.slice(0, maxRows)) out.push(row.map(c => c.text).join(' | '))
      if (b.rows.length > maxRows) {
        const n = b.rows.length - maxRows
        out.push(`+${n} more row${n === 1 ? '' : 's'} (open the page for all)`)
      }
    }
    for (const n of b.notes ?? []) out.push(`note: ${n}`)
    out.push(`source: ${b.source}`)
  }
  return out.join('\n')
}
