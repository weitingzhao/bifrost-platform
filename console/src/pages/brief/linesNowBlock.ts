/*
 * What each session is doing now (#brief?b=lines-now): every side session heard in the last day at one station (a
 * letter unread, quiet, working, waiting on another, waiting on the Owner). Working is a turn going on as the
 * session's own hooks report it (GET /api/v1/agent/threads, status in_turn): the team read's working only says it
 * stirred within 20 minutes. The rest is the team read's (GET /api/v1/agentrt/team-idle?all=1), named and with its
 * ledger item from the map (GET /api/v1/catalog/workforce), which lists no seat the roster has ended. Nothing is
 * judged again here: stopped is the read's own word (its oldest letter past the watch's line, no sign of life since).
 */

import { type AliveMap, WORKFORCE_PATH, aliveMapOf } from './aliveBlocks'
import type { Block, BriefSources } from './briefCells'
import { BLOCK_NAME, defineBlocks } from './blockRegistry'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import type { BriefSpec } from './briefSpec'
import type { CardSummary, KindFace } from './cards/cardTypes'
import { ALL_IDLE_PATH, type TeamIdleRead, allIdleOf, idleView, threadLead } from './teamIdle'
import { waitText } from './reachBlock'

export const LINES_NOW_BLOCKS = defineBlocks('lines-now')

const page = { staleTime: 15_000, retry: false, poll: true } as const
export const LINES_NOW_TEAM = blockSource<TeamIdleRead>({ name: 'lines-now-team', label: 'side sessions', path: ALL_IDLE_PATH, engine: { group: 'agents', name: 'team-idle', params: { all: '1' } }, page, parse: allIdleOf })
export const LINES_NOW_MAP = blockSource<AliveMap>({ name: 'lines-now-map', label: 'workforce', path: WORKFORCE_PATH, engine: { group: 'catalog', name: 'workforce', params: {} }, page, parse: aliveMapOf })
type Session = { vendor: string; thread: string; status: string; at: string }
const sessionsOf = (body: unknown): Session[] => {
  const list = (body as { threads?: unknown } | null)?.threads
  if (!Array.isArray(list)) throw new Error('sessions: unexpected answer')
  return list as Session[]
}
export const LINES_NOW_SESSIONS = blockSource<Session[]>({ name: 'lines-now-sessions', label: 'sessions', path: '/api/v1/agent/threads', engine: { group: 'agents', name: 'threads', params: {} }, page, parse: sessionsOf })

/** A ledger item last written longer ago than this says nothing about now. */
const DOING_FRESH_MS = 86_400_000

export const LINE_STATIONS = ['Unread', 'Quiet', 'Working', 'Waiting', 'You']
type Run = Extract<KindFace, { kind: 'stations' }>['runs'][number] 
export type LinesNow = { at: string; runs: Run[]; idle: (string | null)[]; why: string | null }

const bare = (t: string) => t.replace(/^thread:/, '')
const RANK = { stopped: 0, moving: 1, waiting: 2 }

