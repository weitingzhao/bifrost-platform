import type { Block, Cell } from '@bifrost/ui/city/cards'
import { shortActor } from '@/lib/delivery/releaseWindowWords'
import { stepId, type LawStep, type RegisterLaw } from '@/api/lawRegister'
import { gradeTone, lawHref } from './lawRegisterModel'
import { engineServes, type EngineLive } from '@/api/engineLive'

/*
 * Command → Audit conclusions (ISSUE-20: the audit judges by the laws' standards and oversees the administration).
 * One row per standard, grouped by law.
 * The conclusion and the cause are apart:
 * - the conclusion: reached / missed / unmeasured, as GET /laws grades it from the audit's law_standard conclusions;
 * - the cause: law / agent / tool, only for a missed one, as GET /laws carries the audit's attribution.
 * Unmeasured is not missed: an unmeasured standard lists what read it still lacks.
 * The page's three numbers are GET /laws' own counts, never recounted here.
 * Every step of a law is its own standard (standard_id): the plan tree stopped being written (5-approvals/I5, 12-07) and
 * GET /laws no longer carries plan_item or plan_node_id (platform 7f638075), so there are no step events to read.
 * Everything is read through the UI engine:
 * - /engine/v1/agents?read=laws for the register;
 * - read=approval-readings for the standard that declares that read (LAW-6 s1 now).
 */

/**
 * Where this page reads through the engine: where the engine lists agents?read=approval-readings (GET /engine/v1/live);
 * elsewhere it reads the platform directly. Either way a failed read says why; never a quiet fall back from one way to
 * the other.
 */
export const engineAuditOn = (live: EngineLive | null | undefined): boolean =>
  engineServes(live, '/engine/v1/agents', 'approval-readings')

export type Result = 'reached' | 'missed' | 'unmeasured'
const TONE: Record<Result, 'ok' | 'warn' | 'unknown'> = { reached: 'ok', missed: 'warn', unmeasured: 'unknown' }
/** Missed first, unmeasured last (the audit line's default). */
const ORDER: Record<Result, number> = { missed: 0, reached: 1, unmeasured: 2 }

export type Cause = 'law' | 'agent' | 'tool'
const CATEGORY: Record<string, Cause | 'unchecked'> = { '法': 'law', 'Agent': 'agent', '工具': 'tool', '没核': 'unchecked' }

/** The audit's cause of a standard, as GET /laws carries it (steps[].attribution). A category not read is kept raw. */
export type Attribution = { category: Cause | 'unchecked' | 'unreadable'; reason: string; to: string; version?: string; raw?: string }

export type StandardRow = {
  law: string
  lawText: string
  /** The row's own key: a standard id repeats across laws (s16 in LAW-6 and LAW-17), so the law leads it. */
  key: string
  /** The standard's id (standard_id). */
  step: string
  label: string
  standard: string
  method: string
  now: string
  grade: string
  /** Who graded it and when, as GET /laws signs the grade; absent on an older platform. */
  graded?: { from: string; by: string; at: string }
  result: Result
  card?: string
  /** The law's said_on (GET /laws): from when a reading of it counts. */
  saidOn?: string
  /** The law's code, LAW-k (LAW-1: laws are written LAW-k, never shortened; platform d9985668), when it has one. */
  lawCode?: string
  /** null: GET /laws carries no attribution for it. */
  attribution: Attribution | null
}

/** A step's grade as a result: 达到 reached; 部分 and 没达到 missed (not reached); 没核 or none unmeasured. */
export function resultOf(grade: string | undefined): Result {
  const t = gradeTone(grade)
  return t === 'ok' ? 'reached' : t === 'warn' ? 'missed' : 'unmeasured'
}

/** "s1：<standard>｜量法：<how it is measured>…现在：<where it stands>"; another shape is kept whole as the standard. */
export function splitStandard(title: string, measure?: string): { label: string; standard: string; method: string; now: string } {
  const [head, fromTitle = ''] = title.split('｜量法：')
  const m = /^(s\d+)[：:]\s*/.exec(head)
  // A law's own standard carries its measure apart (GET /laws steps[].measure); an older title carried it inline.
  const rest = measure || fromTitle
  // Where it stands is written after 现在： or 现状： (both are used in the register).
  const at = Math.max(rest.lastIndexOf('现在：'), rest.lastIndexOf('现状：'))
  return {
    label: m ? m[1] : '',
    standard: (m ? head.slice(m[0].length) : head).trim(),
    // The punctuation that led into 现状： / 现在： is not part of the method (STG 4b846d3a5 review: a trailing ；).
    method: (at >= 0 ? rest.slice(0, at).replace(/[\s；;，,、｜|]+$/u, '') : rest).trim(),
    now: at >= 0 ? rest.slice(at + 3).trim() : '',
  }
}

