import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * find_capability (MCP plan D, standard 2 and 3): "I want to do X, which tool?" answered from what this server
 * registered (every tool's name and description, recorded as it registers) and from the capability directory
 * rows in infra (agent-config/CAPABILITIES.md, Chinese task names), so a search in either language finds it.
 */
import { levelOf, registeredTools } from './toolRegistry.js'
import { platformSend } from './platformClient.js'
import { bifrostSessionId } from './sessionId.js'
import { harnessOf } from './toolContext.js'

export const FIND_CAPABILITY_DESCRIPTION =
  'Find the tool for a task: words in English or Chinese (e.g. "send letter", "发信", "drain node", "建卡"). Returns this server\'s matching tools (name, first sentence, level), tools by those words on the other Bifrost MCP servers (elsewhere: which server carries them), and matching rows of the capability directory (who owns the task, how to do it). The order of common flows (start, send and hand over, land and release, record) is in bifrost-trade-infra/docs/AGENT_FLOWS.md.'

// The workspace's infra checkout: BIFROST_WORKSPACE when set (the supervisor runs this file from a runtime copy), else beside this repository.
const CAPABILITIES = process.env.BIFROST_WORKSPACE?.trim()
  ? join(process.env.BIFROST_WORKSPACE.trim(), 'bifrost-trade-infra/agent-config/CAPABILITIES.md')
  : fileURLToPath(new URL('../../../../bifrost-trade-infra/agent-config/CAPABILITIES.md', import.meta.url))
const TIER = 'tier per action, namespace and environment: GET /api/v1/actions (B runs, C/D become a card); reads have no tier'

// Which server carries which tool, as npm run gen:tools writes it from the registrations (in this repository).
const TOOLS_JSON = fileURLToPath(new URL('../../../api/internal/mcp/tools.json', import.meta.url))

/** The servers .mcp.json starts from this code and the tools each carries (tools.json's servers). */
export type ServerTools = { name: string; tools: string[] }[]

function readServers(): ServerTools {
  try {
    const d = JSON.parse(readFileSync(TOOLS_JSON, 'utf8')) as { servers?: ServerTools }
    return Array.isArray(d.servers) ? d.servers : []
  } catch {
    return []
  }
}

/** A name match counts twice a description match: a tool named for the task is the likelier answer. */
const NAME_WEIGHT = 2

function terms(q: string): string[] {
  return q.toLowerCase().split(/[\s,，、/]+/).map((t) => t.trim()).filter((t) => t.length > 0)
}

function score(text: string, ts: string[]): number {
  const low = text.toLowerCase()
  return ts.reduce((n, t) => n + (low.includes(t) ? 1 : 0), 0)
}

function firstSentence(d: string): string {
  const m = d.match(/^.*?[.。](\s|$)/)
  return (m ? m[0] : d).trim().slice(0, 240)
}

const nameText = (name: string) => name.replace(/_/g, ' ') + ' ' + name

export function findCapability(query: string, capabilitiesText?: string, servers: ServerTools = readServers()): unknown {
  const ts = terms(query)
  if (ts.length === 0) return { error: 'give one or more words' }
  const here = registeredTools()
  const tools = [...here.entries()]
    .filter(([name]) => name !== 'find_capability')
    .map(([name, t]) => ({ name, s: NAME_WEIGHT * score(nameText(name), ts) + score(t.description, ts), d: t.description, meta: t.meta }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.name.localeCompare(b.name))
    .slice(0, 8)
    .map((x) => ({ tool: x.name, what: firstSentence(x.d), level: levelOf(x.name, x.meta) ?? null }))
  // Tools this server does not carry (a bridge's query_prometheus, the laptop's restart_dev_session), matched
  // by name only: their text is on the server that registers them.
  const carriers = new Map<string, string[]>()
  for (const s of servers) for (const name of s.tools) if (!here.has(name)) carriers.set(name, [...(carriers.get(name) ?? []), s.name])
  const elsewhere = [...carriers.entries()]
    .map(([name, on]) => ({ tool: name, servers: on, s: score(nameText(name), ts) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.tool.localeCompare(b.tool))
    .slice(0, 5)
    .map(({ tool, servers: on }) => ({ tool, servers: on }))
  let text = capabilitiesText
  if (text === undefined) {
    try {
      text = readFileSync(CAPABILITIES, 'utf8')
    } catch {
      text = ''
    }
  }
  const rows = text
    .split('\n')
    .filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l) && !l.includes('要办的事'))
    .map((l) => ({ l, s: score(l, ts) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 6)
    .map((x) => x.l.split('|').map((c) => c.trim()).filter(Boolean).slice(0, 4).join(' | '))
  return {
    query,
    tools,
    ...(elsewhere.length ? { elsewhere } : {}),
    tiers: TIER,
    directory_rows: rows,
    flows: 'bifrost-trade-infra/docs/AGENT_FLOWS.md',
    note: tools.length || rows.length || elsewhere.length ? undefined : 'nothing matched: try other words, or ask Station (roster:11-station)',
  }
}

/** Whether a findCapability answer matched nothing (no tool, no directory row). */
export function isMiss(answer: unknown): answer is { query: string; tools: unknown[]; directory_rows: unknown[] } {
  const a = answer as { query?: unknown; tools?: unknown[]; elsewhere?: unknown[]; directory_rows?: unknown[] }
  return typeof a?.query === 'string' && Array.isArray(a.tools) && a.tools.length === 0 && !a.elsewhere?.length &&
    Array.isArray(a.directory_rows) && a.directory_rows.length === 0
}

/**
 * Records a search that found nothing (capability_missed, read by the #brief services-gaps block), so station can add
 * the missing directory row. Waits at most waitMs and never throws: the answer goes back to the agent either way.
 */
export async function reportMiss(
  query: string,
  post: (path: string, body: unknown) => Promise<unknown> = (path, body) => platformSend('POST', path, body),
  waitMs = 2000,
): Promise<boolean> {
  // Runtime state, not a cluster action: sent like the other agentrt writes, past the write gate. Through the
  // gated POST the gate answered "unmapped write" without sending and the miss read as reported: PROD held no
  // capability_missed event at all until 2026-12-06. An answer carrying an error is therefore not a report.
  const sent = post('/api/v1/agentrt/capability-misses', { query: query.slice(0, 200), harness: harnessOf(), session: bifrostSessionId() })
    .then((answer) => !(answer != null && typeof answer === 'object' && 'error' in answer), () => false)
  const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), waitMs).unref())
  return Promise.race([sent, late])
}
