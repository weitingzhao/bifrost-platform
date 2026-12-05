import type { Block, Cell } from '@bifrost/ui/city/cards'
import { shortActor } from '@/lib/delivery/releaseWindowWords'
import { stepId, type LawStep, type RegisterLaw } from '@/api/lawRegister'
import { gradeTone, lawHref, planNodeHref } from './lawRegisterModel'
import { engineServes, type EngineLive } from '@/api/engineLive'

/*
 * Command → Audit conclusions (ISSUE-20: the audit judges by the laws' standards and oversees the administration).
 * One row per standard, grouped by law.
 * The conclusion and the cause are apart:
 * - the conclusion: reached / missed / unmeasured, and whether its numbers are kept by the system or read once;
 * - the cause: law / agent / tool, only for a missed one.
 * Evidence is one click away. Unmeasured is not missed: an unmeasured standard lists what read it still lacks.
 * The page's three numbers are GET /laws' own counts, never recounted here.
 * Everything is read through the UI engine:
 * - /engine/v1/agents?read=laws for the register;
 * - read=plan-step for a step's events;
 * - read=approval-readings for the standard that declares that read (LAW-6 s1 now).
 */

/**
 * Where this page reads through the engine: where the engine lists both of its reads (agents?read=plan-step and
 * approval-readings, GET /engine/v1/live); elsewhere it reads the platform directly. Either way a failed read says
 * why; never a quiet fall back from one way to the other.
 */
export const engineAuditOn = (live: EngineLive | null | undefined): boolean =>
  engineServes(live, '/engine/v1/agents', 'plan-step') && engineServes(live, '/engine/v1/agents', 'approval-readings')

export type Result = 'reached' | 'missed' | 'unmeasured'
const TONE: Record<Result, 'ok' | 'warn' | 'unknown'> = { reached: 'ok', missed: 'warn', unmeasured: 'unknown' }
/** Missed first, unmeasured last (the audit line's default). */
const ORDER: Record<Result, number> = { missed: 0, reached: 1, unmeasured: 2 }

export type Cause = 'law' | 'agent' | 'tool'
const CATEGORY: Record<string, Cause | 'unchecked'> = { '法': 'law', 'Agent': 'agent', '工具': 'tool', '没核': 'unchecked' }

/** A plan step's events as the platform serves them (GET /api/v1/agentrt/plan/{node} events, the last 50). */
export type PlanEvent = { event_id: number; event_type: string; body?: Record<string, unknown> }

/** The audit's reading of a step: the note its latest verdict points at; its numbers kept by the system or read once. */
export type Reading = { text: string; source: 'archived' | 'ad hoc' | 'mixed' | 'unsaid'; noteEventId: number; judgedEventId: number; found: boolean }

/**
 * The audit's cause of a step: structured (GET /laws steps[].attribution, plan_step_attributed) when there, else the
 * latest 「归因 sN：」 note. A note whose category cannot be read is kept as raw text, its category unknown.
 */
export type Attribution = { category: Cause | 'unchecked' | 'unreadable'; reason: string; to: string; version?: string; from: 'event' | 'note'; raw?: string; noteEventId?: number }

export type StandardRow = {
  law: string
  lawText: string
  planItem: string
  /** The row's own key: a standard id repeats across laws (s16 in LAW-6 and LAW-17), so the law leads it. */
  key: string
  step: string
  /** The plan step it is graded on; empty for a law's own standard (graded by the audit's verify, no plan node to read). */
  planNode: string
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
  attribution: Attribution | null | undefined
  /** undefined: the step's events are not read (yet); else what they say. */
  reading?: Reading | null
}

const textOf = (e: PlanEvent | undefined) => (e?.body && typeof e.body.text === 'string' ? e.body.text : '')

/** A step's grade as a result: 达到 reached; 部分 and 没达到 missed (not reached); 没核 or none unmeasured. */
export function resultOf(grade: string | undefined): Result {
  const t = gradeTone(grade)
  return t === 'ok' ? 'reached' : t === 'warn' ? 'missed' : 'unmeasured'
}

