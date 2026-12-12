/*
 * Rules and guards (#brief?b=plugin-rules; line sdk-widget-shell): every rule of the SDK standard and what keeps it, so
 * drift is found by the system, not by the Owner (Owner 12-08, the SDK page's review: drift found, counted, stopped).
 * These are the Standard question of the SDK's frame (sdkGrid.ts): how a thing is made. Whether it is connected to
 * the layer above (events seen, routes read, widgets registered, blocks in a summary) is the Connected question, read
 * on the layer blocks, not here. Each rule names its layer.
 * A rule is held one of three ways:
 *   frame   the frame draws it for every block, so a line cannot drift from it; a test fails if the frame breaks it;
 *   scan    the daily scan (scripts/ui-blocks/scan.py, laws-checkup) counts what drifts: a law_scan_ui_* reading; or
 *           the map does, each of its rounds (checks of the book from the map);
 *   none    nothing checks it yet: said, so it is a gap anyone can see.
 * Every drift number is a reading's own value (GET /api/v1/readings/evaluation); a reading with no value says not
 * measured, never 0 (LAW-8). This file lists the rules and lays out what the readout computed (ZONE-2).
 */

import { defineBlocks, UI_BLOCKS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, notMeasured, plainReason, sumOf } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, CardTable } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { type Probe, PROBE_SINCE, probeOf, probeText } from './sdkProbes'
import { BOOK_CHECKS, type BookLayerId, checkRows, placesHref, readCheck, readoutNames, SCAN_RULE, shareText, totalOf } from './sdkBook'

export const SDK_RULES_BLOCKS = defineBlocks('plugin-rules')
export type SdkRulesId = (typeof SDK_RULES_BLOCKS)[number]

type Held = 'frame' | 'scan' | 'none'
/** One rule: what it says, how it is held, and the guard (the test, the reading, or what is missing). */
/** The layer of the SDK a rule holds (sdkGrid: sources, reads, blocks, assembly, code). */
export type RuleLayer = BookLayerId
/** short: the rule in a few words, for a bar's legend; fix: what a line does to clear one place it lists. */
export type Rule = { id: string; layer: RuleLayer; rule: string; held: Held; guard: string; reading?: string; unit?: string; short?: string; fix?: string }

/** The SDK standard's rules (Brief spec 1a, 3b, 5a; ZONE-2), the frame's first, then the scanned, then the unchecked. */
export const SDK_RULE_LIST: Rule[] = [
  { id: 'tile-card', layer: 'assembly', held: 'frame', rule: 'A tile of a summary strip has its card on the page', guard: 'CardGrid keep · cards/__tests__/CardGrid.test.tsx' },
  { id: 'head-levels', layer: 'assembly', held: 'frame', rule: 'A head says Lobby › Summary › Widget and leads to every summary', guard: 'headWhere.kindOf · __tests__/briefHeadOf.test.tsx' },
  { id: 'agent-levels', layer: 'assembly', held: 'frame', rule: 'The agent view says the same levels, with the addresses up, down and across', guard: 'headWhere.whereText · __tests__/briefHeadOf.test.tsx' },
  { id: 'one-build', layer: 'blocks', held: 'frame', rule: 'The agent view and the page come from one build of the blocks', guard: 'briefText over buildBlocks · __tests__/widgetContract.test.ts' },
  { id: 'not-zero', layer: 'blocks', held: 'frame', rule: 'Not measured is said, never drawn as 0', guard: 'the not-read face · cards/__tests__/CardGrid.test.tsx' },
  { id: 'width', layer: 'blocks', held: 'frame', rule: 'A page uses the screen width; number columns stay narrow', guard: 'brief.css · no test: checked by eye' },
  // Every rule a daily scan measures: the Standard checks of the SDK's book (sdk-checks.json), its one definition.
  ...BOOK_CHECKS.filter(c => c.question === 'standard').map(c => ({ id: c.id, layer: c.layer, held: 'scan' as const, reading: c.reading, unit: c.unit, rule: c.rule!, short: c.short, fix: c.fix, guard: '' })),
  { id: 'links', layer: 'blocks', held: 'none', rule: 'Every link on a card opens a page that draws', guard: 'nothing checks it yet' },
  { id: 'phone', layer: 'blocks', held: 'none', rule: 'A widget reads on a phone: nothing one character a line, nothing cut off', guard: 'nothing checks it yet' },
]

export const SDK_RULES_READINGS: Record<SdkRulesId, string[]> = { 'plugin-rules': readoutNames(SDK_RULE_LIST.flatMap(r => (r.reading ? [r.reading] : []))) }

