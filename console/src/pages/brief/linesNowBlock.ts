/*
 * What each session is doing now (#brief?b=lines-now): every side session heard in the last day at one station (a
 * letter unread, quiet, working, waiting on another, waiting on the Owner), as the team read says (GET
 * /api/v1/agentrt/team-idle?all=1), named and with its ledger item from the map (GET /api/v1/catalog/workforce).
 * Nothing is judged again here: stopped is the read's own word (its oldest letter past the watch's line with no sign
 * of life since).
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

export const LINE_STATIONS = ['Unread', 'Quiet', 'Working', 'Waiting', 'You']
type Run = Extract<KindFace, { kind: 'stations' }>['runs'][number] 
export type LinesNow = { at: string; runs: Run[]; idle: (string | null)[]; why: string | null }

const bare = (t: string) => t.replace(/^thread:/, '')
const RANK = { stopped: 0, moving: 1, waiting: 2 }

export function linesNow(src: BriefSources, now = Date.now()): LinesNow {
  const team = LINES_NOW_TEAM.of(src)
  const map = LINES_NOW_MAP.of(src)
  const members = map.ok ? map.data.domains.flatMap(d => d.members ?? []).filter(m => m.thread) : []
  // The map lists every member; thread_title is the name its session carries in the sidebar.
  const names = Object.fromEntries(members.flatMap(m => { const n = [m.title, m.seat].find(x => x && !/local_[0-9a-f]{8}/.test(x)); return n ? [[bare(m.thread!), n]] : [] }))
  const doing = new Map(members.flatMap(m => (m.doing?.title ? [[bare(m.thread!), m.doing.title] as const] : [])))
  const v = idleView(team, null, names)
  const at = (team.ok && team.data.read_at) || new Date(now).toISOString()
  const unheard = team.ok ? (team.data.unheard ?? []).filter(u => !u.busy) : []
  const dead = new Set(unheard.map(u => bare(u.thread)))
  const runs: Run[] = unheard.map(u => ({ id: `mail-${u.thread}`, text: threadLead(u.thread, names[bare(u.thread)] ?? null), title: `${u.unread} letters unread, no sign of life since the oldest`, station: 0, seconds: u.waiting_minutes * 60, state: 'stopped', note: doing.get(bare(u.thread)) }))
  for (const r of v.rows) {
    if (r.kind === 'queue_empty' || dead.has(r.thread)) continue
    const station = r.kind === 'unread_task' ? 0 : r.kind === 'quiet_on_task' ? 1 : r.kind === 'working' ? 2 : r.kind === 'waiting_owner_card' ? 4 : 3
    runs.push({ id: r.thread, text: threadLead(r.thread, r.name), title: `${r.label}${r.waitsOn ? `: ${r.waitsOn}` : ''}${doing.get(r.thread) ? `; ${doing.get(r.thread)}` : ''}`, station, seconds: r.kind === 'working' || r.quietMinutes == null ? null : r.quietMinutes * 60, state: r.kind === 'working' ? 'moving' : 'waiting', note: doing.get(r.thread) })
  }
  runs.sort((a, b) => RANK[a.state] - RANK[b.state] || (b.seconds ?? 0) - (a.seconds ?? 0) || a.text.localeCompare(b.text))
  return { at, runs, idle: v.rows.filter(r => r.kind === 'queue_empty' && !dead.has(r.thread)).map(r => r.name), why: runs.length ? null : v.reason }
}

export function linesNowBlock(id: (typeof LINES_NOW_BLOCKS)[number], _spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const m = linesNow(src, now)
  const name = BLOCK_NAME.get(id) ?? id
  const n = (s: Run['state']) => m.runs.filter(r => r.state === s).length
  const unread = m.why != null
  const stopped = n('stopped')
  const say = unread ? m.why! : `${n('moving')} working, ${n('waiting')} waiting, ${stopped} not answering, ${m.idle.length} free`
  const card: CardSummary = {
    id, name, tab: 'Lines', scope: 'every session', at: m.at, every: '30 s', href: `#brief?b=${id}`, source: 'system', size: 'm', fit: true, exceptions: [], chart: null,
    main: unread ? { value: '–', unit: '' } : { value: String(n('moving')), unit: 'working' },
    say, state: unread ? 'unmeasured' : stopped ? 'watch' : 'clear',
    ...(unread ? {} : {
      face: { kind: 'stations', at: m.at, stations: LINE_STATIONS, runs: m.runs, words: { moving: 'working', waiting: 'waiting', stopped: 'not answering' }, none: 'No session is working' },
      cast: [{ label: 'Who is free', value: m.idle.length ? String(m.idle.length) : 'none', ...(m.idle.length ? { aside: m.idle.some(Boolean) ? m.idle.filter(Boolean).slice(0, 3).join(', ') : 'none of them a line', title: m.idle.map(x => x ?? 'unnamed').join(', ') } : {}) }],
    }),
  }
  return {
    id: id as Block['id'], title: name, columns: ['Session', 'Where', 'For', 'On'], cols: [{ role: 'text' as const }, { role: 'text' as const }, {}, { role: 'text' as const, wrap: 'word' as const }], card, wholeInText: true,
    source: `the side sessions heard in the last day (GET ${ALL_IDLE_PATH}), their names and ledger items from the map (${WORKFORCE_PATH})`,
    rows: m.runs.map(r => [{ text: r.text, title: r.title }, { text: LINE_STATIONS[r.station]! }, { text: r.seconds == null ? '–' : waitText(r.seconds) }, { text: r.note ?? '–' }]),
    empty: m.why ?? 'no session is working', lead: say,
  }
}

/** What each session is doing now (Brief spec 3b): its block, and the sources it reads. */
export const LINES_NOW = blockModule({ ids: LINES_NOW_BLOCKS, readings: noReadings(LINES_NOW_BLOCKS), build: (id, spec, src) => linesNowBlock(id, spec, src), card: true, sources: [LINES_NOW_TEAM, LINES_NOW_MAP] })
