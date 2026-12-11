/*
 * The audit page (preset=verify, line=<line> or every line; task m_01M96BGKTA, 10-cockpit/I35, LANE-AUDIT-PAGE): of what
 * reached PROD, what the audit has accepted, what waits on time, what fell short and what nobody asked it to check.
 * Its spec is the audit line's (audit-page-spec.md, 12-audit); its look the mockup's (audit-page-v1.html).
 *
 * Every number is a count the platform served (LAW-8):
 *   acceptance  GET /api/v1/agentrt/ledger/lines: per line accepted, shipped_verifying, verify_overdue and
 *               shipped_unrequested, each with its ids (platform e2245e53; counted by each item's verification
 *               state since 5-approvals/I31);
 *   one line    GET /api/v1/agentrt/ledger/lines/<line>: its verifying list with verify_due, and per item the audit's
 *               newest conclusion (evidence kind audit: verdict, when, its artifact);
 *   the desk    the tasks to roster:<audit seat> (the verify preset's own line), every state;
 *   refusals    the readings guard_blocks and wall_blocks over the window;
 *   conclusions across lines: the reading audit_conclusions (closed Chicago days, newest per subject).
 * Judged partly and not fixed: one line from its page (verification state short), across lines from each line's
 * acceptance.partly_unfixed_ids (5-approvals 932e6ed17, task m_01M9AHY1FF; the audit's definition, m_01M9AG3FBM).
 * What no read serves is written not measured, never worked out here: what a conclusion says is missing.
 */

import { UI_PRESETS, defineBlocks, BLOCK_NAME } from './blockRegistry'
import type { Block, BriefSources, Cell, Read } from './briefCells'
import { muted, rowsOf } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { interfaceLine } from './capabilityBlocks'
import type { CardException, CardSummary, CardTable, CardTableCell, ChartPart, Mark } from './cards/cardTypes'
import { type TaskList, stuckTask, taskStop } from './handedOut'
import type { LedgerEntry, LedgerLine } from './lineBlocks'
import type { LedgerLines } from './linesBlocks'
import { blockModule } from './blockModule'
import { CT_DAY as DAY, clip, enc } from './briefKit'

export const AUDIT_BLOCKS = defineBlocks('audit-conclusion', 'audit-overdue', 'audit-verdicts', 'audit-unasked', 'audit-desk', 'audit-refused')
export type AuditBlockId = (typeof AUDIT_BLOCKS)[number]

/** The seat that audits: the verify preset's own line (the registry says it; the page names no seat itself). */
export const AUDIT_SEAT = UI_PRESETS.find(p => p.id === 'verify')?.line ?? ''

export const REFUSAL_READINGS = ['guard_blocks', 'wall_blocks']
export const AUDIT_READINGS: Record<AuditBlockId, string[]> = { 'audit-conclusion': [], 'audit-overdue': [], 'audit-verdicts': ['audit_conclusions'], 'audit-unasked': [], 'audit-desk': [], 'audit-refused': REFUSAL_READINGS }

/** state=: which part of the list (needs action: short; waiting: on time; accepted; all). */
export const AUDIT_STATES = ['action', 'waiting', 'accepted', 'all'] as const
export type AuditState = (typeof AUDIT_STATES)[number]
// The audit's verification words are met, partly, not met and not checked (12-audit m_01M9A0GNGD): the ledger's accepted
// part is the verification met, so the page says met; the address keeps state=accepted.
export const AUDIT_STATE_WORD: Record<AuditState, string> = { action: 'needs action', waiting: 'waiting', accepted: 'met', all: 'all' }
const PART_WORD: Record<'short' | 'waiting' | 'accepted', string> = { short: 'short', waiting: 'waiting', accepted: 'met' }
/** When a line's acceptance serves no partly_unfixed_ids (a platform before 932e6ed17): the read that is missing, named. */
const PARTLY_ACROSS = 'judged partly and not fixed, across lines: not counted. /ledger/lines serves no partly_unfixed_ids for every line; open one line'
/** One line, a platform before 932e6ed17: the acceptance serves no partly_unfixed_ids. */
const PARTLY_NOT_SERVED = 'judged partly and not fixed: not counted. the ledger serves no partly_unfixed_ids for this line'
const PARTLY_ACROSS_SHORT = 'partly not fixed: not served across lines'
/** A V's id without its line: 10-cockpit/I13/V reads I13/V. */
const inLine = (id: string) => id.slice(id.indexOf('/') + 1)
/** order=: by date, or grouped by line. */
export const AUDIT_ORDERS = ['due', 'line'] as const
export type AuditOrder = (typeof AUDIT_ORDERS)[number]

