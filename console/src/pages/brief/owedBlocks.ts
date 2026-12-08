/*
 * The owed page (preset=owed&line=<line>, no line: every line; task m_01M9557W4D part 2, CoS m_01M955X9AE): what
 * delivery left owed and which to pay back first. Three sources in one list, each row marked with its own:
 *   plan  a standard the line's rounds name, dated (expected_by or an item's verify_due) and not met: the same rule
 *         and count as the plan page's Owed card (owedObservations);
 *   debt  an entry of TECH_DEBT.md (the ledger debt read): with a line its entries, without one the count per domain;
 *   scan  a law scan that counts a stock (its definition says "A stock") and reads above 0. A flow (hits on the
 *         commits of a window) is no standing debt and is left out.
 * Every number is a count of a list the platform served or a reading's own value (LAW-8). What the reads do not serve
 * (which line a scan or a domain's debt belongs to) is said, never guessed. A scan row lists the places behind it, as
 * repo/file:line, from GET /readings/law-scan/places (10-cockpit/I113); a scan whose places were not read says unknown.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import type { Block, BriefSources, Cell, Reading } from './briefCells'
import { muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, CardTable, CardTableCell, Mark } from './cards/cardTypes'
import { EFFECT_WORDS, observeOf } from './closeWords'
import type { DebtEntry } from './lineDebt'
import type { LinePlanView, PlanCondition } from './planView'
import { placeCellText, placeText, type ScanPlace } from './scanPlaces'

export const OWED_BLOCKS = defineBlocks('owed-conclusion', 'owed-list')
export type OwedBlockId = (typeof OWED_BLOCKS)[number]
export const isOwedBlock = (id: string): id is OwedBlockId => (OWED_BLOCKS as readonly string[]).includes(id)

/** The law scans the page reads; only those whose definition says they count a stock are owed. */
export const OWED_SCANS = [
  'law_scan_debt', 'law_scan_clause_refs', 'law_scan_words', 'law_scan_owner_law', 'law_scan_ui_hardcoded_ids', 'law_scan_ui_api_direct',
  'law_scan_ui_api_imports', 'law_scan_ui_skill_ungenerated', 'law_scan_ui_layer_inverted', 'law_scan_ui_layer_unset', 'law_scan_ui_layer_order',
]
export const OWED_READINGS: Record<OwedBlockId, string[]> = { 'owed-conclusion': OWED_SCANS, 'owed-list': OWED_SCANS }

export const OWED_SOURCES = ['plan', 'debt', 'scan'] as const
export type OwedSource = (typeof OWED_SOURCES)[number]
/** due=: only the rows past their date (overdue) or due within seven days (week). */
export const OWED_DUES = ['overdue', 'week'] as const
export type OwedDue = (typeof OWED_DUES)[number]

/** Owed observations: standards with an observation date (expected_by, or an item's verify_due) whose observation is
 *  not met, read alone (observeOf: whether the delivery is in is the punch list's matter). The plan page's Owed card and
 *  this page count by this one rule. */
export function owedObservations<C extends PlanCondition>(obs: readonly C[], now: number) {
  return obs.map(c => ({ c, e: observeOf(c, now) })).filter(r => r.e.kind !== 'met' && (r.c.expectedBy != null || (r.c.facts ?? []).some(f => f.verifyDue)))
}

export type OwedRow = {
  source: OwedSource
  id: string
  what: string
  /** The line it belongs to, or why that is not served. */
  line: string | null
  /** Its observation date (plan), else null. */
  due: string | null
  overdue: boolean
  /** Since when it is owed (debt: first seen in TECH_DEBT.md's history), else null. */
  since: string | null
  /** Now against the target, in the source's words (0.3 of 0.5 · not met, P1, 12 in 2 repos). */
  now: string
  mark: Mark
  /** How many it stands for (a domain's count, a scan's count); 1 for a single standard or entry. */
  count: number
  href: string | null
  title: string
  /** A scan row's places (owed-list only): the places the route listed, or why they were not read. */
  places?: { list: ScanPlace[]; count: number; truncated: boolean } | { why: string }
}

