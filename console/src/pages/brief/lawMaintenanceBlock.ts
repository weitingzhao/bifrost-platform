/*
 * Law upkeep (#brief?b=law-maintenance; line 1-plan): Whether the laws' text upkeep stays true: text versions since the window began, those due a check and not checked, checked late or reverted.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · laws-maintenance,
 * ZONE-2), get_brief from the platform (/api/v1/agentrt/laws/maintenance). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object; the TODOs are the line's to fill in.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { CT_DAY } from './briefKit'

export const LAW_MAINTENANCE_BLOCKS = defineBlocks('law-maintenance')
export type LawMaintenanceId = (typeof LAW_MAINTENANCE_BLOCKS)[number]

/** One text version of a law kept by maintain_law_text (LAW-20): whether it must be checked, why, and the verdict. */
export type UpkeepVersion = { code: string; version: number; at: string; mustCheck: boolean; reasons: string[]; verdict: string }
/** What the route answers, as far as the block uses it (lawstore maintenance, plan line). */
export type LawMaintenanceAnswer = { since: string; versions: UpkeepVersion[]; reverts: number; overdueOpen: number; checkedLate: number }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** The answer checked: one object with its versions and counts, or it throws, so a failed read is a reason, never an
 *  empty block. */
export function lawMaintenanceOf(body: unknown): LawMaintenanceAnswer {
  if (!isObj(body)) throw new Error('Law upkeep: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.since !== 'string' || !Array.isArray(body.versions) || !isCount(body.reverts) || !isCount(body.overdue_open) || !isCount(body.checked_late))
    throw new Error('Law upkeep: unexpected answer: no since, versions or counts')
  const versions = body.versions.map((v: unknown, i: number): UpkeepVersion => {
    if (!isObj(v) || typeof v.code !== 'string' || typeof v.version !== 'number' || typeof v.at !== 'string')
      throw new Error(`Law upkeep: unexpected answer: version ${i} has no code, version or time`)
    return { code: v.code, version: v.version, at: v.at, mustCheck: v.must_check === true, reasons: Array.isArray(v.reasons) ? v.reasons.map(String) : [], verdict: typeof v.verdict === 'string' ? v.verdict : '' }
  })
  return { since: body.since, versions, reverts: body.reverts, overdueOpen: body.overdue_open, checkedLate: body.checked_late }
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const LAW_MAINTENANCE_SOURCE = blockSource<LawMaintenanceAnswer>({
  name: 'law-maintenance', label: 'law upkeep', path: '/api/v1/agentrt/laws/maintenance', engine: { group: 'agents', name: 'laws-maintenance', params: {} },
  parse: lawMaintenanceOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=law-maintenance'
const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const when = (iso: string) => { const t = Date.parse(iso); return Number.isNaN(t) ? iso : CT_TIME.format(t) }
/** A version due a check that has no verdict yet. */
const unchecked = (v: UpkeepVersion) => v.mustCheck && !v.verdict

/** The full form (XL, as=page, as=text): one row per text version, newest first. */
function table(id: LawMaintenanceId, src: BriefSources): Block {
  const r = LAW_MAINTENANCE_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, columns: ['Law', 'Version', 'Changed (CT)', 'Check', 'Verdict'], cols: [{ role: 'text' as const }, undefined, { role: 'text' as const }, { role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const }], source: `/api/v1/agentrt/laws/maintenance (engine agents · laws-maintenance)` }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `law upkeep not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows = [...r.data.versions].reverse().map(v => [{ text: v.code }, { text: `v${v.version}` }, { text: when(v.at) }, v.mustCheck ? { text: v.reasons.join(', ') || 'yes' } : muted('no'), v.verdict ? { text: v.verdict } : unchecked(v) ? { text: 'not checked' } : muted('–')])
  return { ...base, rows, ...(rows.length === 0 ? { empty: `no text version since ${CT_DAY.format(Date.parse(r.data.since))}` } : {}) }
}

/** The card (S): text versions due a check and still open past their time, by the route's own count. */
function card(id: LawMaintenanceId, src: BriefSources, now: number): CardSummary {
  const r = LAW_MAINTENANCE_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'law text versions due a check and still open past their time', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: 'checks overdue' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  const d = r.data
  const exceptions: CardSummary['exceptions'] = [...d.versions].reverse().filter(unchecked).slice(0, 3).map(v => ({ key: 'you' as const, text: `${v.code} v${v.version} not checked`, aside: when(v.at), href: HREF }))
  return {
    ...base,
    main: { value: String(d.overdueOpen), unit: d.overdueOpen === 1 ? 'check overdue' : 'checks overdue', tone: d.overdueOpen > 0 ? 'you' : 'done' },
    say: `${d.versions.length} text version${d.versions.length === 1 ? '' : 's'} since ${CT_DAY.format(Date.parse(d.since))}: ${d.checkedLate} checked late, ${d.reverts} reverted`,
    state: d.overdueOpen > 0 || d.checkedLate > 0 || exceptions.length > 0 ? 'watch' : 'clear',
    exceptions,
  }
}

export function lawMaintenanceBlock(id: LawMaintenanceId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Law upkeep (Brief spec 3b): its blocks, and the source they read. */
export const LAW_MAINTENANCE = blockModule({ ids: LAW_MAINTENANCE_BLOCKS, readings: noReadings(LAW_MAINTENANCE_BLOCKS), build: lawMaintenanceBlock, card: true, sources: [LAW_MAINTENANCE_SOURCE] })
