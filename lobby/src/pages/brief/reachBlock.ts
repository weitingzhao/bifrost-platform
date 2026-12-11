import type { EngineRead } from './engineReads'
import { type Block, type Cell, type McpOverview, type Read, type SessionManifest, muted, notMeasured } from './briefCells'
import { defineBlocks } from './blockRegistry'
import { CT_TIME, isObj } from './briefKit'

/** The registered blocks this module draws (lobby/ui-blocks.json). */
defineBlocks('services-reach')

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
  /** Each environment that runs a commit of the repository, and how far that is behind main. */
  places?: ReachPlace[]
  /** Each commit asked about with at=, in that order: the shared checkouts' own. */
  at?: CheckoutPlace[]
}

/** behind: how many of main's commits it lacks, that many or more when at_least; null with the reason when not known. */
export type ReachPlace = { deliverable: string; commit: string; behind: number | null; at_least?: boolean; oldest?: UnreleasedCommit; reason?: string }
/** before_prod: older than PROD's commit, or not on main; it lacks at least behind. */
export type CheckoutPlace = Omit<ReachPlace, 'deliverable'> & { before_prod?: boolean }
type Behind = { behind: number; atLeast: boolean; oldest?: UnreleasedCommit }

/** How far a deliverable is behind main in one repository, as the platform counts it; a text says why that is not known. */
export function behindAt(deliverable: string, u: Unreleased): Behind | string {
  const p = u.places?.find(x => x.deliverable === deliverable)
  if (p?.behind == null) return p?.reason ?? 'the platform does not say how far it is behind main'
  return { behind: p.behind, atLeast: !!p.at_least, ...(p.oldest ? { oldest: p.oldest } : {}) }
}

/** How far the commit a shared checkout holds is behind main; undefined when the read was not asked about it. */
export const checkoutAt = (head: string, u: Unreleased): CheckoutPlace | undefined => u.at?.find(x => x.commit === head)

/** One host's shared checkouts, by its newest report: the commit each repository is at. */
export type HostCheckouts = { host: string; session: string; at: string; heads: Record<string, string> }

export type Reach = { released: Released; unreleased: Record<string, Read<Unreleased>>; /** Absent in an answer kept from before they were read with it. */ checkouts?: Read<HostCheckouts[]> }

/** The newest report of each host. */
export function hostCheckouts(sessions: readonly SessionManifest[]): HostCheckouts[] {
  const newest = new Map<string, HostCheckouts>()
  for (const s of sessions) {
    if (!s.checkouts || !s.checkouts_at) continue
    const host = s.host || '?'
    const had = newest.get(host)
    if (!had || had.at < s.checkouts_at) newest.set(host, { host, session: s.session, at: s.checkouts_at, heads: s.checkouts })
  }
  return [...newest.values()].sort((a, b) => (a.host < b.host ? -1 : 1))
}

/** The most commits one read is asked about, and what a commit is (api/internal/headrelease askedHeads). */
const ASKED_MAX = 20
const HEAD = /^[0-9a-f]{7,40}$/

export type ReachGet = (read: EngineRead) => Promise<unknown>

/** How many of main's commits are not everywhere they go: in each repository, what its furthest behind place lacks. */
export const owedOf = (r: Reach): { n: number; /** The platform counted no further in some. */ atLeast: boolean } => Object.values(r.unreleased).reduce<{ n: number; atLeast: boolean }>((t, u) => {
  const most = [...(u.ok && !u.data.reason ? u.data.places ?? [] : [])].sort((a, b) => (b.behind ?? 0) - (a.behind ?? 0))[0]
  return { n: t.n + (most?.behind ?? 0), atLeast: t.atLeast || !!most?.at_least }
}, { n: 0, atLeast: false })

/** The environments a reach row is about: STG and PROD, read (no reason) and naming commits. */
const placed = (r: Released['running'][number]) => r.environment !== '' && !r.reason && r.commits != null

/** Reads what each environment runs and where each host's shared checkouts are, then for each repository the commits
 *  main has that PROD lacks and how far those checkouts are behind. */
