/*
 * Law standards (#brief?b=law-standards; line 1-plan): For each law in force, how many of its standards are reached, missed and not yet measured.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · laws,
 * ZONE-2), get_brief from the platform (/api/v1/agentrt/laws). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object; the TODOs are the line's to fill in.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { clip } from './briefKit'

export const LAW_STANDARDS_BLOCKS = defineBlocks('law-standards')
export type LawStandardsId = (typeof LAW_STANDARDS_BLOCKS)[number]

/** One law as the register answers it: its code, version, and how many of its standards are reached, missed and
 *  not measured (the platform counts them from audit's conclusions; lawstore, plan line). */
export type LawRow = { code: string; version: number; reached: number; missed: number; unmeasured: number }
/** What the route answers, as far as the block uses it. */
export type LawStandardsAnswer = { laws: LawRow[] }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** The answer checked: one object with laws[], each with its code, version and counts, or it throws, so a failed
 *  read is a reason, never an empty block. */
export function lawStandardsOf(body: unknown): LawStandardsAnswer {
  if (!isObj(body)) throw new Error('Law standards: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (!Array.isArray(body.laws)) throw new Error('Law standards: unexpected answer: no laws list')
  const laws = body.laws.map((l: unknown, i: number): LawRow => {
    const c = isObj(l) && isObj(l.counts) ? l.counts : null
    if (!isObj(l) || typeof l.code !== 'string' || !l.code || typeof l.version !== 'number' || !c || !isCount(c.reached) || !isCount(c.missed) || !isCount(c.unmeasured))
      throw new Error(`Law standards: unexpected answer: law ${i} has no code, version or counts`)
    return { code: l.code, version: l.version, reached: c.reached, missed: c.missed, unmeasured: c.unmeasured }
  })
  return { laws }
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const LAW_STANDARDS_SOURCE = blockSource<LawStandardsAnswer>({
  name: 'law-standards', label: 'law standards', path: '/api/v1/agentrt/laws', engine: { group: 'agents', name: 'laws', params: {} },
  parse: lawStandardsOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=law-standards'
const n = (v: number): Cell => (v === 0 ? muted('0') : { text: String(v) })
/** A law none of whose standards has a conclusion yet: nothing reached, nothing missed. */
const unmeasuredWhole = (l: LawRow) => l.reached === 0 && l.missed === 0

/** The full form (XL, as=page, as=text): one row per law in the register's order. */
function table(id: LawStandardsId, src: BriefSources): Block {
  const r = LAW_STANDARDS_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, columns: ['Law', 'Version', 'Reached', 'Missed', 'Not measured'], cols: [{ role: 'text' as const }], wholeInText: true as const, source: `/api/v1/agentrt/laws (engine agents · laws)` }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `law standards not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  return { ...base, rows: r.data.laws.map(l => [{ text: l.code }, { text: `v${l.version}` }, n(l.reached), n(l.missed), n(l.unmeasured)]) }
}

/** The card (S): how many laws miss a standard (audit's conclusion), with how many have none measured yet. */
function card(id: LawStandardsId, src: BriefSources, now: number): CardSummary {
  const r = LAW_STANDARDS_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'laws in force with a standard audit found missed', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: 'laws missing a standard' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  const { laws } = r.data
  const missed = laws.filter(l => l.missed > 0)
  const none = laws.filter(unmeasuredWhole)
  const exceptions: CardSummary['exceptions'] = missed.slice(0, none.length > 0 ? 2 : 3).map(l => ({ key: 'you' as const, text: `${l.code} misses ${l.missed}`, aside: `v${l.version}`, href: HREF }))
  if (none.length > 0) {
    const codes = none.map(l => l.code)
    exceptions.push({ key: 'idle', text: `${none.length} laws not measured`, aside: clip(codes.join(', '), 40), href: HREF, title: codes.join(', ') })
  }
  return {
    ...base,
    main: { value: String(missed.length), unit: missed.length === 1 ? 'law missing a standard' : 'laws missing a standard', tone: missed.length > 0 ? 'you' : 'done' },
    say: `${none.length} of ${laws.length} laws have no standard measured yet`,
    state: missed.length > 0 || none.length > 0 ? 'watch' : 'clear',
    exceptions,
  }
}

export function lawStandardsBlock(id: LawStandardsId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Law standards (Brief spec 3b): its blocks, and the source they read. */
export const LAW_STANDARDS = blockModule({ ids: LAW_STANDARDS_BLOCKS, readings: noReadings(LAW_STANDARDS_BLOCKS), build: lawStandardsBlock, card: true, sources: [LAW_STANDARDS_SOURCE] })
