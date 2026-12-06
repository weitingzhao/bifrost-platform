/*
 * The audit page (preset=verify, line=<line> or every line; task m_01M96BGKTA, 10-cockpit/I35, LANE-AUDIT-PAGE): of what
 * reached PROD, what the audit has accepted, what waits on time, what fell short and what nobody asked it to check.
 * Its spec is the audit line's (audit-page-spec.md, 12-audit); its look the mockup's (audit-page-v1.html).
 *
 * Every number is a count the platform served (LAW-8):
 *   acceptance  GET /api/v1/agentrt/ledger/lines: per line accepted, shipped_verifying, verify_overdue and
 *               shipped_unrequested, each with its ids (platform e2245e53, counted by stage since 63cf5707);
 *   one line    GET /api/v1/agentrt/ledger/lines/<line>: its verifying list with verify_due, and per item the audit's
 *               newest conclusion (evidence kind audit: verdict, when, its artifact);
 *   the desk    the tasks to roster:<audit seat> (the verify preset's own line), every state;
 *   refusals    the readings guard_blocks and wall_blocks over the window.
 * What no read serves is written not measured, never worked out here: the count of conclusions by verdict across lines,
 * judged partly and not fixed across lines, what a conclusion says is missing.
 */

import { UI_BLOCKS, UI_PRESETS, defineBlocks } from './blockRegistry'
import type { Block, BriefSources, Cell, Read } from './briefCells'
import { muted, rowsOf } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, CardTable, CardTableCell, ChartPart, Mark } from './cards/cardTypes'
import type { TaskList } from './handedOut'
import type { LedgerEntry, LedgerLine } from './lineBlocks'
import type { LedgerLines } from './linesBlocks'

export const AUDIT_BLOCKS = defineBlocks('audit-conclusion', 'audit-verdicts', 'audit-unasked', 'audit-desk', 'audit-refused')
export type AuditBlockId = (typeof AUDIT_BLOCKS)[number]
export const isAuditBlock = (id: string): id is AuditBlockId => (AUDIT_BLOCKS as readonly string[]).includes(id)

/** The seat that audits: the verify preset's own line (the registry says it; the page names no seat itself). */
export const AUDIT_SEAT = UI_PRESETS.find(p => p.id === 'verify')?.line ?? ''

export const REFUSAL_READINGS = ['guard_blocks', 'wall_blocks']
export const AUDIT_READINGS: Record<AuditBlockId, string[]> = { 'audit-conclusion': [], 'audit-verdicts': [], 'audit-unasked': [], 'audit-desk': [], 'audit-refused': REFUSAL_READINGS }

/** state=: which part of the list (needs action: short; waiting: on time; accepted; all). */
export const AUDIT_STATES = ['action', 'waiting', 'accepted', 'all'] as const
export type AuditState = (typeof AUDIT_STATES)[number]
export const AUDIT_STATE_WORD: Record<AuditState, string> = { action: 'needs action', waiting: 'waiting', accepted: 'accepted', all: 'all' }
/** order=: by date, or grouped by line. */
export const AUDIT_ORDERS = ['due', 'line'] as const
export type AuditOrder = (typeof AUDIT_ORDERS)[number]