/** Where a line's items stand on being accepted, as the ledger counts them. */
export type Acceptance = {
  accepted: number; accepted_ids?: string[] | null
  shipped_verifying: number; shipped_verifying_ids?: string[] | null; next_verify_due?: string | null
  verify_overdue: number; verify_overdue_ids?: string[] | null
  shipped_unrequested: number; shipped_unrequested_ids?: string[] | null
  /** Its Vs judged partly, not superseded, whose fixed_by is not all delivered or not written (5-approvals 932e6ed17). */
  partly_unfixed?: number; partly_unfixed_ids?: string[] | null
}

const day = (iso: string) => DAY.format(new Date(iso))
const lineOfId = (id: string) => id.slice(0, id.indexOf('/'))
const shortId = (id: string) => id.slice(id.lastIndexOf('/') + 1)
const WEEK_MS = 7 * 86_400_000
/** The audit's verdict words as the conclusions write them. */
const MET = '达到', PARTLY = '部分', NOT_MET = '没达到'
const VERDICT_WORD: Record<string, string> = { [MET]: 'met', [PARTLY]: 'partly', [NOT_MET]: 'not met' }

/** The address of this page with a control changed. */
export function auditHref(spec: Pick<BriefSpec, 'line' | 'auditState' | 'auditOrder'>, change: { line?: string | null; state?: AuditState; order?: AuditOrder }): string {
  const q = new URLSearchParams({ preset: 'verify' })
  const line = 'line' in change ? change.line : spec.line
  if (line) q.set('line', line)
  const state = change.state ?? spec.auditState
  if (state !== 'all') q.set('state', state)
  const order = change.order ?? spec.auditOrder
  if (order !== 'due') q.set('order', order)
  return `#brief?${q.toString()}`
}

export type AuditRow = {
  part: 'short' | 'waiting' | 'accepted'
  id: string
  line: string
  title: string | null
  /** What it waits for, or what is missing (the ledger's words); null when not served. */
  what: string | null
  /** waiting: its verify_due; short: past due since, or when the audit judged it; accepted: when accepted. */
  at: string | null
  href: string
  /** A short row of judged partly and not fixed (across lines: apart from the line's past-due row). */
  partly?: true
}

/** What the page reads, worked out once. */
export type AuditView = {
  /** The lines in scope with their acceptance. */
  lines: { id: string; a: Acceptance }[]
  /** Of the items on PROD, those not accepted yet: ids, by part. Partly-not-fixed is null when not measured. */
  waiting: string[]; overdue: string[]; unasked: string[]; partly: string[] | null; accepted: string[]
  rows: AuditRow[]
  /** One line read: its conclusions in the last 7 days, newest per item; null across lines (not measured). */
  verdicts: { met: number; partly: number; notMet: number; newest: { id: string; verdict: string; at: string } | null } | null
  missing: string[]
  reason: string | null
}

const ids = (xs: string[] | null | undefined) => xs ?? []
const auditOf = (e: LedgerEntry) => (e.evidence ?? []).find(x => x.kind === 'audit') as { at?: string; note?: string; ref?: string } | undefined

