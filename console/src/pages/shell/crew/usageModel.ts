import type { AgentThread, AgentThreadLimitWindow, AgentThreadUsageWindow, TokenCount } from '@/api/agentThreads'

/*
 * A session's used tokens, as GET /api/v1/agent/threads carries them (usage, account, limits): the client's own count
 * at its last turn end, never estimated here. A count the records do not hold is said as not measured; Claude reports
 * no limit, so no remaining share is drawn for it.
 */

export const USAGE_KINDS = [['output', 'Output'], ['input', 'Input'], ['cache_read', 'Cache read'], ['cache_write', 'Cache write']] as const
export const USAGE_WINDOWS = [['w5h', '5 h'], ['w7d', '7 days']] as const

/** 2,038 · 504.8k · 230.2M · 3.21B; not measured when the records did not hold it. */
export function tokens(n: TokenCount | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'not measured'
  if (n < 10_000) return n.toLocaleString('en-US')
  const [d, u] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : [1e3, 'k']
  const v = n / d
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}${u}`
}

export type UsageRow = { window: string; measured: boolean; cells: [string, string][] }
export type UsageView =
  | { state: 'none'; why: string }
  | { state: 'read'; at: string; rows: UsageRow[]; limit: string; account: string | null }

const limitWords = (w: AgentThreadLimitWindow | 'unmeasured' | undefined, label: string) =>
  w && w !== 'unmeasured' && typeof w.used_percent === 'number' ? `${label} ${Math.round(w.used_percent)}% used${w.resets_at ? `, resets ${w.resets_at.slice(5, 16).replace('T', ' ')}` : ''}` : ''

/** read: how the sessions read went; a failed or pending read never reads as "no live session". */
export type ThreadsRead = 'ok' | 'error' | 'loading'

export function usageOf(live: Pick<AgentThread, 'usage' | 'account' | 'limits'> | null | undefined, read: ThreadsRead = 'ok'): UsageView {
  if (!live && read === 'error') return { state: 'none', why: 'Not read: the sessions read failed.' }
  if (!live && read === 'loading') return { state: 'none', why: 'Reading…' }
  if (!live) return { state: 'none', why: 'No live session: nothing to read.' }
  const u = live.usage
  if (!u || u === 'unmeasured') return { state: 'none', why: 'Not measured: the session has not reported its tokens since the platform began keeping them (it reports at a turn end).' }
  const rows = USAGE_WINDOWS.map(([k, label]): UsageRow => {
    const w = u[k] as AgentThreadUsageWindow | 'unmeasured'
    if (w === 'unmeasured' || !w) return { window: label, measured: false, cells: [] }
    return { window: label, measured: true, cells: USAGE_KINDS.map(([kind, name]) => [name, tokens(w[kind])]) }
  })
  const lim = live.limits
  const limit = lim && lim !== 'unmeasured'
    ? [limitWords(lim.w5h, '5 h'), limitWords(lim.w7d, '7 days')].filter(Boolean).join(' · ') || 'Account limit not measured.'
    : 'Account limit not measured: the harness reports no share used.'
  const account = live.account && live.account !== 'unmeasured' ? live.account : null
  return { state: 'read', at: u.at, rows, limit, account }
}
