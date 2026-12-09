/*
 * How far the blocks keep the widget standard (BRIEF-SPEC 5k; #brief?b=sdk-alignment): the standard gets finer
 * release by release, and every line's blocks are brought up to it over time; this block shows where that stands,
 * by line and by clause, and how it moved since the window before. A line's own blocks: #brief?b=sdk-alignment&line=<seat>
 * (its Board, or get_brief).
 *
 * The number is law_scan_ui_block_standard's own (scripts/ui-blocks/scan.py block_standard, the daily laws-checkup
 * job): one place per block and clause it misses, named "<line>/<block>: <clause>", of = brief blocks x clauses. This
 * file only groups the places the platform lists (GET /api/v1/readings/law-scan/places); it computes no number
 * (ZONE-2). A reading the readout has no value for says not measured, never 0 (LAW-8).
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, notMeasured, plainReason, rowsOf } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { scanPlacesPath, type ScanPlacesOne } from './scanPlaces'

export const ALIGNMENT_BLOCKS = defineBlocks('sdk-alignment')
export type AlignmentId = (typeof ALIGNMENT_BLOCKS)[number]

export const ALIGNMENT_READING = 'law_scan_ui_block_standard'
/** The clauses in the scanner's order (scan.py STANDARD), each with what keeping it means, for the rows' titles. */
export const CLAUSES: Record<string, string> = {
  'S': 'draws an S face (1a)',
  'card': 'has a summary form in the registry (1a)',
  'line': 'names the line that keeps its words (1a)',
  'ask': 'says the questions it answers (1a)',
  'tab': 'a Summary tab of 14 characters at most: the registry\'s tab, or its name (5e)',
  'own-card': 'works its own card out, not the frame\'s default S face (3b)',
  'big': 'a size above S, drawn by its own card (5d)',
  'in-summary': 'a preset shows it (5a)',
  'ask-said': 'its questions are someone\'s own words, not guessed (1a)',
}

/** What a line does to keep each clause, for the SDK card's breakdown. */
export const CLAUSE_FIX: Record<string, string> = {
  'S': 'Give the block an S face', 'card': 'Write its summary form in the registry', 'line': 'Name the line that keeps its words',
  'ask': 'Write the questions it answers', 'tab': 'Write a tab of 14 characters at most in the registry',
  'own-card': 'Build its own card in the block module', 'big': 'Draw a size above S from its own card',
  'in-summary': 'Put it in a summary preset', 'ask-said': "Replace the guessed ask with someone's own words (ask_source said)",
}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const SELF = UI_BLOCKS.find(b => b.id === 'sdk-alignment')
const hrefFor = (line?: string | null) => `#brief?b=sdk-alignment${line ? `&line=${encodeURIComponent(line)}` : ''}`
const PLACES = scanPlacesPath(ALIGNMENT_READING, 1).replace(/&days=1$/, '')

/** One miss as the scanner names it: "<line>/<block>: <clause>". */
export type Miss = { line: string; block: string; clause: string }
export const missOf = (target: string): Miss | null => {
  const m = target.match(/^([^/]+)\/([^:]+): (.+)$/)
  return m ? { line: m[1]!, block: m[2]!, clause: m[3]! } : null
}