export function auditView(spec: BriefSpec, src: BriefSources, now: number): AuditView {
  const empty: AuditView = { lines: [], waiting: [], overdue: [], unasked: [], partly: null, accepted: [], rows: [], verdicts: null, missing: [], reason: null }
  const all = src.ledgerLines
  if (!all) return { ...empty, reason: 'ledger not read' }
  if (!all.ok) return { ...empty, reason: `ledger not read: ${all.reason}` }
  const rows = (all.data.lines as (LedgerLines['lines'][number] & { acceptance?: Acceptance })[]).filter(l => !spec.line || l.id === spec.line)
  if (spec.line && !rows.length) return { ...empty, reason: `no line ${spec.line} in the ledger` }
  const withA = rows.filter(l => l.acceptance).map(l => ({ id: l.id, a: l.acceptance! }))
  if (!withA.length) return { ...empty, reason: 'not measured: the ledger serves no acceptance per line' }
  const accepted = new Set(withA.flatMap(l => ids(l.a.accepted_ids)))
  const notAccepted = (xs: string[]) => xs.filter(x => !accepted.has(x))
  const waiting: string[] = notAccepted(withA.flatMap(l => ids(l.a.shipped_verifying_ids)))
  const overdue = notAccepted(withA.flatMap(l => ids(l.a.verify_overdue_ids)))
  const unasked = notAccepted(withA.flatMap(l => ids(l.a.shipped_unrequested_ids)))
  const missing: string[] = []
  const out: AuditRow[] = []
  const lineHref = (line: string) => auditHref(spec, { line })
  // One line: its page gives each item's due, what it waits for and the audit's newest conclusion.
  const page: LedgerLine | null = spec.line && src.ledger?.ok ? src.ledger.data : null
  let partly: string[] | null = null
  let verdicts: AuditView['verdicts'] = null
  const partlyServed = withA.every(l => Array.isArray(l.a.partly_unfixed_ids))
  if (partlyServed) partly = notAccepted(withA.flatMap(l => ids(l.a.partly_unfixed_ids)))
  if (page) {
    const items = [...(page.items ?? []), ...(page.done?.recent ?? [])]
    const itemHref = (id: string) => `#brief?b=plan-items&line=${enc(lineOfId(id))}&row=${enc(shortId(id))}`
    // One line: the counts and which items are in each part are the ledger's acceptance (the route's ids, the same as
    // across lines; 12-09 10-cockpit read 37 never asked there and 5 from this page's recent items). The page adds only
    // what the acceptance does not carry: each item's due, what it waits for (short_of, the ledger's words) and title.
    const byId = new Map(items.filter(e => e.delivery?.delivered && e.verification).map(e => [e.id, { e, v: e.verification! }]))
    const row = (part: AuditRow['part'], id: string): AuditRow => {
      const x = byId.get(id)
      return x ? { part, id, line: lineOfId(id), title: x.e.title, what: x.v.short_of?.length ? x.v.short_of.join(' · ') : null, at: part === 'accepted' ? (x.e.accepted_at ?? null) : (x.v.verify_due ?? null), href: itemHref(id) }
        : { part, id, line: lineOfId(id), title: null, what: null, at: null, href: itemHref(id) }
    }
    for (const id of [...overdue, ...(partly ?? [])]) out.push(row('short', id))
    for (const id of waiting) out.push(row('waiting', id))
    for (const id of accepted) out.push({ ...row('accepted', id), what: byId.get(id)?.v.state === 'met' ? 'met by its reading; not accepted by the audit yet' : null })
    if (!partlyServed) missing.push(PARTLY_NOT_SERVED)
    const recent = items.map(e => ({ e, v: auditOf(e) })).filter(x => x.v?.at && now - Date.parse(x.v.at) <= WEEK_MS)
    const n = (w: string) => recent.filter(x => x.v!.note === w).length
    const newest = recent.sort((a, b) => Date.parse(b.v!.at!) - Date.parse(a.v!.at!))[0]
    verdicts = { met: n(MET), partly: n(PARTLY), notMet: n(NOT_MET), newest: newest ? { id: newest.e.id, verdict: newest.v!.note ?? '', at: newest.v!.at! } : null }
  } else {
    if (spec.line) missing.push(`the line's page not read${src.ledger && !src.ledger.ok ? ` (${src.ledger.reason})` : ''}: due dates and conclusions not read`)
    else if (withA.every(l => Array.isArray(l.a.partly_unfixed_ids))) partly = notAccepted(withA.flatMap(l => ids(l.a.partly_unfixed_ids)))
    else missing.push(PARTLY_ACROSS)
    // Every line: the ledger serves ids without dates, so each line is a row with how many and its next due.
    for (const l of withA) {
      const o = notAccepted(ids(l.a.verify_overdue_ids)), w = notAccepted(ids(l.a.shipped_verifying_ids))
      const p = partly ? notAccepted(ids(l.a.partly_unfixed_ids)) : []
      if (o.length) out.push({ part: 'short', id: l.id, line: l.id, title: `${o.length} past verify_due: ${o.map(shortId).join(', ')}`, what: null, at: null, href: lineHref(l.id) })
      if (p.length) out.push({ part: 'short', id: l.id, line: l.id, title: `${p.length} judged partly, not fixed: ${p.map(inLine).join(', ')}`, what: null, at: null, href: lineHref(l.id), partly: true })
      if (w.length) out.push({ part: 'waiting', id: l.id, line: l.id, title: `${w.length} waiting: ${w.map(shortId).join(', ')}`, what: null, at: l.a.next_verify_due ?? null, href: lineHref(l.id) })
      if (l.a.accepted) out.push({ part: 'accepted', id: l.id, line: l.id, title: `${l.a.accepted} met: ${ids(l.a.accepted_ids).map(shortId).join(', ')}`, what: null, at: null, href: lineHref(l.id) })
    }
  }
  return { lines: withA, waiting, overdue, unasked, partly, accepted: [...accepted], rows: out, verdicts, missing, reason: null }
}

/** Sorted by the page's order: by date (no date last), or grouped by line. */
function sorted(rows: AuditRow[], order: AuditOrder): AuditRow[] {
  const t = (r: AuditRow) => (r.at ? Date.parse(r.at) : Infinity)
  return [...rows].sort((a, b) => (order === 'line' ? a.line.localeCompare(b.line) : 0) || t(a) - t(b) || a.id.localeCompare(b.id))
}

