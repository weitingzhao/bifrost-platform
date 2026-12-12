/*
 * The SDK's book (BRIEF-SPEC 5m; lobby/sdk-checks.json): every check the SDK page counts, defined once. The layer
 * cards, Rules and guards, Standard alignment's clauses, the probes and the SDK card are all built from it; nothing
 * here or in them classes a check by hand. A check sits in one cell, a layer and a question: the SDK card is the sum of
 * the cells, a layer card the sum of its row, Rules and guards the Standard column (Owner 12-08 evening: the totals
 * must add up, or the numbers mean nothing). scripts/ui-blocks/test_scan_book.py holds the scanner to the same file.
 */

import BOOK from '../../../sdk-checks.json'
import { type BriefSources, type Reading, plainReason, rowsOf } from './briefCells'

export type BookLayerId = 'sources' | 'reads' | 'blocks' | 'assembly' | 'code'
export type BookQuestion = 'connected' | 'standard'
export type Effort = 'quick' | 'rework' | 'build'
/** How a probe is shown to see the whole: it reads the register itself; the map's off-contract routes are 0; a test
 *  holds the register against the code (checked: the test and what it compares); or a blind spot said in words. */
export type Population = 'whole' | 'map-routes' | { checked: string; by: string } | { blind: string; why: string }
export type BookProbe = { since: string | null; test: string; ci: boolean; looks: string; population: Population }
export type Clause = { what: string; effort: Effort; fix: string }
/** One check: its reading (the value the places off, the of label the places checked), its cell, the unit of what it
 *  counts, its words, how hard one place is to fix and how, and its probe. */
export type BookCheck = {
  reading: string; layer: BookLayerId; question: BookQuestion; id: string; unit: string; short: string; effort: Effort; fix: string; probe: BookProbe
  /** map: read from the map's structure standard, its row (S10), not from the readout; href: where its places are. */
  from?: 'map'; row?: string; href?: string
  /** The row of its layer's score it adds to, where the layer is scored by what it asks (code). */
  part?: string
  /** Connected: what a connected one does, what a gap does not, and where the line a gap belongs to is found. */
  wired?: string; gap?: string; by?: 'ref' | 'file' | null
  /** Standard: the rule; the widget standard's check also its clauses, each a part of it. */
  rule?: string; clauses?: Record<string, Clause>
}
export type UseId = 'events' | 'routes' | 'blocks' | 'tools' | 'skills'
export type BookUse = { layer: BookLayerId; id: UseId; short: string; what: string; used: string; idle: string; reading: string; /** map: read from the map's answer (GET /api/v1/catalog/capabilities), not from the readout. */ from?: 'map'; label: string; href: string; probe: BookProbe }
export type BookLayer = { id: BookLayerId; block: 'plugin-layer-sources' | 'plugin-layer-reads' | 'plugin-layer-blocks' | 'plugin-layer-assembly' | 'plugin-layer-code'; name: string; asks: string; has: string; /** Why its use is not asked. */ no_use?: string }

export const BOOK_LAYERS = BOOK.layers as BookLayer[]
export const BOOK_CHECKS = BOOK.checks as BookCheck[]
export const BOOK_USES = BOOK.uses as BookUse[]
/** Scan readings outside the book, each with why (counted once by another check, or not an SDK rule). */
export const BOOK_OUTSIDE = BOOK.outside as { reading: string; why: string }[]
export const BOOK_UNIT: string = BOOK.unit

export const checksOf = (layer: BookLayerId, question: BookQuestion) => BOOK_CHECKS.filter(c => c.layer === layer && c.question === question)
export const checkOf = (reading: string) => BOOK_CHECKS.find(c => c.reading === reading)

/** The widget standard's check and its clauses (Standard alignment reads them by line). */
export const STANDARD_READING = 'law_scan_ui_block_standard'
export const CLAUSE_LIST: Record<string, Clause> = checkOf(STANDARD_READING)?.clauses ?? {}

/** scan.py's rule version (RULE): a record under another one was counted by another probe, in another unit. */
export const SCAN_RULE = '2'

/** Where a check's places are: the scan's list of them, or the map's page. */
export const placesHref = (reading: string) => checkOf(reading)?.href ?? `/api/v1/readings/law-scan/places?scan=${reading.replace(/^law_scan_/, '')}`

/** A check's rows: the readout's, or the map's row of its structure standard as one, so both read the same way. */
export function checkRows(src: BriefSources, reading: string): Reading[] {
  const check = checkOf(reading)
  if (check?.from !== 'map') return src.evaluation.ok ? rowsOf(src.evaluation.data, reading) : []
  const base = { name: reading, value: null, definition: { version: 'the map' } }
  if (!src.capabilities?.ok) return [{ ...base, note: `the map: ${src.capabilities ? plainReason(src.capabilities.reason).text : 'not read'}` }]
  const row = src.capabilities.data.standard?.find(s => s.id === check.row)
  if (!row?.measured || row.value == null) return [{ ...base, note: row?.why || `the map has no standard ${check.row}` }]
  return [{ ...base, value: row.value, labels: row.of != null ? { of: String(row.of) } : {} }]
}

/** The evaluation readings among some checks' (the map's are none). */
export const readoutNames = (readings: readonly string[]) => readings.filter(r => checkOf(r)?.from !== 'map')

/** One check as read: its places off (the value), its places checked (the of label), the value before, and why it is
 *  not in a sum. A check is in every sum, or in none: n and of both known, under main's rule version. */
export type CheckRead = { check: BookCheck; n: number | null; of: number | null; old?: string; before: number | null; why: string }
export type Rows = { name: string; value?: number | null; prev?: number | null; note?: string; labels?: Record<string, string> }[]

export function readCheck(check: BookCheck, rows: Rows): CheckRead {
  const valued = rows.filter(r => r.value != null)
  if (!valued.length) return { check, n: null, of: null, before: null, why: rows.find(r => r.note)?.note ?? `${check.reading}: not measured` }
  const n = Math.round(valued.reduce((k, r) => k + (r.value ?? 0), 0))
  const before = valued.some(r => r.prev != null) ? valued.reduce((k, r) => k + (r.prev ?? 0), 0) : null
  const rule = valued.find(r => r.labels?.rule && r.labels.rule !== SCAN_RULE)?.labels?.rule
  if (rule) return { check, n, of: null, old: rule, before, why: `counted by the scan's rule ${rule}, main has ${SCAN_RULE}: another unit, in no sum` }
  const raw = valued.find(r => r.labels?.of != null)?.labels?.of
  const of = raw != null && /^\d+$/.test(raw) ? Number(raw) : null
  return { check, n, of, before, why: of == null ? 'the scan sent no total (of): in no sum' : '' }
}

/** The sum of checks: the places checked, the places off, and the checks left out of it (not measured, or no total). */
export type Total = { of: number; off: number; keep: number; in: number; out: CheckRead[] }
export function totalOf(reads: CheckRead[]): Total {
  const inSum = reads.filter(r => r.n != null && r.of != null)
  const of = inSum.reduce((k, r) => k + r.of!, 0)
  const off = inSum.reduce((k, r) => k + r.n!, 0)
  return { of, off, keep: of - off, in: inSum.length, out: reads.filter(r => !inSum.includes(r)) }
}
export const shareText = (t: Total) => (t.of ? `${Math.round((t.keep / t.of) * 1000) / 10}%` : '–')