/** The structured attribution GET /laws carries on a standard, when there. */
function attributionFromStep(s: LawStep): Attribution | null {
  const a = s.attribution
  if (!a) return null
  return { category: CATEGORY[a.category] ?? 'unreadable', reason: a.cause ?? '', to: a.destination ?? '', ...(a.version ? { version: a.version } : {}), ...(CATEGORY[a.category] ? {} : { raw: a.category }) }
}

/** A grade's day as a reader says it: Dec 4. */
export const gradedDay = (iso: string): string => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' }) : iso }

/** Every law's standards, as GET /laws lists them. */
export function standardsOf(laws: readonly RegisterLaw[]): StandardRow[] {
  return laws.flatMap(l => (l.steps ?? []).map(s => ({
    law: l.law, lawText: l.text, key: `${l.law}:${stepId(s)}`, step: stepId(s),
    ...splitStandard(s.title, s.measure), grade: s.grade ?? '', result: resultOf(s.grade),
    attribution: attributionFromStep(s),
    ...(s.version ? { card: s.version } : {}),
    ...(s.grade && s.grade_at ? { graded: { from: s.grade_from ?? '', by: shortActor(s.grade_by ?? ''), at: s.grade_at } } : {}),
    ...(l.said_on ? { saidOn: l.said_on } : {}),
    ...((l as RegisterLaw & { code?: string }).code ? { lawCode: (l as RegisterLaw & { code?: string }).code } : {}),
  })))
}

/** Grouped by law, then missed first and unmeasured last. */
export function ordered(rows: readonly StandardRow[]): StandardRow[] {
  return [...rows].sort((a, b) => Number(a.law) - Number(b.law) || a.law.localeCompare(b.law) || ORDER[a.result] - ORDER[b.result] || a.step.localeCompare(b.step, undefined, { numeric: true }))
}

/** The three numbers as GET /laws gives them (summed over laws, never recounted from the steps). */
export function lawCounts(laws: readonly RegisterLaw[]): { reached: number; missed: number; unmeasured: number; laws: number } {
  const counted = laws.filter(l => l.counts != null)
  const sum = (k: 'reached' | 'missed' | 'unmeasured') => counted.reduce((n, l) => n + (l.counts?.[k] ?? 0), 0)
  return { reached: sum('reached'), missed: sum('missed'), unmeasured: sum('unmeasured'), laws: counted.length }
}

/** A missed standard with no cause yet (none, 没核, or unreadable). */
const unattributed = (r: StandardRow): boolean => r.result === 'missed' && (!r.attribution || r.attribution.category === 'unchecked' || r.attribution.category === 'unreadable')

/** "2 reached · 6 missed · 3 unmeasured (2 laws, from GET /laws) · 5 missed without a cause". */
export function auditVerdict(laws: readonly RegisterLaw[] | null, rows: readonly StandardRow[]): string {
  if (laws == null) return '? reached · ? missed · ? unmeasured'
  const c = lawCounts(laws)
  return [`${c.reached} reached`, `${c.missed} missed`, `${c.unmeasured} unmeasured (${c.laws} laws, from GET /laws)`, `${rows.filter(unattributed).length} missed without a cause`].join(' · ')
}

/** The page's word: any missed is warn; all reached is ok; otherwise unknown. From GET /laws' counts. */
export function auditWord(laws: readonly RegisterLaw[] | null): 'ok' | 'warn' | 'unknown' {
  if (laws == null) return 'unknown'
  const c = lawCounts(laws)
  if (c.missed > 0) return 'warn'
  if (c.reached > 0 && c.unmeasured === 0) return 'ok'
  return 'unknown'
}