/** Where a line's items stand on being accepted, as the ledger counts them. */
export type Acceptance = {
  accepted: number; accepted_ids?: string[] | null
  shipped_verifying: number; shipped_verifying_ids?: string[] | null; next_verify_due?: string | null
  verify_overdue: number; verify_overdue_ids?: string[] | null
  shipped_unrequested: number; shipped_unrequested_ids?: string[] | null
}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const day = (iso: string) => DAY.format(new Date(iso))
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const enc = encodeURIComponent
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
  const waiting = notAccepted(withA.flatMap(l => ids(l.a.shipped_verifying_ids)))
  const overdue = notAccepted(withA.flatMap(l => ids(l.a.verify_overdue_ids)))
  const unasked = notAccepted(withA.flatMap(l => ids(l.a.shipped_unrequested_ids)))
  const missing: string[] = []
  const out: AuditRow[] = []
  const lineHref = (line: string) => auditHref(spec, { line })
  // One line: its page gives each item's due, what it waits for and the audit's newest conclusion.
  const page: LedgerLine | null = spec.line && src.ledger?.ok ? src.ledger.data : null
  let partly: string[] | null = null
  let verdicts: AuditView['verdicts'] = null
  if (page) {
    const items = [...(page.items ?? []), ...(page.done?.recent ?? [])]
    const byId = new Map(items.map(e => [e.id, e]))
    const itemHref = (id: string) => `#brief?b=plan-items&line=${enc(lineOfId(id))}&row=${enc(shortId(id))}`
    // Judged partly or not met by its newest conclusion, not accepted since: short, like one past its due.
    partly = items.filter(e => { const v = auditOf(e); return (v?.note === PARTLY || v?.note === NOT_MET) && !e.accepted_at && !accepted.has(e.id) && !overdue.includes(e.id) }).map(e => e.id)
    for (const id of overdue) {
      const e = byId.get(id)
      out.push({ part: 'short', id, line: lineOfId(id), title: e?.title ?? null, what: e?.status_reason ?? null, at: (e as { verify_due?: string } | undefined)?.verify_due ?? null, href: itemHref(id) })
    }
    for (const id of partly) {
      const e = byId.get(id)!
      const v = auditOf(e)!
      out.push({ part: 'short', id, line: lineOfId(id), title: e.title, what: `judged ${VERDICT_WORD[v.note!] ?? v.note}: what is missing is in the conclusion, not served here`, at: v.at ?? null, href: itemHref(id) })
    }
    const ver = new Map((page.verifying ?? []).map(v => [v.id, v]))
    for (const id of waiting) {
      const v = ver.get(id), e = byId.get(id)
      out.push({ part: 'waiting', id, line: lineOfId(id), title: v?.title ?? e?.title ?? null, what: v?.reason ?? e?.status_reason ?? null, at: v?.verify_due ?? (e as { verify_due?: string } | undefined)?.verify_due ?? null, href: itemHref(id) })
    }
    for (const id of accepted) {
      const e = byId.get(id)
      out.push({ part: 'accepted', id, line: lineOfId(id), title: e?.title ?? null, what: null, at: e?.accepted_at ?? null, href: itemHref(id) })
    }
    const recent = items.map(e => ({ e, v: auditOf(e) })).filter(x => x.v?.at && now - Date.parse(x.v.at) <= WEEK_MS)
    const n = (w: string) => recent.filter(x => x.v!.note === w).length
    const newest = recent.sort((a, b) => Date.parse(b.v!.at!) - Date.parse(a.v!.at!))[0]
    verdicts = { met: n(MET), partly: n(PARTLY), notMet: n(NOT_MET), newest: newest ? { id: newest.e.id, verdict: newest.v!.note ?? '', at: newest.v!.at! } : null }
  } else {
    if (spec.line) missing.push(`the line's page not read${src.ledger && !src.ledger.ok ? ` (${src.ledger.reason})` : ''}: due dates and conclusions not read`)
    else missing.push('across lines: judged partly and not fixed is not measured (no read counts it); open one line')
    // Every line: the ledger serves ids without dates, so each line is a row with how many and its next due.
    for (const l of withA) {
      const o = notAccepted(ids(l.a.verify_overdue_ids)), w = notAccepted(ids(l.a.shipped_verifying_ids))
      if (o.length) out.push({ part: 'short', id: l.id, line: l.id, title: `${o.length} past verify_due: ${o.map(shortId).join(', ')}`, what: null, at: null, href: lineHref(l.id) })
      if (w.length) out.push({ part: 'waiting', id: l.id, line: l.id, title: `${w.length} waiting: ${w.map(shortId).join(', ')}`, what: null, at: l.a.next_verify_due ?? null, href: lineHref(l.id) })
      if (l.a.accepted) out.push({ part: 'accepted', id: l.id, line: l.id, title: `${l.a.accepted} accepted: ${ids(l.a.accepted_ids).map(shortId).join(', ')}`, what: null, at: null, href: lineHref(l.id) })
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
    id, title: NAME.get(id) ?? id, columns: ['Part', 'Item', 'Line', 'Waits for / missing', 'Date'],
    rows: sorted(v.rows, spec.auditOrder).map((r): Cell[] => [
      { text: r.part },
      { text: r.title ? `${r.id} ${clip(r.title, 70)}` : r.id },
      { text: r.line },
      r.what ? { text: r.what } : muted('–', 'not served'),
      r.at ? { text: day(r.at) } : muted('–', 'no date served'),
    ]),
    source: `acceptance from the ledger (GET /api/v1/agentrt/ledger/lines)${spec.line ? `; due dates and conclusions from ${spec.line}'s page` : ''}; the desk from the tasks to roster:${AUDIT_SEAT}; refusals from guard_blocks and wall_blocks`,
    notes: v.missing,
    ...(v.reason ? { empty: v.reason } : {}),
  }
  const card = id === 'audit-conclusion' ? conclusionCard(spec, v, now)
    : id === 'audit-verdicts' ? verdictsCard(spec, v, now)
    : id === 'audit-unasked' ? unaskedCard(spec, v, now)
    : id === 'audit-desk' ? deskCard(spec, src.auditTasks, now)
    : refusedCard(spec, src, now)
  return { ...base, card }
}

