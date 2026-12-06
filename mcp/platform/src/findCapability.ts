import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * find_capability (MCP plan D, standard 2 and 3): "I want to do X, which tool?" answered from what this server
 * registered (every tool's name and description, recorded as it registers) and from the capability directory
 * rows in infra (agent-config/CAPABILITIES.md, Chinese task names), so a search in either language finds it.
 */
import { registeredTools } from './toolRegistry.js'
import { platformSend } from './platformClient.js'
import { bifrostSessionId } from './sessionId.js'
import { harnessOf } from './toolContext.js'

export const FIND_CAPABILITY_DESCRIPTION =
  'Find the tool for a task: words in English or Chinese (e.g. "send letter", "发信", "drain node", "建卡"). Returns this server\'s matching tools (name, first sentence, where its tier comes from) and matching rows of the capability directory (who owns the task, how to do it). The order of common flows (start, send and hand over, land and release, record) is in bifrost-trade-infra/docs/AGENT_FLOWS.md.'

// The workspace's infra checkout: BIFROST_WORKSPACE when set (the supervisor runs this file from a runtime copy), else beside this repository.
const CAPABILITIES = process.env.BIFROST_WORKSPACE?.trim()
  ? join(process.env.BIFROST_WORKSPACE.trim(), 'bifrost-trade-infra/agent-config/CAPABILITIES.md')
  : fileURLToPath(new URL('../../../../bifrost-trade-infra/agent-config/CAPABILITIES.md', import.meta.url))
const TIER = 'tier per action, namespace and environment: GET /api/v1/actions (B runs, C/D become a card); reads have no tier'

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

export function findCapability(query: string, capabilitiesText?: string): unknown {
  const ts = terms(query)
  if (ts.length === 0) return { error: 'give one or more words' }
  const tools = [...registeredTools().entries()].map(([n, t]) => [n, t.description] as [string, string])
    .filter(([name]) => name !== 'find_capability')
    .map(([name, d]) => ({ name, s: score(name.replace(/_/g, ' ') + ' ' + name + ' ' + d, ts), d }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.name.localeCompare(b.name))
    .slice(0, 8)
    .map((x) => ({ tool: x.name, what: firstSentence(x.d), tier: TIER }))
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
    directory_rows: rows,
    flows: 'bifrost-trade-infra/docs/AGENT_FLOWS.md',
    note: tools.length || rows.length ? undefined : 'nothing matched: try other words, or ask Station (roster:11-station)',
  }
}

/** Whether a findCapability answer matched nothing (no tool, no directory row). */
export function isMiss(answer: unknown): answer is { query: string; tools: unknown[]; directory_rows: unknown[] } {
  const a = answer as { query?: unknown; tools?: unknown[]; directory_rows?: unknown[] }
  return typeof a?.query === 'string' && Array.isArray(a.tools) && a.tools.length === 0 && Array.isArray(a.directory_rows) && a.directory_rows.length === 0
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