export const CAUSE_NONE = 'The audit has not attributed this missed standard yet: GET /laws carries no attribution for it'
const CAUSE_WORD: Record<Attribution['category'], string> = { law: 'law', agent: 'agent', tool: 'tool', unchecked: 'not checked', unreadable: 'unknown' }

function causeCell(r: StandardRow): Cell {
  if (r.result !== 'missed') return '—'
  const a = r.attribution
  if (a === null) return { text: 'not attributed', tone: 'unknown', title: CAUSE_NONE }
  const word = CAUSE_WORD[a.category]
  return { text: word, ...(a.category === 'unchecked' || a.category === 'unreadable' ? { tone: 'unknown' as const } : {}), title: [a.reason, a.to ? '→ ' + a.to : '', a.raw ? `(not readable: ${a.raw})` : ''].filter(Boolean).join(' ') }
}

/**
 * How a law is named on the page: its code (LAW-k) when it has one, else #n (the Console line, 2026-11-25).
 * Addresses keep the number.
 */
export const lawName = (r: Pick<StandardRow, 'law' | 'lawCode'>): string => r.lawCode ?? '#' + r.law

const short = (t: string, n = 18) => (t.length > n ? t.slice(0, n) + '…' : t)

/** An unmeasured standard whose measure writes no 现在： — its grade (none yet) is where it stands. */
const NOW_UNWRITTEN = 'not written in the measure: the audit’s verify grade is where it stands'

/** The conclusions as a Ledger table: law and standard, result, cause, standard id. */
export function auditTable(rows: readonly StandardRow[]): Extract<Block, { kind: 'table' }> {
  return {
    kind: 'table',
    head: [{ label: 'Law · standard' }, { label: 'Result' }, { label: 'Cause' }, { label: 'Standard' }],
    rows: ordered(rows).map(r => ({
      key: r.key,
      // The first cell opens the row (the Ledger opens a row by its first cell); the law leads it, so rows read grouped.
      open: r.key,
      cells: [
        // Short, so the result stays in view on a phone (390 check, 2026-11-24); the whole standard is in the title and the detail.
        { text: `${lawName(r)} ${r.label ? r.label + ' · ' : '· '}${short(r.standard)}`, title: `${lawName(r)}: ${r.standard}` },
        { text: r.graded ? `${r.result} · ${gradedDay(r.graded.at)}` : r.result, tone: TONE[r.result], title: r.grade ? `${r.grade}${r.graded ? ` · ${r.graded.by ? `by ${r.graded.by} ` : ''}on ${gradedDay(r.graded.at)}` : ''}${r.card ? ' · standard version ' + r.card : ''}` : 'no verdict yet' },
        causeCell(r),
        r.step,
      ],
    })),
  }
}

/** The next fillers' list: every unmeasured standard and what it still lacks, as its measure says. */
export function unmeasuredList(rows: readonly StandardRow[]): { key: string; what: string; lacks: string; href: string }[] {
  return ordered(rows).filter(r => r.result === 'unmeasured').map(r => ({
    key: r.key, what: `${lawName(r)} ${r.label || r.step}`, lacks: r.now || NOW_UNWRITTEN, href: lawHref(r.law),
  }))
}

/** Where a graded standard stands: its grade, who signed it and when; undefined while it is unmeasured. */
export function gradedNow(r: Pick<StandardRow, 'result' | 'grade' | 'graded'>): string | undefined {
  if (r.result === 'unmeasured' || !r.grade) return undefined
  return `${r.result} (${r.grade})${r.graded ? ` · ${r.graded.by ? `by ${r.graded.by} ` : ''}on ${gradedDay(r.graded.at)}` : ''}`
}