const notAcceptedN = (v: AuditView) => v.waiting.length + v.overdue.length + v.unasked.length + (v.partly?.length ?? 0)

export function auditBlock(id: AuditBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const v = auditView(spec, src, now)
  const base: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Part', 'Item', 'Line', 'Waits for / missing', 'Date'],
    rows: sorted(v.rows, spec.auditOrder).map((r): Cell[] => [
      { text: PART_WORD[r.part] },
      { text: r.title ? `${r.id} ${clip(r.title, 70)}` : r.id },
      { text: r.line },
      r.what ? { text: r.what } : muted('–', 'not served'),
      r.at ? { text: day(r.at) } : muted('–', 'no date served'),
    ]),
    source: `acceptance from the ledger (GET /api/v1/agentrt/ledger/lines)${spec.line ? `; due dates and conclusions from ${spec.line}'s page` : ''}; the desk from the tasks to roster:${AUDIT_SEAT}; refusals from guard_blocks and wall_blocks`,
    notes: v.missing,
    ...(v.reason ? { empty: v.reason } : {}),
  }
  if (id === 'audit-verdicts' && !spec.line) return judgedAll(base, spec, src, now)
  if (id === 'audit-overdue') {
    // Only the past due: across lines one row a line with how many, one line each item with its due.
    const late = sorted(overdueRows(v), 'due').map((r): Cell[] => [{ text: r.title ? `${r.id} ${clip(r.title, 70)}` : r.id }, { text: r.line }, r.what ? { text: r.what } : muted('–', 'not served'), r.at ? { text: day(r.at) } : muted('–', 'no date served')])
    return { ...base, columns: ['Item', 'Line', 'Waits for / missing', 'Due'], rows: late, ...(v.reason || late.length ? {} : { empty: 'none past due' }), notes: [`outside the count: ${v.unasked.length} on PROD nobody asked to check`, ...v.missing], card: overdueCard(spec, v, now) }
  }
  // Each of these three draws its own table: the shared one above (every part of every line) is the verify page's, and
  // the three read apart from it (12-09 13:15 CT, 12-audit m_01M9E3WKY9: get_brief b=audit-unasked,audit-desk,audit-refused
  // printed one table three times).
  if (id === 'audit-unasked') {
    const rows = [...v.unasked].sort((a, b) => lineOfId(a).localeCompare(lineOfId(b)) || a.localeCompare(b)).map((x): Cell[] => [{ text: x }, { text: lineOfId(x) }])
    return { ...base, columns: ['Item', 'Line'], rows, ...(v.reason || rows.length ? {} : { empty: 'none: every item on PROD was asked to be checked or is measured' }), card: unaskedCard(spec, v, now) }
  }
  if (id === 'audit-desk') {
    const t = src.auditTasks
    const open = t?.ok ? t.data.tasks.filter(x => OPEN.has(x.state)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) : []
    return { ...base, columns: ['Task', 'State', 'Since'], rows: open.map((x): Cell[] => [{ text: clip(x.summary, 90) }, { text: x.state }, { text: day(x.at) }]),
      source: `the tasks to roster:${AUDIT_SEAT} (GET /api/v1/agentrt/tasks), queued, claimed or read`,
      ...(t?.ok ? (open.length ? {} : { empty: 'nothing waits on the audit' }) : { empty: t ? `tasks not read: ${t.reason}` : 'tasks not read' }), notes: [], card: deskCard(spec, t, now) }
  }
  if (id === 'audit-refused') {
    const ev = src.evaluation
    const sum = (n: string) => { const rs = ev.ok ? rowsOf(ev.data, n).filter(r => r.value != null) : []; return rs.length ? rs.reduce((a, r) => a + (r.value ?? 0), 0) : null }
    const count = (n: number | null): Cell => (n == null ? muted('–', 'not measured') : { text: String(n) })
    const walls = ev.ok ? rowsOf(ev.data, 'wall_blocks').filter(r => r.value != null && r.labels?.wall).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)) : []
    const rows: Cell[][] = ev.ok ? [[{ text: 'hooks' }, { text: 'all' }, count(sum('guard_blocks'))], [{ text: 'walls' }, { text: 'all' }, count(sum('wall_blocks'))],
      ...walls.map((r): Cell[] => [{ text: 'walls' }, { text: String(r.labels!.wall) }, { text: String(r.value) }])] : []
    return { ...base, columns: ['Kind', 'Which', `Refused, ${spec.days} d`], rows, source: 'guard_blocks and wall_blocks (GET /api/v1/readings/evaluation); which refusals were right: not measured',
      ...(ev.ok ? {} : { empty: `readings not read: ${ev.reason}` }), notes: [], card: refusedCard(spec, src, now) }
  }
  const card = id === 'audit-conclusion' ? withInterface(conclusionCard(spec, v, now), src)
    : id === 'audit-verdicts' ? verdictsCard(spec, v, now)
    : id === 'audit-unasked' ? unaskedCard(spec, v, now)
    : id === 'audit-desk' ? deskCard(spec, src.auditTasks, now)
    : refusedCard(spec, src, now)
  return { ...base, card }
}

