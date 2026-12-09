/*
 * Memory store (#brief?b=memory-store; line 8-2-comm-desk): How the shared memory store stands: entries by domain, entries with no home, notes said but written nowhere, local files not in the store.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · memory-readings,
 * ZONE-2), get_brief from the platform (/api/v1/agentrt/memories/readings). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object (8-2-comm-desk, 12-09, task m_01M9CRG3XD5YJT9GXFVQSSNNXQ).
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import { CT_DAY, clip } from './briefKit'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const MEMORY_STORE_BLOCKS = defineBlocks('memory-store')
export type MemoryStoreId = (typeof MEMORY_STORE_BLOCKS)[number]

/** What GET /api/v1/agentrt/memories/readings answers (coord.MemoryReadings): LAW-18's readings of the memory store,
 *  computed by the route from the ledger now. The block only picks and says them. */
export type MemoryStoreAnswer = {
  at: string; entries: number; active: number; by_domain: Record<string, number>; by_layer: Record<string, number>; with_source: number
  /** False while the map has not read the ownership table: no_home is then not judged. */
  table_known: boolean; no_home: string[]
  writes: number; cross_domain_writes: number; unseated_writes: number
  read_by_other_domain: number; as_contract: number; unseated_reads: number
  /** Each machine's latest report of its own memory files per harness; without_entry sums theirs. */
  by_host: { host: string; harness: string; files: number; without_entry: number; at: string }[]; without_entry: number
  /** Turns that said they noted something, and those that wrote into no home, by Chicago week (oldest first). */
  noted: { weeks: { week: string; turns: number; said: number; unwritten: number }[]; said: number; unwritten: number }
  note?: string
}

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: one object with the counts the block uses, or it throws, so a failed read is a reason, never 0. */
export function memoryStoreOf(body: unknown): MemoryStoreAnswer {
  if (!isObj(body)) throw new Error('Memory store: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.active !== 'number' || !isObj(body.by_domain) || !Array.isArray(body.no_home) || !Array.isArray(body.by_host) || !isObj(body.noted) || !Array.isArray(body.noted.weeks))
    throw new Error('Memory store: unexpected answer: no active, by_domain, no_home, by_host or noted')
  return body as unknown as MemoryStoreAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const MEMORY_STORE_SOURCE = blockSource<MemoryStoreAnswer>({
  name: 'memory-store', label: 'memory readings', path: '/api/v1/agentrt/memories/readings', engine: { group: 'agents', name: 'memory-readings', params: {} },
  parse: memoryStoreOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=memory-store'
/** A count map as words, most first (coordination 148 · ui 96 …). */
const counts = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(' · ')
const lastWeek = (a: MemoryStoreAnswer) => a.noted.weeks[a.noted.weeks.length - 1]

/** The full form (XL, as=page, as=text): one row per reading, in the route's words. */
function table(id: MemoryStoreId, src: BriefSources): Block {
  const r = MEMORY_STORE_SOURCE.of(src)
  // cols: both columns are words; without it Value is drawn as a narrow number column (Brief spec 1).
  const base = { id, title: NAME.get(id) ?? id, columns: ['What', 'Value'], cols: [{ width: '28%', wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }], source: '/api/v1/agentrt/memories/readings (engine agents · memory-readings)', wholeInText: true as const }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `memory readings not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const a = r.data
  const row = (what: string, value: Cell | string): Cell[] => [{ text: what }, typeof value === 'string' ? { text: value } : value]
  return {
    ...base,
    rows: [
      row('Entries', `${a.entries} (${a.active} active)`),
      row('By domain', counts(a.by_domain)),
      row('By layer', counts(a.by_layer)),
      row('With a source file', String(a.with_source)),
      row('No home domain', a.table_known ? (a.no_home.length ? a.no_home.join(', ') : 'none') : muted('not judged: the map has not read the ownership table')),
      row('Writes', `${a.writes}; ${a.cross_domain_writes} into another domain, ${a.unseated_writes} by an unseated writer`),
      row('Read by another domain', `${a.read_by_other_domain} entries, ${a.as_contract} of them named as a contract; ${a.unseated_reads} reads by unseated readers`),
      ...a.by_host.map(h => row(`Local files, ${h.host} (${h.harness})`, `${h.files} files, ${h.without_entry} not in the store (reported ${CT_DAY.format(new Date(h.at))})`)),
      ...a.noted.weeks.map(w => row(`Noted, week of ${w.week}`, `${w.said} said noted in ${w.turns} turns, ${w.unwritten} written nowhere`)),
    ],
  }
}

/** The card (S): the active entries; the exceptions are the route's own counts of what has no home. */
function card(id: MemoryStoreId, src: BriefSources, now: number): CardSummary {
  const r = MEMORY_STORE_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'entries of the shared memory store (LAW-18)', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, exceptions: [], main: { value: '–', unit: 'entries' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured' }
  }
  const a = r.data
  const week = lastWeek(a)
  const exceptions: CardException[] = [
    ...(a.table_known && a.no_home.length ? [{ key: 'you' as const, text: `${a.no_home.length} with no home domain`, aside: clip(a.no_home.join(', '), 40), href: HREF }] : []),
    ...(week && week.unwritten ? [{ key: 'you' as const, text: `${week.unwritten} noted, written nowhere`, aside: `week of ${week.week}`, href: HREF }] : []),
    ...(a.without_entry ? [{ key: 'idle' as const, text: `${a.without_entry} local files not in the store`, aside: a.by_host.filter(h => h.without_entry).map(h => h.host).join(', '), href: HREF }] : []),
  ]
  return {
    ...base, exceptions,
    main: { value: String(a.active), unit: 'entries' },
    say: `${a.active} active entries in ${Object.keys(a.by_domain).length} domains; ${a.writes} writes, ${a.cross_domain_writes} into another domain.${a.table_known ? '' : ' Homes not judged: the map has not read the ownership table.'}`,
    state: exceptions.length ? 'watch' : 'clear',
  }
}

export function memoryStoreBlock(id: MemoryStoreId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Memory store (Brief spec 3b): its blocks, and the source they read. */
export const MEMORY_STORE = blockModule({ ids: MEMORY_STORE_BLOCKS, readings: noReadings(MEMORY_STORE_BLOCKS), build: memoryStoreBlock, card: true, sources: [MEMORY_STORE_SOURCE] })