const DAY_MS = 86_400_000
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const day = (iso: string) => DAY.format(new Date(iso))
const days = (from: string, now: number) => Math.max(0, Math.floor((now - Date.parse(from)) / DAY_MS))
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const enc = encodeURIComponent

/** What the page reads, worked out once: the rows of each source, or why a source is not read. */
export type OwedView = { rows: OwedRow[]; missing: { source: OwedSource; why: string; /** A few words for the small card. */ short: string }[] }

export function owedView(spec: BriefSpec, src: BriefSources, plan: LinePlanView | null, now: number): OwedView {
  const rows: OwedRow[] = []
  const missing: OwedView['missing'] = []
  const line = spec.line
  // plan: one line's observations; across lines there is no read of them yet.
  if (!line) missing.push({ source: 'plan', why: 'not measured across lines: no read serves every line\'s observations; open one line (line=)', short: 'plan: one line at a time' })
  else if (!plan) missing.push({ source: 'plan', why: src.ledger && !src.ledger.ok ? `ledger not read (${src.ledger.reason})` : 'ledger not read', short: 'plan: ledger not read' })
  else if (!plan.observations) missing.push({ source: 'plan', why: 'the line writes no rounds: no observation is dated', short: 'plan: no rounds' })
  else
    for (const { c, e } of owedObservations(plan.observations, now))
      rows.push({
        source: 'plan', id: c.id, what: c.title ?? c.id, line, due: e.due, overdue: e.kind === 'overdue' || (e.due != null && Date.parse(e.due) < now), since: null,
        now: `${e.text}${e.detail ? ` (${e.detail})` : ''}`, mark: e.mark, count: 1,
        href: `#brief?b=plan-verifying&line=${enc(line)}&row=${enc(c.id)}`, title: `${c.id} ${c.title ?? ''} · round ${c.round} · ${c.reason}${c.movedBy?.length ? ` · delivered by ${c.movedBy.join(', ')}` : ''}`,
      })
  // debt: the register's entries for the line, or the count per domain for every line.
  const debt = line ? src.debt : src.debtAll
  if (!debt) missing.push({ source: 'debt', why: 'debt not read', short: 'debt: not read' })
  else if (!debt.ok) missing.push({ source: 'debt', why: `debt not read (${debt.reason})`, short: 'debt: not read' })
  else if (!debt.data.measured) missing.push({ source: 'debt', why: `debt not measured: ${debt.data.why ?? 'the platform did not say why'}`, short: 'debt: not measured' })
  else if (line) rows.push(...(debt.data.entries ?? []).map(d => debtRow(d, line)))
  else {
    for (const [domain, n] of Object.entries(debt.data.by_domain ?? {}).sort((a, b) => b[1] - a[1]))
      rows.push({ source: 'debt', id: domain, what: `${n} entr${n === 1 ? 'y' : 'ies'} of domain ${domain}`, line: domain, due: null, overdue: false, since: null, now: `${n}`, mark: 'idle', count: n, href: null, title: `TECH_DEBT.md entries whose domain is ${domain}` })
    const loose = debt.data.no_domain ?? []
    if (loose.length) rows.push({ source: 'debt', id: 'no domain', what: `${loose.length} entries naming no domain`, line: null, due: null, overdue: false, since: null, now: `${loose.length}`, mark: 'idle', count: loose.length, href: null, title: loose.join(', ') })
  }
  // scan: the stock scans above 0, one row each.
  const ev = src.evaluation
  if (!ev.ok) missing.push({ source: 'scan', why: `readings not read (${ev.reason})`, short: 'scan: not read' })
  else {
    // Whose a scan is: the domain its name starts with (law_scan_<domain>_...), among the domains the debt read serves:
    // the line's own with line=, every domain without. A line's page keeps only its own domains' scans; a scan no
    // domain claims sits on the every-line page (CoS m_01M95ENXB6).
    const domains = debt?.ok ? (line ? debt.data.domains ?? [] : Object.keys(debt.data.by_domain ?? {})) : []
    const domainOf = (name: string) => domains.find(d => name.startsWith(`law_scan_${d}_`)) ?? null
    const read = (ev.data.readings ?? []).filter(r => OWED_SCANS.includes(r.name) && !/A flow/.test(r.definition?.rule ?? '') && (!line || domainOf(r.name)))
    const unread = read.filter(r => r.status !== 'ok' || r.value == null).map(r => r.name)
    // The places behind each row, when the page asked for them (owed-list): a scan not read says why, never none.
    const pl = src.scanPlaces
    const placesOf = (name: string): OwedRow['places'] => {
      if (!pl) return undefined
      if (!pl.ok) return { why: pl.reason }
      const one = pl.data[name]
      return !one ? { why: 'not read' } : one.ok ? { list: one.places, count: one.count, truncated: one.truncated } : { why: one.why }
    }
    for (const r of read.filter(r => r.status === 'ok' && (r.value ?? 0) > 0)) {
      const places = placesOf(r.name)
      rows.push({ ...scanRow(r, line ?? domainOf(r.name)), ...(places ? { places } : {}) })
    }
    if (line && !debt?.ok) missing.push({ source: 'scan', why: 'whose scans these are is read from the line\'s domains (the debt read), which was not read', short: 'scan: domains not read' })
    if (unread.length) missing.push({ source: 'scan', why: `no reading in the window: ${unread.map(n => n.replace(/^law_scan_/, '')).join(', ')}`, short: `scan: ${unread.length} without a reading` })
  }
  return { rows: sortOwed(rows), missing }
}

