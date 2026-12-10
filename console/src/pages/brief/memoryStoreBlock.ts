/*
 * Memory store (#brief?b=memory-store; line 8-2-comm-desk): How the shared memory store stands: entries by domain, entries with no home, notes said but written nowhere, local files not in the store.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · memory-readings,
 * ZONE-2), get_brief from the platform (/api/v1/agentrt/memories/readings). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object (8-2-comm-desk, 12-09, task m_01M9CRG3XD5YJT9GXFVQSSNNXQ).
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import { CT_DAY, clip, isObj } from './briefKit'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const MEMORY_STORE_BLOCKS = defineBlocks('memory-store')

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

/** The answer checked: one object with the counts the block uses, or it throws, so a failed read is a reason, never 0. */
export function memoryStoreOf(body: unknown): MemoryStoreAnswer {
  answerObject(body, 'Memory store')
  if (typeof body.active !== 'number' || !isObj(body.by_domain) || !Array.isArray(body.no_home) || !Array.isArray(body.by_host) || !isObj(body.noted) || !Array.isArray(body.noted.weeks))
    throw new Error('Memory store: unexpected answer: no active, by_domain, no_home, by_host or noted')
  return body as unknown as MemoryStoreAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const MEMORY_STORE_SOURCE = blockSource<MemoryStoreAnswer>({
  name: 'memory-store', label: 'memory readings', path: '/api/v1/agentrt/memories/readings', engine: { group: 'agents', name: 'memory-readings', params: {} },
  parse: memoryStoreOf, page: { staleTime: 60_000, retry: false },
})

const HREF = '#brief?b=memory-store'
/** A count map as words, most first (coordination 148 · ui 96 …). */
const counts = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(' · ')
const lastWeek = (a: MemoryStoreAnswer) => a.noted.weeks[a.noted.weeks.length - 1]

/** The full form (XL, as=page, as=text): one row per reading, in the route's words. */
function table(answer: MemoryStoreAnswer): Face {
  const a = answer
  const row = (what: string, value: Cell | string): Cell[] => [{ text: what }, typeof value === 'string' ? { text: value } : value]
  return {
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
function card(answer: MemoryStoreAnswer): CardFace {
  const a = answer
  const week = lastWeek(a)
  const exceptions: CardException[] = [
    ...(a.table_known && a.no_home.length ? [{ key: 'you' as const, text: `${a.no_home.length} with no home domain`, aside: clip(a.no_home.join(', '), 40), href: HREF }] : []),
    ...(week && week.unwritten ? [{ key: 'you' as const, text: `${week.unwritten} noted, written nowhere`, aside: `week of ${week.week}`, href: HREF }] : []),
    ...(a.without_entry ? [{ key: 'idle' as const, text: `${a.without_entry} local files not in the store`, aside: a.by_host.filter(h => h.without_entry).map(h => h.host).join(', '), href: HREF }] : []),
  ]
  return {
    exceptions,
    main: { value: String(a.active), unit: 'entries' }, ...(a.table_known ? { met: { good: a.entries - a.no_home.length, of: a.entries } } : {}),
    say: `${a.active} active entries in ${Object.keys(a.by_domain).length} domains; ${a.writes} writes, ${a.cross_domain_writes} into another domain.${a.table_known ? '' : ' Homes not judged: the map has not read the ownership table.'}`,
    state: exceptions.length ? 'watch' : 'clear',
  }
}

/** Memory store (Brief spec 3b): its blocks, and the source they read. */
export const MEMORY_STORE = sourceBlock({
  ids: MEMORY_STORE_BLOCKS, source: MEMORY_STORE_SOURCE, scope: 'entries of the shared memory store (LAW-18)', unit: 'entries',
  frame: { columns: ['What', 'Value'], cols: [{ width: '28%', wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }], wholeInText: true as const },
  table, card,
})
export const memoryStoreBlock = MEMORY_STORE.build