/** The conclusion format v1: the Interface line first under the number (capabilityBlocks.interfaceLine). */
function withInterface(c: CardSummary, src: BriefSources): CardSummary {
  return { ...c, side: [interfaceLine(src.capabilities, AUDIT_SEAT), ...(c.side ?? [])] }
}

function cardBase(id: AuditBlockId, spec: BriefSpec, now: number, rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say' | 'size'>): CardSummary {
  return { id, name: BLOCK_NAME.get(id) ?? id, scope: `${spec.line ?? 'all lines'} · now`, at: new Date(now).toISOString(), every: '60 s', state: 'clear', exceptions: [], chart: null, href: auditHref(spec, {}), source: 'system', ...rest }
}

function conclusionCard(spec: BriefSpec, v: AuditView, now: number): CardSummary {
  if (v.reason) return cardBase('audit-conclusion', spec, now, { size: 'hero', name: 'Verified', main: { value: '–', unit: '' }, say: v.reason, state: 'unmeasured', link: { text: 'owed ›', href: owedOf(spec) } })
  const short = v.overdue.length + (v.partly?.length ?? 0)
  const parts: ChartPart[] = ([
    { key: 'doing', label: 'waiting', value: v.waiting.length, title: `${v.waiting.length} on PROD, waiting on time to be judged` },
    { key: 'you', label: 'short', value: short, title: `${short} past verify_due, or judged partly or not met and not fixed${v.partly ? '' : ` (${PARTLY_ACROSS_SHORT})`}` },
    { key: 'idle', label: 'unasked', value: v.unasked.length, title: `${v.unasked.length} on PROD that nobody asked the audit to check and no reading measures` },
    { key: 'done', label: 'met', value: v.accepted.length, title: `${v.accepted.length} whose verification is met (the ledger's accepted)` },
  ] as ChartPart[]).filter(p => p.value > 0)
  const cell = (r: AuditRow): CardTableCell[] => [
    { text: r.title ? `${r.line === r.id ? r.id : r.id} ${clip(r.title, 44)}` : r.id, title: `${r.id}${r.title ? ` ${r.title}` : ''}`, href: r.href },
    r.what ? { text: clip(r.what, 48), title: r.what } : { text: r.part === 'waiting' && r.line === r.id ? 'open the line' : '–', muted: true, title: 'not served on this read' },
    r.at ? { text: day(r.at), ...(r.part === 'short' ? { mark: 'you' as Mark } : {}) } : { text: '–', muted: true },
  ]
  const show = (p: AuditRow['part']) => spec.auditState === 'all' || (spec.auditState === 'action' && p === 'short') || spec.auditState === p
  const PART: { part: AuditRow['part']; head: string; fold: boolean }[] = [
    { part: 'short', head: 'Short: past due, or judged partly and not fixed', fold: false },
    { part: 'waiting', head: 'Waiting on time', fold: false },
    // Done apart from going on (card standard 8): the accepted fold, counted all the same.
    { part: 'accepted', head: 'Met', fold: spec.auditState !== 'accepted' },
  ]
  const tableRows: CardTable['rows'] = []
  for (const p of PART) {
    if (!show(p.part)) continue
    const rs = sorted(v.rows.filter(r => r.part === p.part), spec.auditOrder)
    const n = p.part === 'short' ? short : p.part === 'waiting' ? v.waiting.length : v.accepted.length
    const shortNote = p.part === 'short' && !v.partly ? ` · ${PARTLY_ACROSS_SHORT}` : ''
    tableRows.push({ id: `g-${p.part}`, cells: [], group: { text: `${p.head} · ${n}${shortNote}`, ...(p.fold && rs.length ? { fold: true } : {}) } })
    if (!rs.length) tableRows.push({ id: `${p.part}-none`, cells: [{ text: n ? 'not listed on this read' : 'none', muted: true }, { text: '' }, { text: '' }] })
    // The item and what it waits for wrap, not cut (PROD 12-06 14:24 CT, 390 px: "10-cockpit 2 waiting…", "open the …").
    else tableRows.push(...rs.map(r => ({ id: `${p.part}-${r.id}${r.partly ? '-partly' : ''}`, cells: cell(r).map((x, i) => (i < 2 ? { ...x, wrap: true } : x)), ...(p.fold ? { under: `g-${p.part}` } : {}) })))
  }
  const oldest = sorted(v.rows.filter(r => r.part === 'short'), 'due').slice(0, 3)
  const next = sorted(v.rows.filter(r => r.part === 'waiting' && r.at), 'due')[0]
  return cardBase('audit-conclusion', spec, now, {
    size: 'hero', name: 'Verified',
    // Not "awaiting acceptance": most of them nobody asked the audit to verify (12-audit m_01M9A0GNGD), so the say splits
    // the asked from the never asked.
    main: { value: String(notAcceptedN(v)), unit: 'on PROD, not accepted', ...(v.partly ? {} : { aside: PARTLY_ACROSS_SHORT }) },
    say: `${v.waiting.length + short} asked to verify · ${v.unasked.length} never asked · ${short} short · ${v.accepted.length} met${next?.at ? ` · next due ${day(next.at)}` : ''}`,
    link: { text: 'owed ›', href: owedOf(spec), title: 'what delivery left owed: the owed page' },
    chart: parts.length ? { kind: 'segments', parts, tall: true } : null,
    exceptions: oldest.map((r): CardException => ({ key: 'you', text: r.title ? `${r.id} ${clip(r.title, 30)}` : r.id, aside: r.at ? `since ${day(r.at)}` : 'short', href: r.href })),
    state: short ? 'watch' : 'clear',
    filters: [
      ...AUDIT_STATES.map(s => ({ label: AUDIT_STATE_WORD[s], href: auditHref(spec, { state: s }), on: spec.auditState === s })),
    ],
    table: { columns: ['Item', 'Waits for / missing', 'Date'], layout: 'list', rows: tableRows },
    ...(v.missing.length ? { lines: v.missing } : {}),
    foot: [`${v.lines.length} line${v.lines.length === 1 ? '' : 's'} · counted by the ledger's acceptance`],
  })
}