export async function readReach(get: ReachGet): Promise<Reach> {
  const [body, checkouts] = await Promise.all([
    get({ group: 'delivery', name: 'released', params: {} }),
    get({ group: 'agents', name: 'session-manifests', params: {} }).then(
      (b): Read<HostCheckouts[]> => (isObj(b) && Array.isArray(b.sessions) ? { ok: true, data: hostCheckouts(b.sessions as SessionManifest[]) } : { ok: false, reason: 'session manifests: unexpected answer' }),
      (e: unknown): Read<HostCheckouts[]> => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })),
  ])
  if (!isObj(body) || !Array.isArray(body.running)) throw new Error('what each environment runs: unexpected answer')
  const released = body as Released
  const repos = [...new Set(released.running.filter(placed).flatMap(r => Object.keys(r.commits ?? {})))].sort()
  const lists = await Promise.all(repos.map(async (repo): Promise<[string, Read<Unreleased>]> => {
    try {
      const heads = [...new Set((checkouts.ok ? checkouts.data : []).map(c => c.heads[repo] ?? ''))].filter(h => HEAD.test(h)).slice(0, ASKED_MAX)
      const params: Record<string, string> = { repo, ...(heads.length ? { at: heads.join(',') } : {}) }
      const u = await get({ group: 'delivery', name: 'unreleased', params })
      if (!isObj(u)) throw new Error('unexpected answer')
      return [repo, { ok: true, data: u as Unreleased }]
    } catch (e) {
      return [repo, { ok: false, reason: e instanceof Error ? e.message : String(e) }]
    }
  }))
  return { released, unreleased: Object.fromEntries(lists), checkouts }
}

