import { type Block, type BriefSources, type Cell, type Reading, muted, notMeasured, rowsOf, sumOf } from './briefCells'
import { defineBlocks } from './blockRegistry'
import { blockModule } from './blockModule'

/** The registered blocks this module draws (console/ui-blocks.json). */
export const BRIEF_USE_BLOCKS = defineBlocks('brief-use')

/*
 * brief-use: how much each block of the brief is used, on each face: agents reading it as text (get_brief, harness
 * claude or codex) and the Console opening it (harness console: the page, or the page as text). Every number is a
 * reading of the platform's (brief_block_reads, console_page_views, from the X-Bifrost-View header a reader sends once
 * per read; mcp_tool_calls); one the readout does not serve says not measured with its note (LAW-8). 2026-12-05, UI
 * chief of staff: "each block's two faces, how often"; ledger 8-3-metrics/I18.
 */

export const BRIEF_USE_READINGS = ['brief_block_reads', 'console_page_views', 'mcp_tool_calls']

const isAgent = (r: Reading) => r.labels?.harness === 'claude' || r.labels?.harness === 'codex'
const count = (rs: Reading[], title: string): Cell => {
  const n = sumOf(rs)
  return { text: String(n ?? 0), title }
}

export function briefUseBlock(src: BriefSources, days: number): Block {
  const base = {
    id: 'brief-use' as const, title: 'How much the brief is used, by block and face', columns: ['Block', 'Agent reads (get_brief)', 'Console opens'],
    source: 'brief_block_reads{block,harness} · console_page_views{page,format} · mcp_tool_calls{tool=get_brief} (GET /api/v1/readings/evaluation)',
  }
  if (!src.evaluation.ok) return { ...base, rows: [], empty: `readings not read: ${src.evaluation.reason}` }
  const ev = src.evaluation.data
  const reads = rowsOf(ev, 'brief_block_reads')
  const views = rowsOf(ev, 'console_page_views').filter(r => r.value == null || r.labels?.page === 'brief')
  const unmeasured = (rs: Reading[], name: string) => (rs.length > 0 && rs.every(r => r.value == null) ? notMeasured(rs.find(r => r.note)?.note ?? `${name} is not served`) : rs.length === 0 ? null : undefined)
  const calls = rowsOf(ev, 'mcp_tool_calls')
  const briefCalls = calls.filter(r => r.labels?.tool === 'get_brief')
  const callCell = unmeasured(calls, 'mcp_tool_calls') ?? count(briefCalls, `get_brief calls in the last ${days} days`)
  const viewsNone = unmeasured(views, 'console_page_views')
  const pageViews = viewsNone ?? count(views.filter(r => r.labels?.format === 'page'), 'the brief opened as a page')
  const textViews = viewsNone ?? count(views.filter(r => r.labels?.format === 'text'), 'the brief read as text: get_brief and the page with as=text together')
  const rows: Cell[][] = [[{ text: 'All blocks together' }, callCell, pageViews]]
  const readsNone = unmeasured(reads, 'brief_block_reads')
  if (readsNone) rows.push([{ text: 'Each block' }, readsNone, readsNone])
  else {
    const blocks = [...new Set(reads.filter(r => r.value != null).map(r => r.labels?.block ?? '?'))]
    const of = (b: string) => reads.filter(r => r.labels?.block === b)
    blocks.sort((a, b) => (sumOf(of(b)) ?? 0) - (sumOf(of(a)) ?? 0))
    for (const b of blocks)
      rows.push([{ text: b }, count(of(b).filter(isAgent), `${b}: get_brief calls that asked for it`), count(of(b).filter(r => !isAgent(r)), `${b}: Console openings that showed it`)])
    if (blocks.length === 0) rows.push([{ text: 'Each block' }, muted('0', 'no block was read in the window'), muted('0')])
  }
  return {
    ...base,
    rows,
    notes: [
      `Agent reads: get_brief calls (harness claude or codex) that named the block; Console opens: page loads that showed it (harness console, the page or as=text). A block not read in the last ${days} days is not listed.`,
      `Text reads of the whole brief (get_brief and as=text together): ${textViews.text}${viewsNone ? ` (${textViews.title})` : ''}.`,
    ],
  }
}

/** The brief's own use (Brief spec 3b): named only. */
export const BRIEF_USE = blockModule({ ids: BRIEF_USE_BLOCKS, readings: { 'brief-use': BRIEF_USE_READINGS }, build: (_id, spec, src) => briefUseBlock(src, spec.days), card: false })