const by = <T>(xs: readonly T[], key: (x: T) => string) => {
  const out = new Map<string, T[]>()
  for (const x of xs) out.set(key(x), [...(out.get(key(x)) ?? []), x])
  return [...out].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

/** The line the address cuts to: a line's own Board or get_brief line=; the SDK's own summary shows every line. */
const cutTo = (spec: BriefSpec) => (spec.line && spec.preset !== 'sdk' ? spec.line : null)

function build(_id: AlignmentId, spec: BriefSpec, src: BriefSources): Block {
  const title = NAME.get('sdk-alignment') ?? 'Standard alignment'
  const line = cutTo(spec)
  const base = { id: 'sdk-alignment' as const, title, source: `${ALIGNMENT_READING} (scripts/ui-blocks/scan.py block_standard, daily laws-checkup); places: ${PLACES}` }
  const cardBase = { id: 'sdk-alignment', name: title, tab: SELF?.tab ?? 'Alignment', scope: line ? `${line}'s blocks` : 'every line\'s blocks', at: null, every: 'daily', href: hrefFor(line), source: 'system' as const, chart: null,
    // Half a row, by Rules and guards, measured or not (Owner 12-08 evening: an S card here read too small).
    family: 'L' as const }
  const reason = !src.evaluation.ok ? src.evaluation.reason : null
  const r = src.evaluation.ok ? rowsOf(src.evaluation.data, ALIGNMENT_READING)[0] : undefined
  const pl: ScanPlacesOne | undefined = src.alignmentPlaces?.ok ? src.alignmentPlaces.data : src.alignmentPlaces ? { ok: false, why: src.alignmentPlaces.reason } : undefined
  if (reason || !r || r.value == null) {
    const why = reason ? plainReason(reason).text : r?.note ?? 'the readout served no row'
    const say = reason ? `${READ_MISS_TEXT[failKind(reason)]}: ${why}` : `not measured: ${why}`
    return { ...base, columns: ['Line', 'Blocks', 'Misses'], rows: [], empty: say, card: { ...cardBase, main: { value: '–', unit: 'misses' }, say, state: 'unmeasured', exceptions: [], size: 's' } }
  }
  const of = Number(r.labels?.of)
  const prev = r.prev
  const misses = (pl?.ok ? pl.places : []).flatMap(p => { const m = missOf(p.target); return m && (!line || m.line === line) ? [m] : [] })
  const placesWhy = !pl ? 'places not asked' : !pl.ok ? `places not read: ${pl.why}` : pl.truncated ? 'the scan kept only its first places' : ''
  // Whole: one row per line; a line's own: one row per block. Either way the clauses it misses, most first.
  const rows: Cell[][] = (line ? by(misses, m => m.block) : by(misses, m => m.line)).map(([k, ms]) => [
    { text: line ? NAME.get(k) ?? k : k, ...(line ? { sub: k } : { href: hrefFor(k) }) },
    { text: String(new Set(ms.map(m => m.block)).size) },
    { text: String(ms.length), tone: 'down' as const },
    { text: by(ms, m => m.clause).map(([c, cs]) => (line ? c : `${c} ${cs.length}`)).join(', '), title: by(ms, m => m.clause).map(([c]) => `${c}: ${CLAUSES[c] ?? c}`).join('\n') },
  ])
  const total = line ? misses.length : r.value
  const delta = !line && prev != null ? r.value - prev : null
  const trend = delta == null ? '' : delta < 0 ? ` · ${-delta} fewer than the window before` : delta > 0 ? ` · ${delta} more than the window before` : ' · as the window before'
  const blocksMissing = new Set(misses.map(m => `${m.line}/${m.block}`)).size
  const exceptions: CardException[] = rows.slice(0, 3).map(row => ({
    key: 'idle', text: row[0]!.text, aside: `${row[2]!.text} misses · ${row[3]!.text}`, href: line ? `#brief?b=${row[0]!.sub ?? ''}` : hrefFor(row[0]!.text), title: row[3]!.title,
  }))
  const card: CardSummary = {
    ...cardBase,
    main: { value: String(total), unit: total === 1 ? 'miss' : 'misses', ...(Number.isFinite(of) && of > 0 && !line ? { pct: `${Math.round((1 - r.value / of) * 100)}% kept` } : {}), tone: total ? 'idle' : 'done' },
    say: total ? `${blocksMissing} block${blocksMissing === 1 ? '' : 's'} ${line ? 'of this line ' : ''}miss part of the widget standard${trend}` : `every block ${line ? 'of this line ' : ''}keeps the whole widget standard${trend}`,
    state: total ? 'watch' : 'clear',
    exceptions,
    ...(placesWhy ? { notMeasured: [placesWhy] } : {}),
    size: total ? 'm' : 's',
  }
  return {
    ...base,
    columns: [line ? 'Block' : 'Line', 'Blocks', 'Misses', 'Clauses missed'],
    rows: placesWhy && !misses.length ? [[{ text: 'places' }, notMeasured(placesWhy), { text: String(total) }, { text: '' }]] : rows,
    empty: 'every block keeps the whole standard',
    lead: total ? `${total} misses${Number.isFinite(of) && !line ? ` of ${of} checks` : ''}${trend}` : undefined,
    notes: [`Clauses: ${Object.entries(CLAUSES).map(([c, w]) => `${c}: ${w}`).join('; ')}.`, 'A line\'s own blocks: #brief?b=sdk-alignment&line=<seat>.'],
    card,
  }
}

export const ALIGNMENT = blockModule({ ids: ALIGNMENT_BLOCKS, readings: { 'sdk-alignment': [ALIGNMENT_READING] }, build, card: true })