/** A wait as people say it: minutes under an hour, hours and minutes under two days, else days. */
export function waitText(s: number): string {
  const m = Math.floor(Math.max(0, s) / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d`
}

// Records that do not exist yet for the other kinds of "not reached".
export const REACH_MISSING = {
  sharedCheckout: 'no session has reported its checkouts yet (the heartbeat sends them at session start and when they change)',
  mcpSince: 'no record of when a session\'s MCP server fell behind',
  skillText: 'no session has reported its skills\' version marks yet (the heartbeat sends them at session start and when they change)',
  mainMark: 'main\'s own version mark is not served; behind means a lower mark than the highest any session reported',
} as const

type Row = { cells: Cell[]; wait: number | null; order: number }

export function reachBlock(reach: Read<Reach> | undefined, overview: Read<McpOverview> | undefined, sessions?: Read<SessionManifest[]>): Block {
  const base = {
    id: 'services-reach' as const, title: 'Has what landed on main reached where it goes', columns: ['What', 'Where', 'Behind', 'Waiting'], cols: [undefined, { role: 'text' as const }],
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
        const b = behindAt(r.deliverable, u.data)
        if (typeof b === 'string') { rows.push({ cells: [{ text: repo }, where, notMeasured(b), muted('–')], wait: null, order: 3 }); continue }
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
  const ss = sessions?.ok ? sessions.data : null
  const co = reach?.ok ? reach.data.checkouts : undefined
  const ck = checkoutRows(reach?.ok ? reach.data : null)
  if (ck.rows.length === 0) rows.push({ cells: [{ text: 'Commits on main' }, { text: 'shared checkouts' }, co?.ok ? notMeasured(co.data.length ? 'no read repository is among the checkouts' : REACH_MISSING.sharedCheckout) : muted('not read', co?.reason ?? 'not read'), muted('–')], wait: null, order: 4 })
  rows.push(...ck.rows)
  reached += ck.reached
  places += ck.places
  const s = overview?.ok ? overview.data.sessions : undefined
  if (!overview?.ok) rows.push({ cells: [{ text: 'MCP server code' }, { text: 'sessions' }, muted('not read', overview?.reason ?? 'not read'), muted('–')], wait: null, order: 4 })
  else if (!s) rows.push({ cells: [{ text: 'MCP server code' }, { text: 'sessions' }, notMeasured('the overview names no sessions'), muted('–')], wait: null, order: 4 })
  else {
    const total = (s.current ?? 0) + (s.behind ?? 0) + (s.unknown ?? 0)
    rows.push({ cells: [{ text: 'MCP server code' }, { text: 'sessions', title: 'per session: the services-current block' }, (s.behind ?? 0) > 0 ? { text: `${s.behind} of ${total}`, tone: 'down', title: `${s.unknown ?? 0} unknown` } : muted(`0 of ${total}`), notMeasured(REACH_MISSING.mcpSince)], wait: null, order: (s.behind ?? 0) > 0 ? 1 : 4 })
  }
  const sk = skillRows(ss)
  if (sk.length === 0) rows.push({ cells: [{ text: 'Skill text' }, { text: 'sessions' }, ss ? notMeasured(REACH_MISSING.skillText) : muted('not read'), muted('–')], wait: null, order: 4 })
  rows.push(...sk)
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
      'Rows: what is behind first, the longest wait first; then what is not measured, with the record that is missing; then the checkouts that run main.',
      'Behind: commits on main the place does not run. Waiting: since the oldest of them entered main (its landing, else its commit date).',
    ],
  }
}

/** Each host's shared checkouts against main, a repository at a time, as the platform counts them. A repository no
 *  environment runs is not read and is left out. */
function checkoutRows(reach: Reach | null): { rows: Row[]; reached: number; places: number } {
  const out: Row[] = []
  let reached = 0
  let places = 0
  for (const c of reach?.checkouts?.ok ? reach.checkouts.data : []) {
    for (const [repo, head] of Object.entries(c.heads).sort()) {
      const u = reach!.unreleased[repo]
      if (!u?.ok || u.data.reason || !u.data.main) continue
      places++
      const where = { text: `shared checkout · ${c.host}`, title: `${repo} at ${head} · reported ${CT_TIME.format(new Date(c.at))} CT by ${c.session}` }
      const p = checkoutAt(head, u.data)
      if (p?.behind == null) { out.push({ cells: [{ text: repo }, where, notMeasured(p?.reason ?? `the platform does not say how far ${head} is behind main`), muted('–')], wait: null, order: 3 }); continue }
      if (p.behind === 0) { reached++; out.push({ cells: [{ text: repo }, where, muted('0', 'it runs main'), muted('–')], wait: null, order: 5 }); continue }
      const o = p.oldest
      const wait = o?.entered_main_at ? o.waiting_seconds : null
      const orMore = p.before_prod ? '+' : ''
      out.push({
        cells: [{ text: repo }, where,
          { text: `${p.behind}${p.at_least ? '+' : ''}`, tone: 'down', title: `commits on main this checkout does not have (main ${u.data.main.slice(0, 9)})`, ...(p.before_prod ? { sub: 'older than PROD, or not on main' } : {}) },
          wait != null && o ? { text: `${waitText(wait)}${orMore}`, title: `${p.before_prod ? 'at least as long as ' : 'oldest: '}${o.commit.slice(0, 9)} ${o.title ?? ''}`.trim(), sub: `since ${CT_TIME.format(new Date(o.entered_main_at as string))}${p.before_prod ? ' or earlier' : ''}` } : notMeasured('the oldest commit it lacks has no time it entered main')],
        wait, order: 1,
      })
    }
  }
  return { rows: out, reached, places }
}

const markNumber = (m: string) => Number(/^v(\d+)/.exec(m)?.[1] ?? NaN)

/** Each skill whose sessions report more than one version mark: how many sessions hold a lower mark than the highest
 *  reported. One row for all when every session reports the same marks. */
function skillRows(ss: SessionManifest[] | null): Row[] {
  if (!ss) return []
  const marks = new Map<string, Map<string, string[]>>()
  for (const s of ss) for (const [skill, mark] of Object.entries(s.skill_versions ?? {})) {
    const m = marks.get(skill) ?? new Map<string, string[]>()
    m.set(mark, [...(m.get(mark) ?? []), s.session])
    marks.set(skill, m)
  }
  if (marks.size === 0) return []
  const rows: Row[] = []
  for (const [skill, m] of [...marks].sort()) {
    if (m.size < 2) continue
    const top = Math.max(...[...m.keys()].map(markNumber).filter(n => !Number.isNaN(n)))
    const behind = [...m].filter(([k]) => markNumber(k) < top)
    const n = [...m.values()].reduce((a, v) => a + v.length, 0)
    const k = behind.reduce((a, [, v]) => a + v.length, 0)
    rows.push({ cells: [{ text: `Skill text · ${skill}` }, { text: 'sessions' }, { text: `${k} of ${n}`, tone: 'down', title: [...m].map(([mark, v]) => `${mark}: ${v.length}`).join(' · ') }, notMeasured(REACH_MISSING.mainMark)], wait: null, order: 1 })
  }
  if (rows.length === 0) {
    const n = new Set(ss.filter(s => s.skill_versions && Object.keys(s.skill_versions).length).map(s => s.session)).size
    rows.push({ cells: [{ text: 'Skill text' }, { text: 'sessions' }, muted(`0 of ${n}`, `every reporting session holds the same mark of each of ${marks.size} skills`), muted('–')], wait: null, order: 4 })
  }
  return rows
}