const LINE = UI_BLOCKS.find(b => b.id === 'plugin-rules')?.line ?? ''
const HREF = `#brief?b=plugin-rules${LINE ? `&line=${LINE}` : ''}`
const HELD_WORD: Record<Held, string> = { frame: 'the frame', scan: 'daily scan', none: 'nothing' }
const heldWord = (r: Rule) => (r.reading?.startsWith('map_') ? 'the map' : HELD_WORD[r.held])
const COLUMNS = ['Rule', 'Held by', 'Guard', 'Drift now']
const SOURCE = 'the rules of the plugin standard (sdkRulesBlock.ts) · drift from law_scan_ui_* (GET /api/v1/readings/evaluation; scripts/ui-blocks/scan.py, run by the daily laws-checkup)'
const NOTES = [
  'Held by the frame: every block is drawn so, a line cannot drift from it; the guard is the test that fails if the frame breaks it.',
  'Held by the daily scan: the count is what drifts today, read from the scan of main; a rule not measured has no record from the scan yet.',
  'Held by nothing: no check exists yet; the rule is said so the gap shows.',
]

/** A rule's drift: its reading's value when measured, null when not, and why. */
/** old: the reading was counted under another rule version of the scan (another unit: lines, not files), so it is no
 *  drift of this rule and in no sum, as the SDK card leaves it out (sdkBook readCheck). */
export type Drift = { rule: Rule; value: number | null; of: number | null; why: string; probe?: Probe; old?: { rule: string; n: number } }

export function driftsOf(src: BriefSources, now = Date.now()): { ok: true; drifts: Drift[] } | { ok: false; why: string; kind: ReturnType<typeof failKind> } {
  if (!src.evaluation.ok) return { ok: false, why: plainReason(src.evaluation.reason).text, kind: failKind(src.evaluation.reason) }
  return { ok: true, drifts: SDK_RULE_LIST.map(rule => {
    if (!rule.reading) return { rule, value: null, of: null, why: '' }
    const rs = checkRows(src, rule.reading)
    const value = sumOf(rs)
    const ofLabel = rs.find(r => r.labels?.of != null)?.labels?.of
    const old = value == null ? undefined : rs.find(r => r.value != null && r.labels?.rule && r.labels.rule !== SCAN_RULE)?.labels?.rule
    if (old) return { rule, value: null, of: null, old: { rule: old, n: Math.round(value!) }, why: `counted by the scan's rule ${old}, main has ${SCAN_RULE}: another unit, no drift of this rule until the next daily scan`, probe: probeOf(rs, PROBE_SINCE[rule.reading], now) }
    return { rule, value: value == null ? null : Math.round(value), of: ofLabel != null && /^\d+$/.test(ofLabel) ? Number(ofLabel) : null, why: rs.find(r => r.note)?.note ?? `${rule.reading}: not measured`, probe: probeOf(rs, PROBE_SINCE[rule.reading], now) }
  }) }
}

/** The drift as words: the card marks it with a dot (mark), the table with its tone. */
export function driftOf(d: Drift): { text: string; key: 'done' | 'todo' | 'idle' | null; href?: string; why?: string } {
  const r = d.rule
  if (r.held === 'frame') return { text: '0 by construction', key: 'done' }
  if (r.held === 'none') return { text: 'not checked', key: 'todo' }
  if (d.old) return { text: `${d.old.n} places · old scan`, key: null, why: d.why }
  // No number: the probe says whether it is due (a wait) or silent or unknown (a fault, marked as drift is).
  if (d.value == null) return { text: d.probe ? probeText(d.probe) : 'not measured', key: d.probe && d.probe.state !== 'waiting' ? 'idle' : null, why: d.why }
  if (!d.value) return { text: '0', key: 'done' }
  return { text: `${d.value} ${r.unit}${d.of != null ? ` of ${d.of}` : ''}`, key: 'idle', href: placesHref(r.reading!) }
}

function driftCell(d: Drift): Cell {
  const x = driftOf(d)
  if (x.why != null) return x.key ? { text: x.text, tone: 'down', title: x.why } : { ...notMeasured(x.why), text: x.text }
  return { text: x.text, ...(x.key === 'idle' ? { tone: 'down' as const } : {}), ...(x.href ? { href: x.href } : {}) }
}

/** The order a reader wants: what drifts most, then what nothing checks, then what is not measured, then the scanned
 *  at 0, then what the frame holds. */
const rank = (d: Drift) => (d.rule.held === 'frame' ? 4 : d.rule.held === 'none' ? 1 : d.value == null ? 2 : d.value > 0 ? 0 : 3)
const ordered = (ds: Drift[]) => [...ds].sort((a, b) => rank(a) - rank(b) || (b.value ?? 0) - (a.value ?? 0))

const rowOf = (d: Drift): Cell[] => [{ text: d.rule.rule }, { text: heldWord(d.rule) }, d.rule.reading ? { text: d.rule.reading } : { text: d.rule.guard }, driftCell(d)]

function cardCell(d: Drift): CardTable['rows'][number]['cells'][number] {
  const x = driftOf(d)
  if (x.why != null) return { text: x.text, mark: x.key ?? 'none', title: x.why }
  return { text: x.text, ...(x.key ? { mark: x.key } : {}) }
}