/** A row opened: the conclusion and the cause apart, then where to go. */
export function auditDetail(r: StandardRow | undefined, extra?: { label: string; text: string }): Block[] | null {
  if (!r) return null
  const a = r.attribution
  const conclusion: [string, string][] = [
    ['Result', `${r.result}${r.grade ? ' (' + r.grade + ')' : ''}`],
    ['Graded', r.graded ? `${r.graded.by || 'writer not recorded'} on ${gradedDay(r.graded.at)}${r.graded.from === 'verify' ? ' (audit verify)' : ''}` : 'not signed by the platform'],
    ['Standard', r.standard],
    ['Standard version', r.card ?? 'not recorded'],
    ['How it is measured', r.method || 'not written'],
    // A reached or missed grade is where it stands; a status hand-written into the method can be older than the grade.
    ...(gradedNow(r)
      ? [['Where it stands', gradedNow(r)!] as [string, string], ...(r.now ? [['Written in the method', r.now] as [string, string]] : [])]
      : [['Where it stands', r.now || NOW_UNWRITTEN] as [string, string]]),
    ...(extra ? [[extra.label, extra.text] as [string, string]] : []),
  ]
  const cause: [string, string][] = r.result !== 'missed' ? [['Cause', 'only a missed standard has one']]
    : a === null ? [['Cause', CAUSE_NONE]]
      : [['Category', CAUSE_WORD[a.category]], ['Reason', a.reason || 'not written'], ['Goes to', a.to || 'not written'], ['Read from', "the law standard's attribution (GET /laws)"], ...(a.raw ? [['As written', a.raw] as [string, string]] : [])]
  const table = (title: string, facts: [string, string][]): Block => ({ kind: 'table', head: [{ label: title }, { label: '' }], rows: facts.map(([k, v]) => ({ key: title + k, cells: [k, v] })) })
  return [
    table('Conclusion', conclusion),
    table('Cause', cause),
    { kind: 'table', head: [{ label: 'Evidence' }], rows: [
      { key: 'step', cells: [`Standard ${r.step}`] },
      { key: 'law', cells: [`${lawName(r)} in the register`], href: lawHref(r.law) },
    ] },
  ]
}

/**
 * The approvals readings (GET /api/v1/readings/approvals): the cards pushed to the Owner that are neither a law card nor
 * one of the six classes ("daily"). They belong to whichever standard declares that read in how it is measured, not to
 * a law number: law 85's standard moved to LAW-6 (the legislation line, 2026-11-24, #749), and the next move needs no
 * change here. Counted per day or per week as the standard's own words say, only from the law's said_on.
 */
export type ApprovalReadings = { days?: { day: string; to_owner?: { daily?: unknown[] } }[] }
export const readsApprovals = (r: Pick<StandardRow, 'method' | 'standard'>): boolean => /readings\/approvals/.test(r.method + ' ' + r.standard)
/** A start written in how it is measured (「从 2026-11-25 起计」/「起算」), which wins over the law's said_on. */
export function startOf(r: Pick<StandardRow, 'method' | 'saidOn'>): { from: string; by: 'method' | 'law' } | null {
  const m = /从\s*(\d{4}-\d{2}-\d{2})\s*起(?:计|算)/.exec(r.method)
  if (m) return { from: m[1], by: 'method' }
  return r.saidOn ? { from: r.saidOn.slice(0, 10), by: 'law' } : null
}
export const periodOf = (r: Pick<StandardRow, 'method' | 'standard'>): 'week' | 'day' => /每周|按周|per week|weekly/i.test(r.standard + ' ' + r.method) ? 'week' : 'day'

export function approvalsReading(r: Pick<StandardRow, 'method' | 'standard' | 'saidOn'>, data: ApprovalReadings | undefined): string {
  if (!data?.days) return 'not read'
  // The standard's own start when its method writes one (the legislation line, 2026-11-24: LAW-6 s1 「从 2026-11-25
  // 起计」), else the law's said_on.
  const start = startOf(r)
  if (!start) return 'the law’s date is not read, so the days that count are not known'
  const from = start.from
  const days = data.days.filter(d => d.day >= from)
  if (days.length === 0) return `no day since ${from} yet`
  const n = (d: { to_owner?: { daily?: unknown[] } }) => d.to_owner?.daily?.length ?? 0
  const perDay = days.map(d => `${d.day}: ${n(d)}`).join(' · ')
  const source = ` (GET /api/v1/readings/approvals, kept by the system; days since ${from}, ${start.by === 'method' ? 'as the method says' : 'the law’s date; the first day may hold cards from before the law'})`
  if (periodOf(r) === 'week') {
    // The standard counts per week: the newest seven days held, summed, and each day shown.
    const week = days.slice(0, 7)
    return `${week.reduce((t, d) => t + n(d), 0)} cards in the last ${week.length} day(s) · ${perDay}` + source
  }
  return perDay + source
}
