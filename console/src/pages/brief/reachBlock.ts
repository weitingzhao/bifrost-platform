import { type Block, type Cell, type McpOverview, type Read, muted, notMeasured } from './briefCells'

/*
 * services-reach: what landed on main and has not reached where it goes, one row per place that is behind, with how
 * many commits and how long the oldest of them has waited. Every number comes from a platform read (what each
 * environment runs, the commits main has that PROD lacks, the MCP overview); a kind of "not reached" no record
 * measures is a row that says not measured and names the record that is missing.
 */

/** GET /api/v1/delivery/released: what each environment runs. */
export type Released = {
  as_of?: string
  running: { deliverable: string; environment: string; pipeline?: string; commits?: Record<string, string>; since?: string; reason?: string; note?: string }[]
}

export type UnreleasedCommit = { commit: string; title?: string; entered_main_at?: string; entered_main_source?: string; waiting_seconds: number }

/** GET /api/v1/delivery/unreleased?repo=: the commits main has that the PROD furthest behind lacks, newest first. */
export type Unreleased = {
  repo: string
  as_of?: string
  main?: string
  prod?: { deliverable: string; commit: string }
  count?: number
  complete?: boolean
  commits?: UnreleasedCommit[]
  oldest?: UnreleasedCommit
  reason?: string
}

export type Reach = { released: Released; unreleased: Record<string, Read<Unreleased>> }

/** A read of one platform answer: the engine's group read on the page, the platform path in get_brief. */
export type ReachGet = (read: 'released' | 'unreleased', params: Record<string, string>, path: string) => Promise<unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The environments a reach row is about: STG and PROD, read (no reason) and naming commits. */
const placed = (r: Released['running'][number]) => r.environment !== '' && !r.reason && r.commits != null

/** Reads what each environment runs, then for each repository they run the commits main has that PROD lacks. */
export async function readReach(get: ReachGet): Promise<Reach> {
  const body = await get('released', {}, '/api/v1/delivery/released')
  if (!isObj(body) || !Array.isArray(body.running)) throw new Error('what each environment runs: unexpected answer')
  const released = body as Released
  const repos = [...new Set(released.running.filter(placed).flatMap(r => Object.keys(r.commits ?? {})))].sort()
  const lists = await Promise.all(repos.map(async (repo): Promise<[string, Read<Unreleased>]> => {
    try {
      const u = await get('unreleased', { repo }, `/api/v1/delivery/unreleased?${new URLSearchParams({ repo })}`)
      if (!isObj(u)) throw new Error('unexpected answer')
      return [repo, { ok: true, data: u as Unreleased }]
    } catch (e) {
      return [repo, { ok: false, reason: e instanceof Error ? e.message : String(e) }]
    }
  }))
  return { released, unreleased: Object.fromEntries(lists) }
}

