/*
 * Background jobs (#brief?b=line-background, line=<seat> for one line; line 8-4-cadence): what each session has running
 * in the background, and since when, as the session's own hook reported it.
 *
 * Two sources, declared here (blockSource.ts, Brief spec 3b): the sessions' heartbeats (GET /api/v1/agent/threads,
 * background) and the map's workforce, which says whose sessions they are. Only a seat's newest session is read: an
 * older one's list is what was running before the session was reopened. A session that never reported (background
 * null) is said apart from one with nothing running, and a line none of whose sessions reported is unmeasured, never 0
 * (LAW-8). The report comes at the end of a turn, so each row says how old it is.
 */

import { addressOfRead } from './engineReads'
import { type AliveMap, type AliveMember, WORKFORCE_PATH, aliveMapOf } from './aliveBlocks'
import { blockModule, noReadings } from './blockModule'
import { BLOCK_NAME, defineBlocks } from './blockRegistry'
import { blockSource } from './blockSource'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { agoText } from './lineBlocks'
import { answerRows } from './sourceBlock'

export const LINE_BACKGROUND_BLOCKS = defineBlocks('line-background')
export type LineBackgroundId = (typeof LINE_BACKGROUND_BLOCKS)[number]

/** One session's row of GET /api/v1/agent/threads, the parts this block reads. */
export type BackgroundThread = {
  thread: string
  vendor: string
  /** null or absent: the session never reported a list. */
  background?: { tasks: { id: string; description?: string; started_at?: string }[]; more?: number; reported_at?: string } | null
}

/** The answer checked: the list of sessions, or it throws. */
export function backgroundThreadsOf(body: unknown): BackgroundThread[] {
  const o = body as { threads?: unknown; data?: { threads?: unknown } } | null
  const list = answerRows(o?.threads ?? o?.data?.threads ?? body, 'Background jobs')
  for (const r of list) {
    if (typeof r.thread !== 'string' || typeof r.vendor !== 'string') throw new Error('Background jobs: unexpected answer: a row names no session')
    const b = r.background as { tasks?: unknown } | null | undefined
    if (b != null && !Array.isArray(b.tasks)) throw new Error('Background jobs: unexpected answer: a background without tasks')
  }
  return list as unknown as BackgroundThread[]
}

export const LINE_BACKGROUND_SOURCE = blockSource<BackgroundThread[]>({
  name: 'line-background', label: 'background jobs', engine: { group: 'agents', name: 'threads', params: {} },
  parse: backgroundThreadsOf, page: { staleTime: 30_000, retry: false },
})
export const LINE_BACKGROUND_SEATS = blockSource<AliveMap>({
  name: 'line-background-seats', label: 'workforce', engine: { group: 'catalog', name: 'workforce', params: {} },
  parse: aliveMapOf, page: { staleTime: 60_000, retry: false },
})

const bare = (t: string) => t.replace(/^thread:/, '')

/** A seat (or a side session it opened) with the list its newest session reported; background null when it never did. */
export type BackgroundSession = { name: string; of: string | null; background: NonNullable<BackgroundThread['background']> | null }

/** The sessions of one line (its seat and the side sessions it opened), or of every member; those with jobs first. */
export function sessionsOf(threads: readonly BackgroundThread[], map: AliveMap, line: string | null): BackgroundSession[] {
  const seen = new Map<string, AliveMember>()
  for (const d of map.domains) for (const m of d.members ?? []) if (!seen.has(m.seat)) seen.set(m.seat, m)
  const all = [...seen.values()]
  const own = line ? seen.get(line)?.thread : undefined
  const openedByLine = (m: AliveMember) => m.invited_by != null && (m.invited_by === line || (own != null && bare(m.invited_by) === bare(own)))
  const byKey = new Map(threads.map(t => [`${t.vendor} ${t.thread}`, t]))
  // One session may sit several seats: it is one row, named by every seat of these it sits, and its jobs count once.
  const bySession = new Map<string, BackgroundSession>()
  for (const m of all.filter(x => !line || x.seat === line || openedByLine(x))) {
    const s = m.sessions?.[0]
    if (!s) continue
    const key = `${s.vendor} ${s.thread}`
    const title = m.thread_title || m.display_name || m.seat
    const name = m.seat === line || !bare(m.seat).startsWith('local_') ? m.seat : title
    const seen = bySession.get(key)
    if (seen) seen.name = `${seen.name}, ${name}`
    else bySession.set(key, { name, of: m.invited_by ?? null, background: byKey.get(key)?.background ?? null })
  }
  return [...bySession.values()].sort((a, b) => jobsIn(b) - jobsIn(a))
}

