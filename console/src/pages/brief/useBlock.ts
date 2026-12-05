import { type Block, type BriefSources, type Cell, muted, notMeasured, rowsOf, sumOf } from './briefCells'

/*
 * brief-use: how much each face of the brief is used: agents reading it as text (get_brief, as=text) and people
 * opening the page. Only the platform's own records count; what no record measures is a row that says not measured
 * and names the record that is missing (LAW-8). 2026-12-05, UI chief of staff: "each block's two faces, how often".
 */

export const BRIEF_USE_MISSING = {
  perBlock: 'no record says which blocks a get_brief call asked for (mcp_tool_calls counts calls by tool, harness and status, not by its b argument)',
  asText: 'no record of the page opened with as=text: the Console sends no page-view record',
  pageViews: 'no record of the page opened: the Console sends no page-view record',
} as const

export function briefUseBlock(src: BriefSources, days: number): Block {
  const base = {
    id: 'brief-use' as const, title: 'How much the brief is used, by face', columns: ['Blocks', 'Agent reads (get_brief)', 'Agent reads (as=text page)', 'Page views'],
    source: 'mcp_tool_calls{tool=get_brief} (GET /api/v1/readings/evaluation), summed over harness and status',
  }
  let calls: Cell
  if (!src.evaluation.ok) calls = muted('not read', src.evaluation.reason)
  else {
    const rs = rowsOf(src.evaluation.data, 'mcp_tool_calls')
    const mine = rs.filter(r => r.labels?.tool === 'get_brief')
    const unmeasured = rs.find(r => r.value == null && r.note)
    // A tool not called is not listed: get_brief absent from a measured list is 0 calls.
    const n = sumOf(mine) ?? (rs.some(r => r.value != null) ? 0 : null)
    calls = n != null ? { text: String(n), title: `get_brief calls in the last ${days} days, every block together` } : notMeasured(unmeasured?.note ?? 'mcp_tool_calls is not served')
  }
  return {
    ...base,
    rows: [
      [{ text: 'All blocks together' }, calls, notMeasured(BRIEF_USE_MISSING.asText), notMeasured(BRIEF_USE_MISSING.pageViews)],
      [{ text: 'Each block' }, notMeasured(BRIEF_USE_MISSING.perBlock), notMeasured(BRIEF_USE_MISSING.asText), notMeasured(BRIEF_USE_MISSING.pageViews)],
    ],
    notes: [
      `Agent reads (get_brief): ${BRIEF_USE_MISSING.perBlock}; the total is every block together.`,
      `Agent reads (as=text page) and page views: ${BRIEF_USE_MISSING.pageViews}.`,
    ],
  }
}
