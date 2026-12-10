/*
 * Agent runners (#brief?b=agent-runners; line 6-compute): Are the operator-plane runners that fix nodes up, which one is primary, and do they run the same version.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · agent-bridge,
 * ZONE-2), get_brief from the platform (/api/v1/agent/bridge). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * The runners are the operator-plane services on .50 (primary) and .52 (standby) that node repairs and remediation
 * go through; each answers its own status, which the route passes on as it is.
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import { blockSource } from './blockSource'
import { isObj } from './briefKit'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const AGENT_RUNNERS_BLOCKS = defineBlocks('agent-runners')

/** One operator-plane runner as the route reports it (status is the runner's own word: ok, or why not). */
export interface AgentRunner { url: string; role: string; status: string; version?: string; service?: string }
/** What the route answers (GET /api/v1/agent/bridge): the runners, and the platform MCP's own size. */
export interface AgentRunnersAnswer {
  runners: AgentRunner[]
  remediation_runner?: AgentRunner | null
  platform_mcp?: { tool_count?: number; agent_tool_count?: number } | null
}

/** The answer checked: one object, or it throws, so a failed read is a reason, never an empty block. */
export function agentRunnersOf(body: unknown): AgentRunnersAnswer {
  answerObject(body, 'Agent runners')
  if (!Array.isArray(body.runners)) throw new Error('Agent runners: unexpected answer: no runners list')
  const runners = body.runners.map((r, i) => {
    if (!isObj(r) || typeof r.url !== 'string' || typeof r.status !== 'string') throw new Error(`Agent runners: unexpected runner #${i + 1}`)
    return { url: r.url, role: String(r.role ?? ''), status: r.status, version: typeof r.version === 'string' ? r.version : undefined, service: typeof r.service === 'string' ? r.service : undefined }
  })
  return { runners, remediation_runner: isObj(body.remediation_runner) ? (body.remediation_runner as unknown as AgentRunner) : null, platform_mcp: isObj(body.platform_mcp) ? (body.platform_mcp as AgentRunnersAnswer['platform_mcp']) : null }
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const AGENT_RUNNERS_SOURCE = blockSource<AgentRunnersAnswer>({
  name: 'agent-runners', label: 'agent runners', path: '/api/v1/agent/bridge', engine: { group: 'agents', name: 'agent-bridge', params: {} },
  parse: agentRunnersOf, page: { staleTime: 60_000, retry: false },
})

const HREF = '#brief?b=agent-runners'
const host = (url: string) => url.replace(/^https?:\/\//, '')
const text = (v: string | undefined): Cell => (v ? { text: v } : muted('–'))

/** The full form (XL, as=page, as=text): one row per field. TODO: the fields the line wants, in its words. */
function table(answer: AgentRunnersAnswer): Face {
  return { rows: answer.runners.map(x => [{ text: host(x.url) }, text(x.role), text(x.status), text(x.version)]), empty: 'the platform lists no runner' }
}

/** The card (S): how many runners say ok; watch when any says otherwise (the runner's own word, no threshold here). */
function card(answer: AgentRunnersAnswer): CardFace {
  const all = answer.runners
  if (all.length === 0) return { main: { value: '0', unit: 'runners' }, say: 'the platform lists no runner: node repairs have nowhere to run', state: 'watch' }
  const down = all.filter(x => x.status !== 'ok')
  const primary = all.find(x => x.role === 'primary')
  const exceptions = down.slice(0, 3).map(x => ({ key: 'you' as const, text: `${host(x.url)} (${x.role || 'no role'})`, aside: x.status, href: HREF }))
  const say = down.length === 0
    ? `all ${all.length} answer ok${primary ? `; primary ${host(primary.url)}` : ''}`
    : `${down.length} of ${all.length} not ok`
  return { main: { value: `${all.length - down.length}/${all.length}`, unit: 'runners up', tone: down.length ? 'you' : 'done' }, met: { good: all.length - down.length, of: all.length }, say, state: down.length ? 'watch' : 'clear', exceptions }
}

/** Agent runners (Brief spec 3b): its blocks, and the source they read. */
export const AGENT_RUNNERS = sourceBlock({
  ids: AGENT_RUNNERS_BLOCKS, source: AGENT_RUNNERS_SOURCE, scope: 'operator-plane runners', unit: 'runners up',
  frame: { columns: ['Runner', 'Role', 'Status', 'Version'], cols: [{ role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const }, { role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const }] },
  table, card,
})
export const agentRunnersBlock = AGENT_RUNNERS.build