function debtRow(d: DebtEntry, line: string): OwedRow {
  return {
    source: 'debt', id: d.id, what: d.title, line, due: null, overdue: false, since: d.first_seen?.at ?? null,
    now: d.priority ?? 'no priority', mark: d.priority === 'P0' || d.priority === 'P1' ? 'you' : 'idle', count: 1,
    href: `#brief?b=plan-debt&line=${enc(line)}`, title: [d.id, d.title, d.evidence, d.fix && `fix: ${d.fix}`].filter(Boolean).join(' · '),
  }
}

function scanRow(r: Reading, line: string | null): OwedRow {
  const repos = (r.labels?.by_repo ?? '').split(',').map(s => s.trim()).filter(s => s && !/ 0$/.test(s))
  return {
    source: 'scan', id: r.name, what: '', line, due: null, overdue: false, since: null,
    now: `${r.value}${repos.length ? ` · ${repos.join(', ')}` : ''}`, mark: 'idle', count: 1, href: null,
    title: `${r.name}: ${r.value} ${r.unit ?? ''}${r.labels?.rule ? ` · rule ${r.labels.rule}` : ''}`,
  }
}

/** Overdue first (longest overdue first), then by due date, then the longest owed, then the rest by source. */
export function sortOwed(rows: OwedRow[]): OwedRow[] {
  const rank = (r: OwedRow) => (r.overdue ? 0 : r.due ? 1 : r.since ? 2 : 3)
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.due && b.due ? Date.parse(a.due) - Date.parse(b.due) : 0) || (a.since && b.since ? Date.parse(a.since) - Date.parse(b.since) : 0) || OWED_SOURCES.indexOf(a.source) - OWED_SOURCES.indexOf(b.source) || b.count - a.count || a.id.localeCompare(b.id))
}

/** The rows the address keeps: of=<source>, due=overdue|week. */
export function filterOwed(rows: OwedRow[], of: OwedSource | null, due: OwedDue | null, now: number): OwedRow[] {
  return rows.filter(r => (!of || r.source === of) && (!due || (due === 'overdue' ? r.overdue : r.overdue || (r.due != null && Date.parse(r.due) - now <= 7 * DAY_MS))))
}