function cardTable(ds: Drift[]): CardTable {
  // Drift in the middle column, which takes the room; who holds it in the narrow last one (the list layout's 72 px).
  return { columns: ['Rule', 'Drift now', 'Held by'], layout: 'list', rows: ordered(ds).map(d => ({ id: d.rule.id, cells: [{ text: d.rule.rule, title: d.rule.reading ?? d.rule.guard }, cardCell(d), { text: heldWord(d.rule) }] })) }
}

function block(id: SdkRulesId, src: BriefSources, now: number): Block {
  const title = BLOCK_NAME.get(id) ?? id
  const count = (h: Held) => SDK_RULE_LIST.filter(r => r.held === h).length
  const base = { id, name: title, scope: 'every rule of the plugin standard', every: '60 s', href: HREF, source: 'system' as const, size: 'hero' as const, fit: true, at: new Date(now).toISOString(), chart: null, family: 'L' as const }
  const read = driftsOf(src, now)
  if (!read.ok) {
    return { id, title, columns: COLUMNS, rows: SDK_RULE_LIST.map(r => [{ text: r.rule }, { text: heldWord(r) }, { text: r.reading ?? r.guard }, muted('–')]), source: SOURCE, notes: NOTES,
      card: { ...base, main: { value: '–', unit: 'rules drift' }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [] } }
  }
  const ds = read.drifts
  const scanned = ds.filter(d => d.rule.held === 'scan')
  const measured = scanned.filter(d => d.value != null)
  const drifting = measured.filter(d => d.value! > 0).sort((a, b) => b.value! - a.value!)
  const none = count('none')
  // The Standard column of the SDK's book, summed as the SDK card sums it (totalOf), so the two agree.
  const col = totalOf(BOOK_CHECKS.filter(c => c.question === 'standard').map(c => readCheck(c, checkRows(src, c.reading))))
  const exceptions: CardException[] = drifting.slice(0, 3).map(d => ({ key: 'idle', text: d.rule.rule, aside: `${d.value} ${d.rule.unit}`, href: placesHref(d.rule.reading!), title: `${d.rule.reading}: the places, file and line each` }))
  const card: CardSummary = {
    ...base,
    // The share that keeps the rules over every file and block they checked (Owner 12-08 evening), the part of the SDK
    // card's Standard; the count of rules drifting beside it.
    main: col.in ? { value: shareText(col), unit: 'keep the rules', aside: [`${col.keep} of ${col.of}`, `${drifting.length} of ${measured.length} rules drifting`, col.out.length ? `${col.out.length} not in the sum` : ''].filter(Boolean).join(' · '), tone: drifting.length ? 'idle' : 'done' }
      : measured.length ? { value: `${drifting.length} of ${measured.length}`, unit: 'drifting', aside: 'of the rules measured', tone: drifting.length ? 'idle' : 'done' } : { value: '–', unit: 'drifting', aside: scanned[0]?.probe ? probeText(scanned[0].probe) : 'no probe has read' },
    say: `${count('frame')} rules the frame holds; ${scanned.length} a daily scan measures (${measured.length} read so far); ${none} nothing checks yet.`,
    ...(measured.length ? { gauge: { good: count('frame') + measured.length - drifting.length, of: SDK_RULE_LIST.length, what: 'rules are checked and hold', was: null } } : {}),
    state: drifting.length || none ? 'watch' : measured.length ? 'clear' : 'unmeasured',
    exceptions,
    legend: [
      { key: 'done', label: 'Frame', value: count('frame'), href: HREF, title: 'Held by the frame: a test fails if it breaks' },
      { key: 'idle', label: 'Drifting', value: drifting.length, href: HREF, title: 'Measured by the daily scan, above 0' },
      { key: 'none', label: 'Probe, no number yet', value: scanned.length - measured.length, href: HREF, title: 'A probe scans it daily; it has sent no record yet (the table says when it is due, or that it is silent)' },
      { key: 'todo', label: 'Nothing checks', value: none, href: HREF, title: 'No check exists yet' },
    ],
    table: cardTable(ds),
    // The key beside the number, not under the table where the card's rows cut it.
    keyFirst: true,
  }
  return { id, title, columns: COLUMNS, rows: ordered(ds).map(rowOf), source: SOURCE, notes: NOTES, card,
    lead: `${count('frame')} held by the frame, ${scanned.length} scanned daily (${drifting.length} drifting of ${measured.length} read), ${none} not checked` }
}

export function sdkRulesBlock(id: SdkRulesId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return block(id, src, now)
}

/** Rules and guards (Brief spec 3b). */
export const SDK_RULES = blockModule({ ids: SDK_RULES_BLOCKS, readings: SDK_RULES_READINGS, build: sdkRulesBlock, card: true })
