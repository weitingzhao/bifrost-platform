import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

/**
 * The common flows as MCP prompts (MCP plan E): a harness lists them and an agent or person picks one. Each
 * returns its section of bifrost-trade-infra/docs/AGENT_FLOWS.md as it stands, so the flows have one text.
 */
// The workspace's infra checkout: BIFROST_WORKSPACE when set (the supervisor runs this file from a runtime copy), else beside this repository.
const FLOWS = process.env.BIFROST_WORKSPACE?.trim()
  ? join(process.env.BIFROST_WORKSPACE.trim(), 'bifrost-trade-infra/docs/AGENT_FLOWS.md')
  : fileURLToPath(new URL('../../../../bifrost-trade-infra/docs/AGENT_FLOWS.md', import.meta.url))

export const FLOW_PROMPTS: { name: string; title: string; heading: string }[] = [
  { name: 'start_work', title: 'Start of work', heading: '## 一、开工' },
  { name: 'ask_or_decide', title: 'Whether to ask someone', heading: '## 一点五、要不要找人' },
  { name: 'send_and_hand_over', title: 'Send a letter and hand work over', heading: '## 二、发信和交接' },
  { name: 'land_and_release', title: 'Land on main and release', heading: '## 三、发版、进 main' },
  { name: 'record', title: 'Record what you learned or owe', heading: '## 四、记东西' },
]

/** The section under heading, up to the next "## " heading; null when the file or heading is missing. */
export function flowSection(text: string, heading: string): string | null {
  const start = text.indexOf(heading)
  if (start < 0) return null
  const next = text.indexOf('\n## ', start + heading.length)
  return text.slice(start, next < 0 ? undefined : next).trim()
}

export function registerFlowPrompts(server: McpServer, read: () => string = () => readFileSync(FLOWS, 'utf8')): void {
  for (const p of FLOW_PROMPTS) {
    server.registerPrompt(p.name, { title: p.title, description: `${p.title}: the steps from docs/AGENT_FLOWS.md` }, () => {
      let section: string | null = null
      try {
        section = flowSection(read(), p.heading)
      } catch {
        section = null
      }
      const text = section ?? `Read bifrost-trade-infra/docs/AGENT_FLOWS.md, section "${p.heading.replace(/^## /, '')}" (not found next to this server).`
      return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] }
    })
  }
}