const whenText = (r: OwedRow, now: number) =>
  r.overdue && r.due ? `overdue ${days(r.due, now)} d (${day(r.due)})` : r.due ? `due ${day(r.due)}` : r.since ? `owed ${days(r.since, now)} d` : '–'

/** The address of this page with a filter changed. */
export function owedHref(spec: BriefSpec, change: { of?: OwedSource | null; due?: OwedDue | null; line?: string | null }): string {
  const q = new URLSearchParams({ preset: 'owed' })
  const line = 'line' in change ? change.line : spec.line
  if (line) q.set('line', line)
  const of = 'of' in change ? change.of : spec.of
  if (of) q.set('of', of)
  const due = 'due' in change ? change.due : spec.due
  if (due) q.set('due', due)
  return `#brief?${q.toString()}`
}

/** A scan row's places for the text face: the first few, then how many more, or unknown. */
const placesWord = (r: OwedRow) => {
  const p = r.places
  if (!p) return ''
  if ('why' in p) return ' · places: unknown'
  const more = Math.max(p.count, p.list.length) - Math.min(p.list.length, PLACES_SHOWN)
  return p.list.length ? ` · at ${p.list.slice(0, PLACES_SHOWN).map(placeText).join(', ')}${more > 0 ? ` +${more} more` : ''}` : ''
}

const SOURCE_WORD: Record<OwedSource, string> = { plan: 'plan', debt: 'debt', scan: 'scan' }
const total = (rows: OwedRow[]) => rows.reduce((n, r) => n + r.count, 0)

export function owedBlock(id: OwedBlockId, spec: BriefSpec, src: BriefSources, plan: LinePlanView | null, now = Date.now()): Block {
  const v = owedView(spec, src, plan, now)
  const shown = filterOwed(v.rows, spec.of, spec.due, now)
  const rows: Cell[][] = shown.map(r => [
    { text: SOURCE_WORD[r.source] },
    { text: r.what ? `${r.id} ${clip(r.what, 70)}` : r.id, title: r.title },
    r.line ? { text: r.line } : muted('no owner', 'no domain claims it: its name starts with no domain the debt read serves'),
    r.due || r.since ? { text: whenText(r, now), ...(r.overdue ? { tone: 'down' as const } : {}) } : muted('–', 'no date served'),
    { text: r.now + placesWord(r) },
  ])
  const base: Block = {
    id, title: NAME.get(id) ?? id, columns: ['Source', 'Owed', 'Line', 'Due / owed for', 'Now vs target'], rows,
    source: `observations from the line's ledger · debt from the ledger debt read${spec.line ? ' for the line' : ', per domain'} · law scans from the evaluation readout (${OWED_SCANS.length} law_scan_* readings)`,
    notes: v.missing.map(m => `${m.source}: ${m.why}`),
    ...(rows.length ? { lead: `${total(shown)} owed: ${OWED_SOURCES.map(s => `${s} ${total(shown.filter(r => r.source === s))}`).join(' · ')} · overdue ${shown.filter(r => r.overdue).length}` } : { empty: 'nothing owed in what was read' }),
  }
  return { ...base, card: id === 'owed-conclusion' ? conclusionCard(spec, v, now) : listCard(spec, v, shown, now) }
}

function cardBase(id: OwedBlockId, spec: BriefSpec, now: number, rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say' | 'size'>): CardSummary {
  return { id, name: NAME.get(id) ?? id, scope: spec.line ?? 'every line', at: new Date(now).toISOString(), every: '60 s', state: rest.exceptions?.length ? 'watch' : 'clear', exceptions: [], chart: null, href: owedHref(spec, {}), source: 'system', ...rest }
}

/** The sources not read at all: missing, and no row of theirs (a source with some rows read counts as read). */
const unreadSources = (v: OwedView) => OWED_SOURCES.filter(s => !v.rows.some(r => r.source === s) && v.missing.some(m => m.source === s))