function verdictsCard(spec: BriefSpec, v: AuditView, now: number): CardSummary {
  const x = v.verdicts
  if (!x) return cardBase('audit-verdicts', spec, now, { size: 's', name: 'Judged, 7 days', scope: `${spec.line} · 7 d`, main: { value: '–', unit: '' }, say: v.reason ?? v.missing[0] ?? 'the line\'s page not read', state: 'unmeasured' })
  return cardBase('audit-verdicts', spec, now, {
    size: 's', name: 'Judged, 7 days', scope: `${spec.line} · 7 d`,
    main: { value: `${x.met} · ${x.partly} · ${x.notMet}`, unit: 'met · partly · not met' },
    say: x.newest ? `newest ${shortId(x.newest.id)} ${VERDICT_WORD[x.newest.verdict] ?? x.newest.verdict} ${day(x.newest.at)} · each item's newest conclusion` : 'no conclusion in 7 days',
    state: x.partly + x.notMet ? 'watch' : 'clear',
  })
}

/** Across lines, from the reading audit_conclusions: every subject's newest conclusion in the window, by verdict. */
function judgedAll(base: Block, spec: BriefSpec, src: BriefSources, now: number): Block {
  const name = BLOCK_NAME.get('audit-verdicts') ?? 'audit-verdicts'
  const card = (rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say'>) => cardBase('audit-verdicts', spec, now, { size: 's', name, scope: `all lines · ${spec.days} d`, ...rest })
  const none = (why: string): Block => ({ ...base, rows: [], notes: [], empty: why, card: card({ main: { value: '–', unit: '' }, say: why, state: 'unmeasured' }) })
  const ev = src.evaluation
  if (!ev.ok) return none(`readings not read: ${ev.reason}`)
  const all = rowsOf(ev.data, 'audit_conclusions')
  const rows = all.filter(r => r.value != null)
  if (!rows.length) return none(all[0]?.note ?? 'audit_conclusions not measured')
  // A goal's conclusion is a ledger_item subject too; its id is <line>/G<n>. The note lists the subjects (up to 40), so a
  // ledger_item row whose note lists them all splits into its goals and its other items: goals judged are I8's place on
  // the page (12-audit m_01M9A0GNGD, 8-4-cadence/I12). A row whose note is cut stays whole.
  const labelled = rows.filter(r => r.labels?.verdict).flatMap(r => {
    if (r.labels!.subject_kind !== 'ledger_item' || !r.note || / and \d+ more$/.test(r.note)) return [r]
    const subjects = r.note.split(', ')
    const goals = subjects.filter(x => /^G\d+$/.test(shortId(x)))
    if (!goals.length || subjects.length !== r.value) return [r]
    const rest = subjects.filter(x => !goals.includes(x))
    return [
      { ...r, labels: { ...r.labels!, subject_kind: 'goal' }, value: goals.length, note: goals.join(', ') },
      ...(rest.length ? [{ ...r, value: rest.length, note: rest.join(', ') }] : []),
    ]
  })
  const goals = labelled.filter(r => r.labels!.subject_kind === 'goal').reduce((a, r) => a + (r.value ?? 0), 0)
  const sum = (w: string) => labelled.filter(r => r.labels!.verdict === w).reduce((a, r) => a + (r.value ?? 0), 0)
  const [met, partly, notMet, unchecked] = [sum(MET), sum(PARTLY), sum(NOT_MET), sum('没核')]
  const total = labelled.reduce((a, r) => a + (r.value ?? 0), 0)
  const rank = (w: string) => [NOT_MET, PARTLY, '没核', MET].indexOf(w)
  const sortedRows = [...labelled].sort((a, b) => rank(a.labels!.verdict!) - rank(b.labels!.verdict!) || (b.value ?? 0) - (a.value ?? 0))
  const word = (w: string) => VERDICT_WORD[w] ?? (w === '没核' ? 'not checked' : w)
  const where = (r: (typeof sortedRows)[number]) => `${r.labels!.line} · ${r.labels!.subject_kind}`
  const to = ev.data.window?.to
  const until = to ? ` · whole days to ${day(new Date(Date.parse(to) - 1).toISOString())}, today not in` : ''
  const mark = (w: string): Mark => (w === MET ? 'done' : w === '没核' ? 'todo' : 'you')
  return {
    ...base,
    columns: ['Verdict', 'Line · subject', 'Count', 'Subjects'],
    rows: sortedRows.map((r): Cell[] => [{ text: word(r.labels!.verdict!) }, { text: where(r) }, { text: String(r.value) }, r.note ? { text: r.note } : muted('–', 'not listed')]),
    source: `the reading audit_conclusions (GET /api/v1/readings/evaluation)`,
    notes: [],
    card: card({
      main: { value: `${met} · ${partly} · ${notMet}`, unit: 'met · partly · not met' },
      say: `${total} subjects judged${goals ? ` · ${goals} goal${goals === 1 ? '' : 's'}` : ''}${unchecked ? ` · ${unchecked} not checked` : ''}${until}`,
      state: partly + notMet ? 'watch' : 'clear',
      table: { columns: ['Line · subject', 'Which', 'Verdict'], layout: 'list', rows: sortedRows.map(r => ({ id: `${r.labels!.verdict}-${where(r)}`, cells: [{ text: where(r), wrap: true }, { text: r.note ?? '–', wrap: true }, { text: `${word(r.labels!.verdict!)} ${r.value}`, mark: mark(r.labels!.verdict!) }] })) },
    }),
  }
}

/** The rows past verify_due: one line's items, or across lines each line's count. */
const overdueRows = (v: AuditView) => v.rows.filter(r => r.part === 'short' && !r.partly && v.overdue.some(id => id === r.id || lineOfId(id) === r.id))

/** Checks past due with no conclusion (the audit's first score, target 0); beside it, what nobody asked to check. */
function overdueCard(spec: BriefSpec, v: AuditView, now: number): CardSummary {
  const name = BLOCK_NAME.get('audit-overdue') ?? 'audit-overdue'
  if (v.reason) return cardBase('audit-overdue', spec, now, { size: 's', name, main: { value: '–', unit: '' }, say: v.reason, state: 'unmeasured' })
  const rows = sorted(overdueRows(v), 'due')
  const next = sorted(v.rows.filter(r => r.part === 'waiting' && r.at), 'due')[0]
  return cardBase('audit-overdue', spec, now, {
    size: v.overdue.length ? 'm' : 's', name,
    counted: { n: v.accepted.length + (v.partly?.length ?? 0), of: v.accepted.length + (v.partly?.length ?? 0) + v.overdue.length, called: 'due checks judged' },
    main: { value: String(v.overdue.length), unit: 'past due', ...(v.overdue.length ? { tone: 'you' as Mark } : {}) },
    say: `${v.waiting.length} still in time${next?.at ? ` · next due ${day(next.at)}` : ''} · outside: ${v.unasked.length} on PROD nobody asked to check`,
    exceptions: rows.slice(0, 3).map((r): CardException => ({ key: 'you', text: r.title ? `${r.id} ${clip(r.title, 30)}` : r.id, aside: r.at ? `due ${day(r.at)}` : 'past due', href: r.href })),
    state: v.overdue.length ? 'watch' : 'clear',
    table: { columns: ['Item', 'Waits for / missing', 'Due'], layout: 'list', rows: rows.map(r => ({ id: r.id, cells: [{ text: r.title ? `${r.id} ${r.title}` : r.id, href: r.href, wrap: true }, r.what ? { text: r.what, wrap: true } : { text: '–', muted: true }, r.at ? { text: day(r.at) } : { text: '–', muted: true }] })) },
  })
}

function unaskedCard(spec: BriefSpec, v: AuditView, now: number): CardSummary {
  if (v.reason) return cardBase('audit-unasked', spec, now, { size: 's', name: 'Never asked', main: { value: '–', unit: '' }, say: v.reason, state: 'unmeasured' })
  const byLine = v.lines.map(l => ({ id: l.id, n: l.a.shipped_unrequested })).filter(l => l.n > 0).sort((a, b) => b.n - a.n).slice(0, 3)
  return cardBase('audit-unasked', spec, now, {
    size: v.unasked.length ? 'm' : 's', name: 'Never asked',
    main: { value: String(v.unasked.length), unit: 'on PROD' },
    // The card's name says never asked; the unit stays one line and the say does not repeat the lines its list names
    // (PROD 12-06 13:55 and 14:22 CT: both wrapped over the list).
    say: spec.line ? `${v.unasked.slice(0, 3).map(shortId).join(', ')}${v.unasked.length > 3 ? ' …' : ''} · which are oldest: not served` : 'which are oldest: not served',
    exceptions: spec.line ? [] : byLine.map((l): CardException => ({ key: 'idle', text: l.id, aside: String(l.n), href: auditHref(spec, { line: l.id }) })),
    state: v.unasked.length ? 'watch' : 'clear',
    zero: v.unasked.length === 0,
  })
}

const OPEN = new Set(['queued', 'claimed', 'read'])
function deskCard(spec: BriefSpec, t: Read<TaskList> | undefined, now: number): CardSummary {
  const name = 'Waiting on audit'
  if (!t?.ok) return cardBase('audit-desk', spec, now, { size: 's', name, scope: `${AUDIT_SEAT} · now`, main: { value: '–', unit: '' }, say: t ? `tasks not read: ${t.reason}` : 'tasks not read', state: 'unmeasured' })
  const open = t.data.tasks.filter(x => OPEN.has(x.state)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const late = open.filter(x => x.late)
  return cardBase('audit-desk', spec, now, {
    size: late.length ? 'm' : 's', name, scope: `${AUDIT_SEAT} · now`,
    counted: { stops: open.filter(x => stuckTask(x)).map(x => taskStop(x, AUDIT_SEAT, now)), called: 'past due' },
    main: { value: String(open.length), unit: 'open' },
    say: open.length ? `oldest ${day(open[0].at)} · ${open.filter(x => x.state === 'queued').length} queued · ${open.length - open.filter(x => x.state === 'queued').length} claimed` : 'nothing waits on the audit',
    exceptions: late.slice(0, 3).map((x): CardException => ({ key: 'you', text: clip(x.summary, 34), aside: `queued since ${day(x.at)}`, href: `#brief?preset=plan&line=${enc(AUDIT_SEAT)}` })),
    state: late.length ? 'watch' : 'clear',
    zero: open.length === 0,
  })
}

function refusedCard(spec: BriefSpec, src: BriefSources, now: number): CardSummary {
  const name = 'Rules refused, 7 days'
  const ev = src.evaluation
  if (!ev.ok) return cardBase('audit-refused', spec, now, { size: 's', name, scope: `all lines · ${spec.days} d`, main: { value: '–', unit: '' }, say: `readings not read: ${ev.reason}`, state: 'unmeasured' })
  const sum = (n: string) => { const rs = rowsOf(ev.data, n).filter(r => r.value != null); return rs.length ? rs.reduce((a, r) => a + (r.value ?? 0), 0) : null }
  const g = sum('guard_blocks'), w = sum('wall_blocks')
  const top = rowsOf(ev.data, 'wall_blocks').filter(r => r.value != null && r.labels?.wall).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0]
  return cardBase('audit-refused', spec, now, {
    size: 's', name, scope: `all lines · ${spec.days} d`,
    main: { value: g == null && w == null ? '–' : (g ?? 0) + (w ?? 0) >= 1000 ? ((g ?? 0) + (w ?? 0)).toLocaleString('en-US') : String((g ?? 0) + (w ?? 0)), unit: 'refused' },
    say: `hooks ${g ?? 'not measured'} · walls ${w ?? 'not measured'}${top ? ` · most ${top.labels!.wall}` : ''} · which were right: not measured`,
    unread: [...(g == null ? ['hooks'] : []), ...(w == null ? ['walls'] : [])],
    ...(g == null && w == null ? { state: 'unmeasured' as const } : {}),
  })
}

const owedOf = (spec: BriefSpec) => `#brief?preset=owed${spec.line ? `&line=${enc(spec.line)}` : ''}`

/** The audit blocks (Brief spec 3b). */
export const AUDIT = blockModule({ ids: AUDIT_BLOCKS, readings: AUDIT_READINGS, build: auditBlock, card: true })
