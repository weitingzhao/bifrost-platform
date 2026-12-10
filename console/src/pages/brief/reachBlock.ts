import { type Block, type Cell, type McpOverview, type Read, type SessionManifest, muted, notMeasured } from './briefCells'
import { defineBlocks } from './blockRegistry'
import { CT_TIME, isObj } from './briefKit'

/** The registered blocks this module draws (console/ui-blocks.json). */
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
}

/** behind: how many of main's commits it lacks, that many or more when at_least; null with the reason when not known. */
export type ReachPlace = { deliverable: string; commit: string; behind: number | null; at_least?: boolean; oldest?: UnreleasedCommit; reason?: string }
type Behind = { behind: number; atLeast: boolean; oldest?: UnreleasedCommit }

/** How far a deliverable is behind main in one repository, as the platform counts it; a text says why that is not known. */
export function behindAt(deliverable: string, u: Unreleased): Behind | string {
  const p = u.places?.find(x => x.deliverable === deliverable)
  if (p?.behind == null) return p?.reason ?? 'the platform does not say how far it is behind main'
  return { behind: p.behind, atLeast: !!p.at_least, ...(p.oldest ? { oldest: p.oldest } : {}) }
}

export type Reach = { released: Released; unreleased: Record<string, Read<Unreleased>> }

/** A read of one platform answer: the engine's group read on the page, the platform path in get_brief. */
export type ReachGet = (read: 'released' | 'unreleased', params: Record<string, string>, path: string) => Promise<unknown>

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

/** How far a checkout's commit of a repository is behind main, from main's commits that PROD lacks (newest first). The commits newer than its own on that list are the ones it lacks; at PROD's own commit it lacks them all.
 *  null when its commit is neither main, on the list, nor PROD's (it is older, or not on main). */
function behindOf(commit: string, u: Unreleased): Behind | null {
  if (u.main && commit === u.main) return { behind: 0, atLeast: false }
  const list = u.commits ?? []
  const i = list.findIndex(c => c.commit === commit)
  if (i >= 0) return { behind: i, atLeast: false, ...(i > 0 ? { oldest: list[i - 1] } : {}) }
  if (u.prod && commit === u.prod.commit) return { behind: u.count ?? list.length, atLeast: u.complete === false, ...(u.oldest ? { oldest: u.oldest } : {}) }
  return null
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
  const ck = checkoutRows(ss, reach?.ok ? reach.data.unreleased : null)
  if (ck.rows.length === 0) rows.push({ cells: [{ text: 'Commits on main' }, { text: 'shared checkouts' }, ss ? notMeasured(REACH_MISSING.sharedCheckout) : muted('not read', sessions && !sessions.ok ? sessions.reason : 'not read'), muted('–')], wait: null, order: 4 })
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

/** Each host's shared checkouts against main: the newest report per host, a repository at a time, counted on main's
 *  list of commits PROD lacks (the same list the environments are counted on). A repository no environment runs is
 *  not on that list and is left out. */
function checkoutRows(ss: SessionManifest[] | null, lists: Record<string, Read<Unreleased>> | null): { rows: Row[]; reached: number; places: number } {
  const out: Row[] = []
  let reached = 0
  let places = 0
  if (!ss || !lists) return { rows: out, reached, places }
  const newest = new Map<string, SessionManifest>()
  for (const s of ss) {
    if (!s.checkouts || !s.checkouts_at) continue
    const host = s.host || '?'
    const had = newest.get(host)
    if (!had || (had.checkouts_at ?? '') < s.checkouts_at) newest.set(host, s)
  }
  for (const [host, s] of [...newest].sort()) {
    for (const [repo, head] of Object.entries(s.checkouts ?? {}).sort()) {
      const u = lists[repo]
      if (!u?.ok || u.data.reason || !u.data.main) continue
      places++
      const where = { text: `shared checkout · ${host}`, title: `${repo} at ${head} · reported ${CT_TIME.format(new Date(s.checkouts_at as string))} CT by ${s.session}` }
      const full = (u.data.commits ?? []).find(c => c.commit.startsWith(head))?.commit ?? (u.data.main.startsWith(head) ? u.data.main : u.data.prod?.commit.startsWith(head) ? u.data.prod.commit : null)
      const b = full ? behindOf(full, u.data) : null
      if (!b) {
        // Not on the list of what PROD lacks, nor PROD or main: older than PROD (it lacks PROD's commit and all after
        // it, so at least that many), or a commit that is not on main. 12-04 PROD: these read "not measured" though
        // the checkout was plainly behind.
        const p = u.data.prod ? behindOf(u.data.prod.commit, u.data) : null
        if (!p) { out.push({ cells: [{ text: repo }, where, notMeasured(`its HEAD ${head} is not on the list of main's commits PROD lacks, and PROD's commit is not read`), muted('–')], wait: null, order: 3 }); continue }
        const o = p.oldest
        const wait = o?.entered_main_at ? o.waiting_seconds : null
        out.push({
          cells: [{ text: repo }, where, { text: `${p.behind + 1}+`, sub: 'older than PROD, or not on main', tone: 'down', title: `its HEAD ${head} is not among the commits main has after PROD's ${u.data.prod!.commit.slice(0, 9)}: it lacks PROD's commit and the ${p.behind} after it, and whatever came before` },
            wait != null && o ? { text: `${waitText(wait)}+`, title: `at least as long as PROD's oldest missing commit: ${o.commit.slice(0, 9)} ${o.title ?? ''}`.trim(), sub: `since ${CT_TIME.format(new Date(o.entered_main_at as string))} or earlier` } : notMeasured('the oldest commit it lacks has no time it entered main')],
          wait, order: 1,
        })
        continue
      }
      if (b.behind === 0) { reached++; out.push({ cells: [{ text: repo }, where, muted('0', 'it runs main'), muted('–')], wait: null, order: 5 }); continue }
      const o = b.oldest
      const wait = o?.entered_main_at ? o.waiting_seconds : null
      out.push({
        cells: [{ text: repo }, where, { text: `${b.behind}${b.atLeast ? '+' : ''}`, tone: 'down', title: `commits on main this checkout does not have (main ${u.data.main.slice(0, 9)})` },
          wait != null && o ? { text: waitText(wait), title: `oldest: ${o.commit.slice(0, 9)} ${o.title ?? ''}`.trim(), sub: `since ${CT_TIME.format(new Date(o.entered_main_at as string))}` } : notMeasured('the oldest commit it lacks has no time it entered main')],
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