function conclusionCard(spec: BriefSpec, v: OwedView, now: number): CardSummary {
  const n = total(v.rows)
  const overdue = v.rows.filter(r => r.overdue)
  const next = v.rows.filter(r => r.due && !r.overdue)[0]
  // The three owed longest: past their date first (longest overdue), then the longest owed without a date.
  const longest = [...overdue, ...v.rows.filter(r => !r.overdue && r.since)].slice(0, 3)
  // A source is read when it gave rows or said nothing is missing (some scans may have no reading and others do).
  const unread = unreadSources(v)
  const read = OWED_SOURCES.filter(s => !unread.includes(s))
  return cardBase('owed-conclusion', spec, now, {
    size: 'm',
    // A source not read makes the number a floor, never the whole: "≥ 2 owed · plan not read" (CoS m_01M96NNFFT ①).
    main: { value: !read.length ? '–' : unread.length ? `≥ ${n}` : String(n), unit: read.length && unread.length ? `owed · ${unread.join(', ')} not read` : 'owed' },
    say: `${OWED_SOURCES.map(s => (read.includes(s) ? `${s} ${total(v.rows.filter(r => r.source === s))}` : `${s} –`)).join(' · ')} · overdue ${overdue.length}${next?.due ? ` · next due ${day(next.due)}` : ''}`,
    exceptions: longest.map((r): CardException => ({ key: r.overdue ? 'idle' : 'waiting', text: r.what ? `${r.id} ${clip(r.what, 40)}` : r.id, aside: `${SOURCE_WORD[r.source]} · ${whenText(r, now)}`, href: r.href ?? owedHref(spec, { of: r.source }) })),
    // The small card keeps the number, its parts and the three; why a source is short is said in a few words, in full
    // on the list (PROD 12-06 04:28 CT: the long reasons and three chips ran out of the card).
    chart: null,
    state: read.length === 0 ? 'unmeasured' : overdue.length ? 'watch' : 'clear',
    ...(v.missing.length ? { notMeasured: v.missing.map(m => m.short) } : {}),
    zero: n === 0 && v.missing.length === 0,
  })
}

/** A source's group folds at first when it holds more rows than this. */
const FOLD_OVER = 8

/** The places a scan row lists under it (PLACES_SHOWN of them, then how many more), or unknown with why. A place wraps
 *  rather than cuts: at 390 its column held "harnessSession.t…", never the line (12-08). */
const PLACES_SHOWN = 5
function placeRows(r: OwedRow): CardTable['rows'] {
  const p = r.places
  if (!p) return []
  const id = (k: string) => `scan-${r.id}-${k}`
  if ('why' in p) return [{ id: id('unknown'), cells: [{ text: '' }, { text: 'places: unknown', muted: true, title: `GET /readings/law-scan/places: ${p.why}` }, { text: '' }, { text: '' }, { text: '' }] }]
  const shown = p.list.slice(0, PLACES_SHOWN)
  const rows: CardTable['rows'] = shown.map((x, i) => ({
    id: id(String(i)),
    cells: [
      { text: '' },
      { text: `↳ ${placeCellText(x)}`, wrap: true, title: [placeText(x), x.target && `breaks ${x.target}`, x.commit && `added in ${x.commit.slice(0, 9)}`].filter(Boolean).join(' · ') },
      x.owner && x.owner !== 'unknown' ? { text: x.owner, muted: true } : { text: 'unknown', muted: true, title: 'no row of the map covers this path' },
      { text: '' },
      { text: x.target || '–', muted: !x.target },
    ],
  }))
  const more = Math.max(p.count, p.list.length) - shown.length
  if (more > 0) rows.push({ id: id('more'), cells: [{ text: '' }, { text: `+${more} more place${more === 1 ? '' : 's'}${p.truncated ? ' (the record lists at most 2000)' : ''}`, muted: true }, { text: '' }, { text: '' }, { text: '' }] })
  return rows
}