/** "s1：<standard>｜量法：<how it is measured>…现在：<where it stands>"; another shape is kept whole as the standard. */
export function splitStandard(title: string, measure?: string): { label: string; standard: string; method: string; now: string } {
  const [head, fromTitle = ''] = title.split('｜量法：')
  const m = /^(s\d+)[：:]\s*/.exec(head)
  // A law's own standard carries its measure apart (GET /laws steps[].measure); a plan step's is in the title.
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

/** The step's reading: the latest plan_step_judged and the note it names (an older note than the last 50 is said so). */
export function readingOf(events: readonly PlanEvent[]): Reading | null {
  const judged = events.filter(e => e.event_type === 'plan_step_judged').sort((a, b) => b.event_id - a.event_id)[0]
  const id = judged?.body?.note_event_id
  if (!judged || typeof id !== 'number') return null
  const text = textOf(events.find(e => e.event_id === id))
  if (!text) return { text: '', source: 'unsaid', noteEventId: id, judgedEventId: judged.event_id, found: false }
  const archived = text.includes('系统存档'), adhoc = text.includes('临时')
  return { text, noteEventId: id, judgedEventId: judged.event_id, found: true, source: archived && adhoc ? 'mixed' : archived ? 'archived' : adhoc ? 'ad hoc' : 'unsaid' }
}

// 「归因 s4：」, or with a correction's parenthesis 「归因 s4（更正）：」 (the platform's own pattern, planstore 0046).
const ATTRIBUTION = (label: string) => new RegExp(`^\\s*归因\\s*${label}\\s*(?:（[^）]*）|\\([^)]*\\))?\\s*[:：]`)

/** From the latest attribution note on the step (no structured event yet); a later 作废 withdraws it. */
export function attributionOf(events: readonly PlanEvent[], label: string): Attribution | null {
  if (!label) return null
  const re = ATTRIBUTION(label)
  const latest = events.filter(e => e.event_type === 'note' && re.test(textOf(e))).sort((a, b) => b.event_id - a.event_id)[0]
  if (!latest) return null
  const text = textOf(latest)
  if (text.includes('作废')) return null
  const c = /类别\s*(法|Agent|工具|没核)/.exec(text)?.[1]
  const reason = /原因[：:\s]\s*([^｜]*)/.exec(text)?.[1]?.trim() ?? ''
  const to = /去向[：:\s]\s*([^｜]*)/.exec(text)?.[1]?.trim() ?? ''
  const version = /appr_[0-9a-f]+/.exec(text)?.[0]
  return { category: c ? CATEGORY[c] : 'unreadable', reason, to, ...(version ? { version } : {}), from: 'note', noteEventId: latest.event_id, ...(c ? {} : { raw: text }) }
}

/** The structured attribution GET /laws carries on a step, when there. */
function attributionFromStep(s: LawStep): Attribution | null {
  const a = s.attribution
  if (!a) return null
  return { category: CATEGORY[a.category] ?? 'unreadable', reason: a.cause ?? '', to: a.destination ?? '', ...(a.version ? { version: a.version } : {}), from: 'event', ...(CATEGORY[a.category] ? {} : { raw: a.category }) }
}

/** A grade's day as a reader says it: Dec 4. */
export const gradedDay = (iso: string): string => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' }) : iso }

/** The current steps of every law that has some, the law's own plan item only (an older item, such as R6:6.10, is folded away). */
export function standardsOf(laws: readonly RegisterLaw[]): StandardRow[] {
  return laws.flatMap(l => (l.steps ?? [])
    .filter(s => !l.plan_item || !s.plan_node_id || s.plan_node_id.startsWith(l.plan_item + '-'))
    .map(s => {
      const structured = attributionFromStep(s)
      return {
        law: l.law, lawText: l.text, planItem: l.plan_item ?? '', key: `${l.law}:${stepId(s)}`, step: stepId(s), planNode: s.plan_node_id ?? '',
        ...splitStandard(s.title, s.measure), grade: s.grade ?? '', result: resultOf(s.grade),
        // A structured attribution is read with the register; otherwise the step's notes are read (undefined until they are).
        attribution: structured ?? undefined,
        ...(s.version ? { card: s.version } : {}),
        ...(s.grade && s.grade_at ? { graded: { from: s.grade_from ?? '', by: shortActor(s.grade_by ?? ''), at: s.grade_at } } : {}),
        ...(l.said_on ? { saidOn: l.said_on } : {}),
        ...((l as RegisterLaw & { code?: string }).code ? { lawCode: (l as RegisterLaw & { code?: string }).code } : {}),
      }
    }))
}

/** A row with its step's events read in (the structured attribution, when there, stays). */
export function withEvents(r: StandardRow, events: readonly PlanEvent[] | undefined): StandardRow {
  if (!events) return r
  return { ...r, reading: readingOf(events), attribution: r.attribution?.from === 'event' ? r.attribution : attributionOf(events, r.label) }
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

/** A missed standard with no cause yet (none, 没核, or unreadable); null while its events are not read. */
const unattributed = (r: StandardRow): boolean | null => r.result !== 'missed' ? false : r.attribution === undefined ? null : !r.attribution || r.attribution.category === 'unchecked' || r.attribution.category === 'unreadable'

/** "2 reached · 6 missed · 3 unmeasured (2 laws, from GET /laws) · 5 missed without a cause". */
export function auditVerdict(laws: readonly RegisterLaw[] | null, rows: readonly StandardRow[]): string {
  if (laws == null) return '? reached · ? missed · ? unmeasured'
  const c = lawCounts(laws)
  const parts = [`${c.reached} reached`, `${c.missed} missed`, `${c.unmeasured} unmeasured (${c.laws} laws, from GET /laws)`]
  const open = rows.map(unattributed)
  parts.push(open.includes(null) ? '? missed without a cause' : `${open.filter(Boolean).length} missed without a cause`)
  return parts.join(' · ')
}

/** The page's word: any missed is warn; all reached is ok; otherwise unknown. From GET /laws' counts. */
export function auditWord(laws: readonly RegisterLaw[] | null): 'ok' | 'warn' | 'unknown' {
  if (laws == null) return 'unknown'
  const c = lawCounts(laws)
  if (c.missed > 0) return 'warn'
  if (c.reached > 0 && c.unmeasured === 0) return 'ok'
  return 'unknown'
}

export const CAUSE_UNREAD = 'Cause not read yet: this step’s events are not read'
export const CAUSE_NONE = 'The audit has not attributed this missed standard yet'
/** A law's own standard has no plan step to read notes from: its cause is only GET /laws' structured attribution. */
export const CAUSE_NO_STEP = 'No plan step to read a cause from, and GET /laws carries no attribution for this standard'
const CAUSE_WORD: Record<Attribution['category'], string> = { law: 'law', agent: 'agent', tool: 'tool', unchecked: 'not checked', unreadable: 'unknown' }
const SOURCE_WORD: Record<Reading['source'], string> = { archived: 'kept by the system', 'ad hoc': 'read once', mixed: 'some read once', unsaid: 'not said' }

function causeCell(r: StandardRow): Cell {
  if (r.result !== 'missed') return '—'
  const a = r.attribution
  if (a === undefined) return { text: 'unknown', tone: 'unknown', title: r.planNode ? CAUSE_UNREAD : CAUSE_NO_STEP }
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

/** A law's own standard has no plan step, so no "现在" line: where it stands is its grade. */
const NO_STEP_NOW = 'no plan step writes it: the audit’s verify grade is where it stands'
const NO_STEP = 'a standard of the law with no plan step: its grade is the audit’s verify, there are no step events to read'

function numbersCell(r: StandardRow): Cell {
  if (!r.planNode) return { text: '—', title: NO_STEP }
  if (r.reading === undefined) return { text: '…', title: 'Reading this step’s events' }
  if (r.reading === null) return { text: '—', title: 'No verdict posted on this step' }
  if (!r.reading.found) return { text: 'not found', tone: 'unknown', title: `Note ${r.reading.noteEventId} is not among the step’s last 50 events` }
  // A number read once is never drawn as a conclusion (ISSUE-33): it says so.
  return { text: SOURCE_WORD[r.reading.source], ...(r.reading.source === 'archived' ? {} : { tone: 'unknown' as const }) }
}

/** The conclusions as a Ledger table: law and standard, result, where its numbers come from, cause, plan step. */
export function auditTable(rows: readonly StandardRow[]): Extract<Block, { kind: 'table' }> {
  return {
    kind: 'table',
    head: [{ label: 'Law · standard' }, { label: 'Result' }, { label: 'Numbers' }, { label: 'Cause' }, { label: 'Step' }],
    rows: ordered(rows).map(r => ({
      key: r.key,
      // The first cell opens the row (the Ledger opens a row by its first cell); the law leads it, so rows read grouped.
      open: r.key,
      cells: [
        // Short, so the result stays in view on a phone (390 check, 2026-11-24); the whole standard is in the title and the detail.
        { text: `${lawName(r)} ${r.label ? r.label + ' · ' : '· '}${short(r.standard)}`, title: `${lawName(r)}: ${r.standard}` },
        { text: r.graded ? `${r.result} · ${gradedDay(r.graded.at)}` : r.result, tone: TONE[r.result], title: r.grade ? `${r.grade}${r.graded ? ` · ${r.graded.by ? `by ${r.graded.by} ` : ''}on ${gradedDay(r.graded.at)}` : ''}${r.card ? ' · standard version ' + r.card : ''}` : 'no verdict yet' },
        numbersCell(r),
        causeCell(r),
        r.planNode ? r.step : { text: 'no plan step', tone: 'unknown', title: NO_STEP },
      ],
    })),
  }
}

/** The next fillers' list: every unmeasured standard and what it still lacks, as its plan step says. */
export function unmeasuredList(rows: readonly StandardRow[]): { key: string; what: string; lacks: string; href: string }[] {
  return ordered(rows).filter(r => r.result === 'unmeasured').map(r => ({
    key: r.key, what: `${lawName(r)} ${r.label || r.step}`, lacks: r.now || (r.planNode ? 'not written on the step' : NO_STEP_NOW), href: r.planNode ? planNodeHref(r.planNode) : lawHref(r.law),
  }))
}

/** References written in a reading: approval #n, evidence_id n, run names, commit ids. Listed as written, nothing guessed. */
export function refsOf(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/#\d+/g)) out.add('approval ' + m[0])
  for (const m of text.matchAll(/evidence_id\s*[:：]?\s*(\d+)/g)) out.add('evidence_id ' + m[1])
  for (const m of text.matchAll(/\b(?:ci|land)-[a-z0-9-]+/g)) out.add('run ' + m[0])
  for (const m of text.matchAll(/(?<![_a-z0-9])[0-9a-f]{8,40}(?![0-9a-z])/g)) out.add('commit ' + m[0])
  return [...out]
}

/** Where a graded standard stands: its grade, who signed it and when; undefined while it is unmeasured. */
export function gradedNow(r: Pick<StandardRow, 'result' | 'grade' | 'graded'>): string | undefined {
  if (r.result === 'unmeasured' || !r.grade) return undefined
  return `${r.result} (${r.grade})${r.graded ? ` · ${r.graded.by ? `by ${r.graded.by} ` : ''}on ${gradedDay(r.graded.at)}` : ''}`
}

/** A row opened: the conclusion and the cause apart, then the evidence and where to go. */
export function auditDetail(r: StandardRow | undefined, extra?: { label: string; text: string }): Block[] | null {
  if (!r) return null
  const reading = !r.planNode ? NO_STEP : r.reading === undefined ? 'not read yet' : r.reading === null ? 'no verdict posted on this step' : r.reading.found ? r.reading.text : `note ${r.reading.noteEventId} is not among the step’s last 50 events`
  const a = r.attribution
  const conclusion: [string, string][] = [
    ['Result', `${r.result}${r.grade ? ' (' + r.grade + ')' : ''}`],
    ['Graded', r.graded ? `${r.graded.by || 'writer not recorded'} on ${gradedDay(r.graded.at)}${r.graded.from === 'legacy' ? ' (an older plan-step record)' : r.graded.from === 'verify' ? ' (audit verify)' : ''}` : 'not signed by the platform'],
    ['Standard', r.standard],
    ['Standard version', r.card ?? 'not recorded'],
    ['How it is measured', r.method || 'not written'],
    // A reached or missed grade is where it stands; a status hand-written into the method can be older than the grade.
    ...(gradedNow(r)
      ? [['Where it stands', gradedNow(r)!] as [string, string], ...(r.now ? [['Written in the method', r.now] as [string, string]] : [])]
      : [['Where it stands', r.now || (r.planNode ? 'not written' : NO_STEP_NOW)] as [string, string]]),
    ['Reading', reading],
    ['Numbers', r.reading?.found ? SOURCE_WORD[r.reading.source] : '—'],
    ...(extra ? [[extra.label, extra.text] as [string, string]] : []),
  ]
  const cause: [string, string][] = r.result !== 'missed' ? [['Cause', 'only a missed standard has one']]
    : a === undefined ? [['Cause', r.planNode ? CAUSE_UNREAD : CAUSE_NO_STEP]]
      : a === null ? [['Cause', CAUSE_NONE]]
        : [['Category', CAUSE_WORD[a.category]], ['Reason', a.reason || 'not written'], ['Goes to', a.to || 'not written'], ['Read from', a.from === 'event' ? (r.planNode ? 'plan_step_attributed (GET /laws)' : "the law standard's attribution (GET /laws)") : `note ${a.noteEventId ?? ''} (text)`], ...(a.raw ? [['As written', a.raw] as [string, string]] : [])]
  const refs = r.reading?.found ? refsOf(r.reading.text) : []
  const table = (title: string, facts: [string, string][]): Block => ({ kind: 'table', head: [{ label: title }, { label: '' }], rows: facts.map(([k, v]) => ({ key: title + k, cells: [k, v] })) })
  return [
    table('Conclusion', conclusion),
    table('Cause', cause),
    { kind: 'table', head: [{ label: 'Evidence' }], rows: [
      r.planNode ? { key: 'step', cells: [`Plan step ${r.planNode}`], href: planNodeHref(r.planNode) } : { key: 'step', cells: [`Standard ${r.step}: no plan step`] },
      ...(r.reading ? [{ key: 'judged', cells: [`Verdict event ${r.reading.judgedEventId} · reading note ${r.reading.noteEventId}`] }] : []),
      ...refs.map(x => ({ key: 'ref:' + x, cells: [x] })),
      ...(r.planItem ? [{ key: 'item', cells: [`Plan item ${r.planItem}`], href: planNodeHref(r.planItem) }] : []),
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