/** A wait as people say it: minutes under an hour, hours and minutes under two days, else days. */
export function waitText(s: number): string {
  const m = Math.floor(Math.max(0, s) / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d`
}

/** How far one environment's commit of a repository is behind main, from main's commits that PROD lacks (newest
 *  first). The commits newer than its own on that list are the ones it lacks; at PROD's own commit it lacks them all.
 *  null when its commit is neither main, on the list, nor PROD's (it is older, or not on main). */
export function behindOf(commit: string, u: Unreleased): { behind: number; atLeast: boolean; oldest?: UnreleasedCommit } | null {
  if (u.main && commit === u.main) return { behind: 0, atLeast: false }
  const list = u.commits ?? []
  const i = list.findIndex(c => c.commit === commit)
  if (i >= 0) return { behind: i, atLeast: false, ...(i > 0 ? { oldest: list[i - 1] } : {}) }
  if (u.prod && commit === u.prod.commit) return { behind: u.count ?? list.length, atLeast: u.complete === false, ...(u.oldest ? { oldest: u.oldest } : {}) }
  return null
}

const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

// Records that do not exist yet for the other kinds of "not reached".
export const REACH_MISSING = {
  sharedCheckout: 'no record of the shared checkouts\' heads: nothing on this machine reports what /Desktop/stocks/<repo> has checked out',
  mcpSince: 'no record of when a session\'s MCP server fell behind',
  skillText: 'sessions report which skills they have, not the version mark of the text they loaded',
} as const

type Row = { cells: Cell[]; wait: number | null; order: number }

export function reachBlock(reach: Read<Reach> | undefined, overview: Read<McpOverview> | undefined): Block {
  const base = {
    id: 'services-reach' as const, title: 'Has what landed on main reached where it goes', columns: ['What', 'Where', 'Behind', 'Waiting'],
    source: 'what each environment runs (GET /api/v1/delivery/released) · the commits main has that PROD lacks, with when each entered main (GET /api/v1/delivery/unreleased) · MCP overview (GET /api/v1/mcp/overview)',
  }
  const rows: Row[] = []
  let reached = 0
  let places = 0
  if (!reach?.ok) {
    rows.push({ cells: [{ text: 'Commits on main' }, { text: 'STG, PROD' }, muted('not read', reach?.reason ?? 'not read'), muted('–')], wait: null, order: 2 })
  } else {
    const { released, unreleased } = reach.data
    for (const r of released.running) {
      if (!placed(r)) {
        rows.push({ cells: [{ text: r.deliverable }, { text: r.environment || '–' }, notMeasured(r.reason ?? 'what it runs names no commit'), muted('–')], wait: null, order: 3 })
        continue
      }
      for (const [repo, commit] of Object.entries(r.commits ?? {}).sort()) {
        places++
        const u = unreleased[repo]
        const where = { text: r.deliverable, title: `${r.pipeline ?? ''} runs ${commit.slice(0, 9)}${r.since ? ` since ${CT_TIME.format(new Date(r.since))} CT` : ''}` }
        if (!u?.ok) { rows.push({ cells: [{ text: repo }, where, muted('not read', u?.reason ?? 'not read'), muted('–')], wait: null, order: 2 }); continue }
        if (u.data.reason) { rows.push({ cells: [{ text: repo }, where, notMeasured(u.data.reason), muted('–')], wait: null, order: 3 }); continue }
        const b = behindOf(commit, u.data)
        if (b == null) { rows.push({ cells: [{ text: repo }, where, notMeasured(`its commit ${commit.slice(0, 9)} is not on the list of main's commits PROD lacks`), muted('–')], wait: null, order: 3 }); continue }
        if (b.behind === 0) { reached++; continue }
        const o = b.oldest
        const wait = o && o.entered_main_at ? o.waiting_seconds : null
        rows.push({
          cells: [
            { text: repo },
            where,
            { text: `${b.behind}${b.atLeast ? '+' : ''}`, tone: 'down', title: `commits on main ${r.deliverable} does not run${u.data.main ? ` (main ${u.data.main.slice(0, 9)})` : ''}` },
            wait != null && o
              ? { text: waitText(wait), title: `oldest: ${o.commit.slice(0, 9)} ${o.title ?? ''}`.trim(), sub: `since ${CT_TIME.format(new Date(o.entered_main_at as string))}${o.entered_main_source === 'committed' ? ' (commit date)' : ''}` }
              : notMeasured('the oldest commit it lacks has no time it entered main'),
          ],
          wait, order: 1,
        })
      }
    }
  }
  rows.push({ cells: [{ text: 'Commits on main' }, { text: 'shared checkouts' }, notMeasured(REACH_MISSING.sharedCheckout), notMeasured(REACH_MISSING.sharedCheckout)], wait: null, order: 4 })
  const s = overview?.ok ? overview.data.sessions : undefined
  if (!overview?.ok) rows.push({ cells: [{ text: 'MCP server code' }, { text: 'sessions' }, muted('not read', overview?.reason ?? 'not read'), muted('–')], wait: null, order: 4 })
  else if (!s) rows.push({ cells: [{ text: 'MCP server code' }, { text: 'sessions' }, notMeasured('the overview names no sessions'), muted('–')], wait: null, order: 4 })
  else {
    const total = (s.current ?? 0) + (s.behind ?? 0) + (s.unknown ?? 0)
    rows.push({ cells: [{ text: 'MCP server code' }, { text: 'sessions', title: 'per session: the services-current block' }, (s.behind ?? 0) > 0 ? { text: `${s.behind} of ${total}`, tone: 'down', title: `${s.unknown ?? 0} unknown` } : muted(`0 of ${total}`), notMeasured(REACH_MISSING.mcpSince)], wait: null, order: (s.behind ?? 0) > 0 ? 1 : 4 })
  }
  rows.push({ cells: [{ text: 'Skill text' }, { text: 'sessions' }, notMeasured(REACH_MISSING.skillText), notMeasured(REACH_MISSING.skillText)], wait: null, order: 4 })
  rows.sort((a, b) => a.order - b.order || (b.wait ?? -1) - (a.wait ?? -1))
  const behind = rows.filter(r => r.order === 1)
  const longest = behind.find(r => r.wait != null)
  const lead = !reach?.ok
    ? undefined
    : behind.length === 0
      ? `Of ${places} places that run a repository's commit, all ${reached} read run main.`
      : `${behind.length} behind main, ${reached} of ${places} places run main${longest ? ` · waiting longest: ${longest.cells[0].text} on ${longest.cells[1].text}, ${longest.cells[3].text}` : ''}`
  return {
    ...base,
    rows: rows.map(r => r.cells),
    ...(lead ? { lead } : {}),
    notes: [
      'Rows: what is behind first, the longest wait first; then what is not measured, with the record that is missing.',
      'Behind: commits on main the place does not run. Waiting: since the oldest of them entered main (its landing, else its commit date).',
    ],
  }
}