function listCard(spec: BriefSpec, v: OwedView, shown: OwedRow[], now: number): CardSummary {
  const cell = (r: OwedRow): CardTableCell[] => [
    { text: r.overdue ? '!' : '○', mark: r.overdue ? 'idle' : r.mark, title: r.overdue ? 'overdue' : 'owed', tick: true },
    { text: r.what ? `${r.id} ${clip(r.what, 44)}` : r.id, title: r.title, ...(r.href ? { href: r.href } : {}) },
    r.line ? { text: r.line } : { text: 'no owner', muted: true, title: 'no domain claims it: its name starts with no domain the debt read serves' },
    r.due || r.since ? { text: whenText(r, now), ...(r.overdue ? { mark: 'idle' as Mark } : {}) } : { text: '–', muted: true },
    { text: r.now, title: r.now },
  ]
  const tableRows: CardTable['rows'] = []
  for (const s of OWED_SOURCES) {
    const rs = shown.filter(r => r.source === s)
    const why = v.missing.find(m => m.source === s)
    if (!rs.length && !why) continue
    const fold = rs.length > FOLD_OVER && !spec.of
    tableRows.push({ id: `g-${s}`, cells: [], group: { text: s, aside: why && !rs.length ? 'not read' : String(total(rs)), title: why?.why ?? `${s}: ${rs.length} row${rs.length === 1 ? '' : 's'}`, href: owedHref(spec, { of: s }), link: spec.of === s ? '' : `only ${s} ›`, ...(fold ? { fold: true } : {}) } })
    if (!rs.length) tableRows.push({ id: `${s}-none`, cells: [{ text: '' }, { text: why!.why, muted: true }, { text: '' }, { text: '' }, { text: '' }] })
    else
      for (const r of rs) {
        tableRows.push({ id: `${s}-${r.id}`, ...(fold ? { under: `g-${s}` } : {}), cells: cell(r) })
        tableRows.push(...placeRows(r).map(p => ({ ...p, ...(fold ? { under: `g-${s}` } : {}) })))
      }
  }
  const filters = [
    ...OWED_SOURCES.map(s => ({ label: s, href: owedHref(spec, { of: spec.of === s ? null : s }), on: spec.of === s })),
    ...OWED_DUES.map(d => ({ label: d === 'week' ? 'due ≤ 7 d' : d, href: owedHref(spec, { due: spec.due === d ? null : d }), on: spec.due === d })),
    ...(spec.line ? [{ label: 'every line', href: owedHref(spec, { line: null }), on: false }] : []),
  ]
  return cardBase('owed-list', spec, now, {
    size: 'hero',
    main: { value: `${unreadSources(v).length && !spec.of ? '≥ ' : ''}${total(shown)}`, unit: `owed${spec.of || spec.due ? ' (filtered)' : ''}${unreadSources(v).length && !spec.of ? ` · ${unreadSources(v).join(', ')} not read` : ''}` },
    say: `overdue first, then by due date, then the longest owed`,
    side: [`${shown.filter(r => r.overdue).length} overdue · ${shown.filter(r => r.due && !r.overdue).length} dated ahead · ${shown.filter(r => !r.due).length} without a date`],
    filters,
    table: {
      columns: ['', 'Owed', 'Line', 'Due / owed for', 'Now vs target'],
      rows: tableRows,
      legend: {
        note: 'plan rows: standards with an observation date not met yet. debt rows: TECH_DEBT.md entries. scan rows: law scans counting a stock above 0.',
        groups: [{ head: 'Observations', words: EFFECT_WORDS.filter(w => w.kind !== 'not shipped yet').map(w => ({ word: w.word, means: w.means })) }],
        fold: true,
      },
    },
    // Why a source is short, in full (the conclusion card says it in a few words).
    ...(v.missing.length ? { lines: v.missing.map(m => `${m.source}: ${m.why}`) } : {}),
    foot: [`${shown.length} row${shown.length === 1 ? '' : 's'}${shown.length !== v.rows.length ? ` of ${v.rows.length}` : ''}`],
    state: shown.some(r => r.overdue) ? 'watch' : 'clear',
  })
}