const jobsIn = (s: BackgroundSession) => (s.background ? s.background.tasks.length + (s.background.more ?? 0) : 0)

function readOf(src: BriefSources): { ok: true; threads: BackgroundThread[]; map: AliveMap } | { ok: false; reason: string } {
  const t = LINE_BACKGROUND_SOURCE.of(src)
  const m = LINE_BACKGROUND_SEATS.of(src)
  return !t.ok ? t : !m.ok ? m : { ok: true, threads: t.data, map: m.data }
}

const since = (at: string | undefined, now: number): Cell => (at ? { text: agoText(at, now), title: at } : muted('–', 'the session did not say when it started'))

export function lineBackgroundBlock(id: LineBackgroundId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const line = spec.line ?? null
  const title = BLOCK_NAME.get(id) ?? id
  const href = `#brief?b=${id}${line ? `&line=${encodeURIComponent(line)}` : ''}`
  const base = {
    id, title, columns: ['Session', 'Job', 'Running for', 'As of'],
    cols: [{ width: '24%', role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }, undefined, undefined],
    source: `the sessions' heartbeats (GET ${addressOfRead(LINE_BACKGROUND_SOURCE)}, background) and the map's workforce (GET ${WORKFORCE_PATH})`,
    wholeInText: true as const,
    rules: ['A job is what the session itself last said it left running: its own words for it, never the command. As of: how long ago the session said so, at the end of a turn; a session closed since then may have stopped it.'],
  }
  const face = { id, name: title, scope: line ?? 'every line', at: new Date(now).toISOString(), every: '60 s', href, source: 'system' as const, size: 's' as const, chart: null, exceptions: [] }
  const unmeasured = (say: string): CardSummary => ({ ...face, main: { value: '–', unit: 'jobs' }, say, state: 'unmeasured' })
  const r = readOf(src)
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `background jobs not read: ${text}`, ...(raw ? { details: [raw] } : {}), card: unmeasured(`${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`) }
  }
  const sessions = sessionsOf(r.threads, r.map, line)
  const told = sessions.filter(s => s.background)
  const silent = sessions.length - told.length
  const notes = silent ? [`${silent} of ${sessions.length} session${sessions.length === 1 ? '' : 's'} never reported: what they run is not known.`] : []
  if (!told.length) {
    const why = !sessions.length ? (line ? `no session of ${line} in the roster` : 'no session in the roster') : sessions.length === 1 ? 'its session has not reported yet' : `none of ${sessions.length} sessions has reported yet`
    return { ...base, rows: [], empty: why, card: unmeasured(why) }
  }
  const rows = told.flatMap((s): Cell[][] => {
    const at = s.background!.reported_at
    const reported: Cell = at ? { text: `${agoText(at, now)} ago`, title: at } : muted('–', 'not served')
    const jobs = s.background!.tasks.map((t): Cell[] => [{ text: s.name }, t.description ? { text: t.description, title: t.id } : { ...muted('no description'), title: t.id }, since(t.started_at, now), reported])
    const more = s.background!.more ? [[{ text: s.name }, muted(`+${s.background!.more} older`), muted('–'), reported]] : []
    return [...jobs, ...more]
  })
  const total = told.reduce((n, s) => n + jobsIn(s), 0)
  const busy = told.filter(s => jobsIn(s) > 0).length
  const oldest = told.flatMap(s => s.background!.tasks).filter(t => t.started_at).sort((a, b) => Date.parse(a.started_at!) - Date.parse(b.started_at!))[0]
  const say = total ? `in ${busy} session${busy === 1 ? '' : 's'}${oldest ? ` · longest ${agoText(oldest.started_at!, now)}: ${oldest.description || 'no description'}` : ''}` : 'nothing running in the background'
  return {
    ...base, rows, lead: `${total} job${total === 1 ? '' : 's'} ${say}`, ...(total ? {} : { lead: say, empty: say }), ...(notes.length ? { notes } : {}),
    card: { ...face, main: { value: String(total), unit: total === 1 ? 'job' : 'jobs' }, say: silent ? `${say} · ${silent} not reported` : say, state: 'clear' },
  }
}

/** What runs in the background of each line's sessions (Brief spec 3b). */
export const LINE_BACKGROUND = blockModule({ ids: LINE_BACKGROUND_BLOCKS, readings: noReadings(LINE_BACKGROUND_BLOCKS), build: lineBackgroundBlock, card: true, sources: [LINE_BACKGROUND_SOURCE, LINE_BACKGROUND_SEATS] })