function cardBase(id: AuditBlockId, spec: BriefSpec, now: number, rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say' | 'size'>): CardSummary {
  return { id, name: NAME.get(id) ?? id, scope: `${spec.line ?? 'all lines'} · now`, at: new Date(now).toISOString(), every: '60 s', state: 'clear', exceptions: [], chart: null, href: auditHref(spec, {}), source: 'system', ...rest }
}

function conclusionCard(spec: BriefSpec, v: AuditView, now: number): CardSummary {
  if (v.reason) return cardBase('audit-conclusion', spec, now, { size: 'hero', name: 'Verified', main: { value: '–', unit: '' }, say: v.reason, state: 'unmeasured', link: { text: 'owed ›', href: owedOf(spec) } })
  const short = v.overdue.length + (v.partly?.length ?? 0)
  const parts: ChartPart[] = ([
    { key: 'doing', label: 'waiting', value: v.waiting.length, title: `${v.waiting.length} on PROD, waiting on time to be judged` },
    { key: 'you', label: 'short', value: short, title: `${short} past verify_due, or judged partly or not met and not fixed${v.partly ? '' : ' (judged partly: not measured across lines)'}` },
    { key: 'idle', label: 'unasked', value: v.unasked.length, title: `${v.unasked.length} on PROD that nobody asked the audit to check and no reading measures` },
    { key: 'done', label: 'accepted', value: v.accepted.length, title: `${v.accepted.length} the audit accepted` },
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
    { part: 'accepted', head: 'Accepted', fold: spec.auditState !== 'accepted' },
  ]
  const tableRows: CardTable['rows'] = []
  for (const p of PART) {
    if (!show(p.part)) continue
    const rs = sorted(v.rows.filter(r => r.part === p.part), spec.auditOrder)
    const n = p.part === 'short' ? short : p.part === 'waiting' ? v.waiting.length : v.accepted.length
    const shortNote = p.part === 'short' && !v.partly ? ' · judged partly: not measured' : ''
    tableRows.push({ id: `g-${p.part}`, cells: [], group: { text: `${p.head} · ${n}${shortNote}`, ...(p.fold && rs.length ? { fold: true } : {}) } })
    if (!rs.length) tableRows.push({ id: `${p.part}-none`, cells: [{ text: n ? 'not listed on this read' : 'none', muted: true }, { text: '' }, { text: '' }] })
    // The item and what it waits for wrap, not cut (PROD 12-06 14:24 CT, 390 px: "10-cockpit 2 waiting…", "open the …").
    else tableRows.push(...rs.map(r => ({ id: `${p.part}-${r.id}`, cells: cell(r).map((x, i) => (i < 2 ? { ...x, wrap: true } : x)), ...(p.fold ? { under: `g-${p.part}` } : {}) })))
  }
  const oldest = sorted(v.rows.filter(r => r.part === 'short'), 'due').slice(0, 3)
  const next = sorted(v.rows.filter(r => r.part === 'waiting' && r.at), 'due')[0]
  return cardBase('audit-conclusion', spec, now, {
    size: 'hero', name: 'Verified',
    main: { value: String(notAcceptedN(v)), unit: 'on PROD, awaiting acceptance', ...(v.partly ? {} : { aside: 'judged partly across lines: not measured' }) },
    say: `${v.waiting.length} waiting · ${short} short · ${v.unasked.length} unasked · ${v.accepted.length} accepted${next?.at ? ` · next due ${day(next.at)}` : ''}`,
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
  if (!x) return cardBase('audit-verdicts', spec, now, { size: 's', name: 'Judged, 7 days', scope: `${spec.line ?? 'all lines'} · 7 d`, main: { value: '–', unit: '' }, say: 'by verdict across lines: not measured (no read counts the conclusions); open one line', state: 'unmeasured', notMeasured: ['conclusions by verdict'] })
  return cardBase('audit-verdicts', spec, now, {
    size: 's', name: 'Judged, 7 days', scope: `${spec.line} · 7 d`,
    main: { value: `${x.met} · ${x.partly} · ${x.notMet}`, unit: 'met · partly · not met' },
    say: x.newest ? `newest ${shortId(x.newest.id)} ${VERDICT_WORD[x.newest.verdict] ?? x.newest.verdict} ${day(x.newest.at)} · each item's newest conclusion` : 'no conclusion in 7 days',
    state: x.partly + x.notMet ? 'watch' : 'clear',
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
  const late = open.filter(x => x.state === 'queued' && now - Date.parse(x.at) > 30 * 60_000)
  return cardBase('audit-desk', spec, now, {
    size: late.length ? 'm' : 's', name, scope: `${AUDIT_SEAT} · now`,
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
    ...(g == null && w == null ? { state: 'unmeasured' as const } : {}),
  })
}

const owedOf = (spec: BriefSpec) => `#brief?preset=owed${spec.line ? `&line=${enc(spec.line)}` : ''}`