export function linesNow(src: BriefSources, now = Date.now()): LinesNow {
  const team = LINES_NOW_TEAM.of(src)
  const map = LINES_NOW_MAP.of(src)
  const heard = LINES_NOW_SESSIONS.of(src)
  const members = map.ok ? map.data.domains.flatMap(d => d.members ?? []).filter(m => m.thread) : []
  // The map lists every member; thread_title is the name its session carries in the sidebar.
  const names = Object.fromEntries(members.flatMap(m => { const n = [m.title, m.seat].find(x => x && !/local_[0-9a-f]{8}/.test(x)); return n ? [[bare(m.thread!), n]] : [] }))
  const at = (team.ok && team.data.read_at) || new Date(now).toISOString()
  // Null until both reads answer; a map not read is not a roster with nobody on it.
  const known = map.ok ? new Set(members.map(m => bare(m.thread!))) : null
  const doing = new Map(members.flatMap(m => {
    const wrote = Date.parse(m.doing?.updated_at ?? '')
    return m.doing?.title && Date.parse(at) - wrote < DOING_FRESH_MS ? [[bare(m.thread!), `${waitText(Math.max(60, (Date.parse(at) - wrote) / 1000))} ago: ${m.doing.title}`] as const] : []
  }))
  const status = new Map<string, string>()
  if (heard.ok) {
    const by = new Map(heard.data.map(x => [`${x.vendor}:${x.thread}`, x.status]))
    for (const m of members) {
      const all = (m.sessions ?? []).map(x => by.get(`${x.vendor}:${x.thread}`)).filter(Boolean) as string[]
      const top = ['in_turn', 'waiting_owner', 'silent'].find(x => all.includes(x)) ?? all[0]
      if (top) status.set(bare(m.thread!), top)
    }
  }
  if (!heard.ok) return { at, runs: [], idle: [], why: `sessions not read: ${heard.reason}` }
  const v = idleView(team, null, names)
  const unheard = team.ok ? (team.data.unheard ?? []).filter(u => !u.busy && (!known || known.has(bare(u.thread)))) : []
  const dead = new Set(unheard.map(u => bare(u.thread)))
  const runs: Run[] = unheard.map(u => ({ id: `mail-${u.thread}`, text: threadLead(u.thread, names[bare(u.thread)] ?? null), title: `${u.unread} letters unread, no sign of life since the oldest`, station: 0, seconds: u.waiting_minutes * 60, state: 'stopped', note: doing.get(bare(u.thread)) }))
  const idle: (string | null)[] = []
  for (const r of v.rows) {
    if (dead.has(r.thread) || (known && !known.has(r.thread))) continue
    const st = status.get(r.thread)
    const on = st === 'in_turn' || st === 'silent'
    const quiet = r.lastBeat ? Math.max(0, Math.floor((Date.parse(at) - Date.parse(r.lastBeat)) / 1000)) : null
    if (!on && st !== 'waiting_owner' && (r.kind === 'queue_empty' || (r.kind === 'working' && !r.openTasks))) { idle.push(r.name); continue }
    const station = on ? 2 : st === 'waiting_owner' || r.kind === 'waiting_owner_card' ? 4 : r.kind === 'unread_task' ? 0 : r.kind === 'quiet_on_task' || r.kind === 'working' ? 1 : 3
    const label = st === 'silent' ? 'In a turn, not heard from' : on ? 'Working' : r.kind === 'working' ? `Its turn ended, ${r.openTasks} task${r.openTasks === 1 ? '' : 's'} open` : r.label
    runs.push({ id: r.thread, text: threadLead(r.thread, r.name), title: `${label}${r.waitsOn ? `: ${r.waitsOn}` : ''}${doing.get(r.thread) ? `; ${doing.get(r.thread)}` : ''}`, station, seconds: st === 'in_turn' ? null : quiet, state: st === 'silent' ? 'stopped' : on ? 'moving' : 'waiting', note: doing.get(r.thread) })
  }
  // The Lead and the opener of the rest sit under nobody's team: working all the same.
  const listed = new Set(runs.map(r => bare(r.id.replace(/^mail-/, ''))))
  for (const [t, st] of status) if (st === 'in_turn' && !listed.has(t)) runs.push({ id: t, text: threadLead(t, names[t] ?? null), title: 'Working', station: 2, seconds: null, state: 'moving', note: doing.get(t) })
  runs.sort((a, b) => RANK[a.state] - RANK[b.state] || (b.seconds ?? 0) - (a.seconds ?? 0) || a.text.localeCompare(b.text))
  return { at, runs, idle, why: runs.length ? null : v.reason }
}

export function linesNowBlock(id: (typeof LINES_NOW_BLOCKS)[number], _spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const m = linesNow(src, now)
  const name = BLOCK_NAME.get(id) ?? id
  const n = (s: Run['state']) => m.runs.filter(r => r.state === s).length
  const unread = m.why != null
  const stopped = n('stopped')
  const say = unread ? m.why! : `${n('moving')} working, ${n('waiting')} quiet or waiting, ${stopped} not answering, ${m.idle.length} free`
  const card: CardSummary = {
    id, name, tab: 'Lines', scope: 'every session', at: m.at, every: '30 s', href: `#brief?b=${id}`, source: 'system', size: 'm', fit: true, exceptions: [], chart: null,
    main: unread ? { value: '–', unit: '' } : { value: String(n('moving')), unit: 'working' },
    say, state: unread ? 'unmeasured' : stopped ? 'watch' : 'clear',
    ...(unread ? {} : {
      face: { kind: 'stations', at: m.at, stations: LINE_STATIONS, runs: m.runs, words: { moving: 'working', waiting: 'quiet or waiting', stopped: 'not answering' }, none: 'No session is working' },
      cast: [{ label: 'Who is free', value: m.idle.length ? String(m.idle.length) : 'none', ...(m.idle.length ? { aside: m.idle.some(Boolean) ? m.idle.filter(Boolean).slice(0, 3).join(', ') : 'none of them a line', title: m.idle.map(x => x ?? 'unnamed').join(', ') } : {}) }],
    }),
  }
  return {
    id: id as Block['id'], title: name, columns: ['Session', 'Where', 'For', 'On'], cols: [{ role: 'text' as const }, { role: 'text' as const }, {}, { role: 'text' as const, wrap: 'word' as const }], card, wholeInText: true,
    source: `the side sessions heard in the last day (GET ${ALL_IDLE_PATH}), which are in a turn (GET /api/v1/agent/threads), their names and ledger items from the map (${WORKFORCE_PATH})`,
    rows: m.runs.map(r => [{ text: r.text, title: r.title }, { text: LINE_STATIONS[r.station]! }, { text: r.seconds == null ? '–' : waitText(r.seconds) }, { text: r.note ?? '–' }]),
    empty: m.why ?? 'no session is working', lead: say,
  }
}

/** What each session is doing now (Brief spec 3b): its block, and the sources it reads. */
export const LINES_NOW = blockModule({ ids: LINES_NOW_BLOCKS, readings: noReadings(LINES_NOW_BLOCKS), build: (id, spec, src) => linesNowBlock(id, spec, src), card: true, sources: [LINES_NOW_TEAM, LINES_NOW_MAP, LINES_NOW_SESSIONS] })
