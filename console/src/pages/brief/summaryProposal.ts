/*
 * An agent's proposed arrangement of a summary (BRIEF-SPEC 5l): the page opens #brief?preset=<id>&proposal=<sha256 hex>
 * laid out as proposed, says why, and keeps it for the user only when they choose Keep (undoable); Dismiss leaves their
 * page as it was. The proposal is an artifact the MCP tool put_summary_proposal stored (format
 * bifrost.summary-proposal/1); the page checks it again here, so a widget the Console does not draw, or a proposal for
 * another summary, is said, not drawn.
 */

import { type BriefGroup, type BriefPageDef, isGroupKey } from '../../api/briefPageShape'
import { isSummaryWidget } from './briefSpec'

export const PROPOSAL_FORMAT = 'bifrost.summary-proposal/1'
export const proposalPath = (hex: string) => `/api/v1/agentrt/artifacts/sha256:${hex}`

export type SummaryProposal = { page: string; theme: string; why: string; def: BriefPageDef; reasons: Record<string, string>; dropped: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** The proposal in an artifact's text, for the summary `key`; or why it is not drawn. Widgets this Console does not draw
 *  are left out and named (dropped), never guessed at. */
export function proposalOf(text: string, key: string | null): SummaryProposal | { why: string } {
  let b: unknown
  try { b = JSON.parse(text) } catch { return { why: 'the proposal is not JSON' } }
  if (!isObj(b) || b.format !== PROPOSAL_FORMAT) return { why: 'not a summary proposal' }
  const page = str(b.page, 64)
  if (!key || page !== key) return { why: `the proposal is for ${page || 'no summary'}, not this one` }
  const dropped: string[] = []
  const keep = (ids: unknown): string[] => (Array.isArray(ids) ? ids : []).flatMap(id => {
    if (typeof id !== 'string') return []
    if (!isSummaryWidget(id)) { dropped.push(id); return [] }
    return [id]
  })
  const groups: Record<string, BriefGroup> = {}
  for (const [g, v] of Object.entries(isObj(b.groups) ? b.groups : {})) {
    if (!isGroupKey(g) || !isObj(v) || (v.size !== 'L' && v.size !== 'XL')) continue
    const blocks = keep(v.blocks)
    if (blocks.length) groups[g] = { ...(str(v.title, 60) ? { title: str(v.title, 60) } : {}), size: v.size, blocks }
  }
  const blocks = (Array.isArray(b.blocks) ? b.blocks : []).flatMap(id => (typeof id === 'string' && isGroupKey(id) ? (id in groups ? [id] : []) : keep([id])))
  if (!blocks.length) return { why: `the proposal holds no widget this Console draws${dropped.length ? ` (${dropped.join(', ')})` : ''}` }
  const reasons = Object.fromEntries(Object.entries(isObj(b.reasons) ? b.reasons : {}).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v.slice(0, 200)]] : [])))
  return {
    page, theme: str(b.theme, 200), why: str(b.why, 1000), reasons, dropped: [...new Set(dropped)],
    def: { ...(str(b.title, 60) ? { title: str(b.title, 60) } : {}), blocks, ...(Object.keys(groups).length ? { groups } : {}) },
  }
}

/** A proposal that can be drawn (not a reason it cannot). */
export const isDrawable = (p: SummaryProposal | { why: string } | null): p is SummaryProposal => p != null && 'def' in p
