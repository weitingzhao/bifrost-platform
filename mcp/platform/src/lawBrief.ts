/**
 * The register of laws in brief, as this MCP server's instructions: the host
 * puts a server's instructions in the session's system prompt, so every
 * agent that has this server starts with the 道 and 法 in view instead of
 * finding them only when it thinks to call get_laws.
 *
 * Built when the server starts, from GET /api/v1/agentrt/laws (the one home
 * of the laws, LAW-18), never from a copy here: each law's number, its title
 * (its text up to the first 。) and its first clause, cut short; DAO-2's
 * beliefs and CORE-1's classes are listed item by item, as the two a session
 * most needs whole. The full text stays in get_laws. When the register cannot
 * be read in time, the instructions say where to read it instead.
 */

export interface LawRow {
  code?: string
  law?: string
  text?: string
  status?: string
}

/** How long the server waits for the register before it starts without it. */
export const LAW_BRIEF_TIMEOUT_MS = 3000
const LINE_MAX = 140
const ITEM_MAX = 60

const POINTERS = [
  'Read a law or clause whole: get_laws (clause=LAW-6.5). Your domain: get_owner_issues to=<domain id>, get_memories domain=<domain id>, your charter in bifrost-trade-infra/agent-config/charters/.',
  'Which tools, in which order, to start work, write to another line, land on main and keep a record: bifrost-trade-infra/docs/AGENT_FLOWS.md.',
  'Mail is how lines talk: send_message, wait_for_messages; arm the doorbell before you go idle.',
  'In code, comments and commits write numbers (LAW-6 二, ISSUE-31), never the Owner\'s words (LAW-19).',
]

const FALLBACK = 'The register of laws could not be read when this server started. Read it with get_laws before you judge, plan or ask the Owner anything; its 道 (DAO) and 法 (CORE, LAW, ZONE) bind every line.'

function cut(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return [...t].length > n ? [...t].slice(0, n - 1).join('') + '…' : t
}

function rank(code: string): [number, number] {
  const m = /^([A-Z]+)-(\d+)$/.exec(code)
  const order: Record<string, number> = { DAO: 0, CORE: 1, LAW: 2, ZONE: 3 }
  return m ? [order[m[1]] ?? 9, Number(m[2])] : [9, 0]
}

/** The numbered items of a law that lists them (1. … 2. …), each cut short. */
function items(text: string): string[] {
  const out: string[] = []
  const re = /(?:^|\s)(\d)\.\s*([^]*?)(?=\s\d\.\s|$)/g
  for (let m = re.exec(text); m; m = re.exec(text)) out.push(`${m[1]}. ${cut(m[2].split('。')[0], ITEM_MAX)}`)
  return out
}

/** One line a law: number, title, and its first clause. */
export function lawLine(row: LawRow): string {
  const code = row.code ?? row.law ?? ''
  const text = (row.text ?? '').replace(/\s+/g, ' ').trim()
  const title = text.split('。')[0]
  const clause = /一、([^。]*)/.exec(text)?.[1]
  return cut(clause ? `${code} ${title}：${clause}` : `${code} ${title}`, LINE_MAX)
}

/** The instructions text for the given register. */
export function lawBrief(rows: LawRow[]): string {
  const laws = rows.filter((r) => (r.code ?? r.law) && r.text && !/废|repealed/i.test(r.status ?? ''))
  if (laws.length === 0) return FALLBACK
  laws.sort((a, b) => {
    const [x, y] = [rank(a.code ?? a.law ?? ''), rank(b.code ?? b.law ?? '')]
    return x[0] - y[0] || x[1] - y[1]
  })
  const lines = ['Bifrost runs by a register of laws (道 DAO, 根本法 CORE, 基本法 LAW, 领域法 ZONE). In brief, as the register stands now:']
  for (const l of laws) {
    lines.push(`- ${lawLine(l)}`)
    const code = l.code ?? l.law
    if (code === 'DAO-2' || code === 'CORE-1') for (const it of items(l.text ?? '')) lines.push(`    ${it}`)
  }
  lines.push('', ...POINTERS)
  return lines.join('\n')
}

/** The brief, or the fallback when the register is not read within the timeout. */
export async function loadLawBrief(get: (path: string) => Promise<unknown>, timeoutMs = LAW_BRIEF_TIMEOUT_MS): Promise<string> {
  try {
    const read = get('/api/v1/agentrt/laws') as Promise<{ laws?: LawRow[] }>
    const late = new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs).unref())
    const got = await Promise.race([read, late])
    return got?.laws ? lawBrief(got.laws) : FALLBACK
  } catch {
    return FALLBACK
  }
}
