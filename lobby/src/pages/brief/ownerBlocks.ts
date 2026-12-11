import type { CardSummary } from './cards/cardTypes'
import { type Block, type BriefSources, type Cell, type Read, type SeatEntry, muted, seatEntryByThread } from './briefCells'
import { agoText } from './lineBlocks'
import { defineBlocks } from './blockRegistry'
import { blockModule, noReadings } from './blockModule'
import { clip } from './briefKit'
import { addressOf } from './engineReads'

/** The registered blocks this module draws (lobby/ui-blocks.json). */
export const NEEDS_OWNER_BLOCKS = defineBlocks('needs-owner')

/*
 * needs-owner: what waits on the Owner now, all lines or one (line=<seat id>). Two lists, read as the shell's Needs
 * you reads them: the requests awaiting his decision (pending and not expired, drills left out: a drill is never
 * approved) and the open questions waiting for his answer. Which line asked comes from the requester's thread against
 * the roster's seats; a requester that sits no seat shows its session. The block only lists: it opens no decision
 * control and links nothing that decides.
 */

/** The fields of one request this block reads (GET /api/v1/approvals?status=pending). */
export type OwnerRequest = {
  id: string
  number?: number
  action: string
  tier?: string
  env?: string
  summary?: string
  status: string
  requester: string
  requester_thread?: string
  owner_class?: string
  track?: string
  drill?: boolean
  created_at: string
  expires_at: string
}

/** The fields of one question this block reads (GET /api/v1/questions?status=open). */
export type OwnerQuestion = {
  id: string
  number: number
  status: string
  requester: string
  requester_thread?: string
  owner_duty?: string
  title: string
  urgency?: string
  created_at: string
  expires_at: string
}

export type OwnerAsksRead = { requests?: Read<OwnerRequest[]>; questions?: Read<OwnerQuestion[]> }

/** The Owner's cards and questions as the reads hold them, only those that were read. */
export const ownerAsksOf = (src: Pick<BriefSources, 'ownerRequests' | 'ownerQuestions'>): OwnerAsksRead => ({ ...(src.ownerRequests ? { requests: src.ownerRequests } : {}), ...(src.ownerQuestions ? { questions: src.ownerQuestions } : {}) })

export const REQUESTS_PATH = addressOf({ group: 'agents', name: 'approvals', params: { status: 'pending' } })
export const QUESTIONS_PATH = addressOf({ group: 'agents', name: 'questions', params: { status: 'open' } })

const listOf = (body: unknown, key: string): unknown[] => {
  const o = body as Record<string, unknown> | null
  const inner = o && typeof o === 'object' ? (o[key] ?? (o.data as Record<string, unknown> | undefined)?.[key]) : undefined
  if (!Array.isArray(inner)) throw new Error(`${key}: unexpected answer`)
  return inner
}

/** The requests out of the platform's answer ({approvals}) or the engine's ({data: {approvals}}). */
export const requestsOf = (body: unknown) => listOf(body, 'approvals') as OwnerRequest[]
/** The questions out of the platform's answer ({questions}) or the engine's ({data: {questions}}). */
export const questionsOf = (body: unknown) => listOf(body, 'questions') as OwnerQuestion[]

/** A request that still waits for his decision, as Needs you counts one: pending, not expired, not a drill. */
export function awaitsDecision(r: OwnerRequest, now: number): boolean {
  if (r.status !== 'pending' || r.drill) return false
  const end = Date.parse(r.expires_at)
  return !Number.isFinite(end) || end > now
}

const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const session = (thread: string | undefined) => (thread ?? '').replace(/^thread:/, '')

/**
 * The session that asked, as the roster names a seat's session. requester_thread is free text the requester wrote
 * ("thread:local_… （CI seat）" as often as the bare thread), so the session id is taken out of it, else out of
 * requester (the session the platform recorded); a thread with no such id is its first word.
 */
export function askerSession(a: { requester?: string; requester_thread?: string }): string {
  for (const t of [a.requester_thread, a.requester]) {
    const m = /local_[0-9a-f][0-9a-f-]{7,}/.exec(t ?? '')
    if (m) return m[0]
  }
  return session(a.requester_thread).split(/[\s(（]/)[0] || (a.requester ?? '')
}

function untilCell(at: string, now: number): Cell {
  const end = Date.parse(at)
  if (!Number.isFinite(end)) return muted('no expiry')
  const left = end - now
  return { text: left < 3_600_000 ? `${Math.max(0, Math.round(left / 60_000))}m left` : `${agoText(new Date(now - left).toISOString(), now)} left`, sub: `${CT_TIME.format(new Date(end))}`, ...(left < 3_600_000 ? { tone: 'down' as const } : {}) }
}

export function needsOwnerBlock(asks: OwnerAsksRead, seats: Read<SeatEntry[]> | undefined, line: string | null, now = Date.now()): Block {
  const base = {
    id: 'needs-owner' as const,
    nameSubInText: true as const,
    title: line ? `What waits on the Owner from ${line}` : 'What waits on the Owner',
    columns: ['What', 'Asked by', 'Waiting', 'Until'],
    // What is asked reads first and wraps; who asked is a seat id; the times stay on one line (they fold on a phone).
    cols: [{ width: '44%', narrow: '40%', role: 'text', wrap: 'any' }, { width: '22%', role: 'text', wrap: 'any' }, { wrap: 'nowrap', narrowWrap: 'normal', clip: 'all' }, { wrap: 'nowrap', narrowWrap: 'normal', clip: 'all' }] as Block['cols'],
    source: `requests awaiting a decision (GET ${REQUESTS_PATH}: pending, not expired, drills left out) and open questions (GET ${QUESTIONS_PATH}); who asked from the requester's thread against the roster (GET /api/v1/catalog/seats)`,
  }
  const seatOf = seats?.ok ? seatEntryByThread(seats.data) : null
  type Asker = { requester?: string; requester_thread?: string }
  const lineOf = (a: Asker) => seatOf?.get(askerSession(a))
  const mine = (a: Asker) => !line || lineOf(a)?.seat === line
  const notRead: string[] = []
  if (!asks.requests) notRead.push('requests: not read')
  else if (!asks.requests.ok) notRead.push(`requests: not read (${asks.requests.reason})`)
  if (!asks.questions) notRead.push('questions: not read')
  else if (!asks.questions.ok) notRead.push(`questions: not read (${asks.questions.reason})`)
  const requests = asks.requests?.ok ? asks.requests.data.filter(r => awaitsDecision(r, now) && mine(r)) : []
  const questions = asks.questions?.ok ? asks.questions.data.filter(q => q.status === 'open' && mine(q)) : []
  const who = (a: Asker): Cell => {
    const s = lineOf(a)
    return s ? { text: s.seat, ...(s.title ? { sub: s.title } : {}), title: a.requester_thread ?? a.requester ?? '' } : { text: askerSession(a), title: `${a.requester_thread ?? a.requester ?? ''}: sits no seat in the roster` }
  }
  type Row = { cells: Cell[]; at: string }
  const rows: Row[] = [
    ...requests.map(r => ({
      at: r.created_at,
      cells: [
        { text: clip(r.summary || r.action, 90), sub: `request #${r.number ?? '?'}${r.env ? ` · ${r.env}` : ''}`, title: [r.action, r.tier ? `tier ${r.tier}` : '', r.owner_class ? `class ${r.owner_class}` : '', r.track === 'law' ? 'a change of law' : ''].filter(Boolean).join(' · ') || 'awaits your decision' },
        who(r),
        { text: agoText(r.created_at, now), sub: `${CT_TIME.format(new Date(r.created_at))}` },
        untilCell(r.expires_at, now),
      ],
    })),
    ...questions.map(q => ({
      at: q.created_at,
      cells: [
        { text: clip(q.title, 90), sub: `question #${q.number}`, title: [q.owner_duty ? `duty: ${q.owner_duty}` : '', q.urgency ? `urgency: ${q.urgency}` : ''].filter(Boolean).join(' · ') || 'waits for your answer' },
        who(q),
        { text: agoText(q.created_at, now), sub: `${CT_TIME.format(new Date(q.created_at))}` },
        untilCell(q.expires_at, now),
      ],
    })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  const oldest = rows[0]
  const lead = notRead.length === 2 ? undefined
    : `${asks.requests?.ok ? `${requests.length} request${requests.length === 1 ? '' : 's'} awaiting your decision` : 'requests not read'} · ${asks.questions?.ok ? `${questions.length} question${questions.length === 1 ? '' : 's'} waiting for your answer` : 'questions not read'}${oldest ? ` · oldest waiting ${agoText(oldest.at, now)}` : ''}`
  const unseated = [...requests, ...questions].filter(a => !lineOf(a)).length
  // The card (ADDING-A-BLOCK v2.0 step 4): how many wait on the Owner, the oldest three named; red while any waits.
  const href = `#brief?b=needs-owner${line ? `&line=${encodeURIComponent(line)}` : ''}`
  const card: CardSummary = {
    id: 'needs-owner', name: 'What waits on the Owner', tab: 'Needs Owner', scope: line ? `from ${line}` : 'every line', at: new Date(now).toISOString(), every: '60 s', href, source: 'system', chart: null,
    ...(notRead.length === 2
      ? { main: { value: '–', unit: '' }, say: notRead.join(' · '), state: 'unmeasured' as const, exceptions: [], size: 's' as const }
      : {
        main: { value: String(rows.length), unit: rows.length === 1 ? 'waits on you' : 'wait on you', ...(rows.length ? { tone: 'you' as const } : {}) },
        say: rows.length ? `${requests.length} card${requests.length === 1 ? '' : 's'} to decide, ${questions.length} question${questions.length === 1 ? '' : 's'} to answer; oldest ${agoText(oldest!.at, now)}${notRead.length ? `; ${notRead.join(' · ')}` : ''}` : notRead.length ? `nothing in what was read; ${notRead.join(' · ')}` : 'no card or question waits on the Owner',
        state: rows.length || notRead.length ? 'watch' as const : 'clear' as const,
        exceptions: rows.slice(0, 3).map(r => ({ key: 'you' as const, text: r.cells[0]!.text, aside: `${r.cells[1]!.text} · ${agoText(r.at, now)}`, href, title: r.cells[0]!.title ?? r.cells[0]!.text })),
        size: rows.length ? 'm' as const : 's' as const,
        // Each thing asked, at him until he answers; how long is since it was asked.
        face: { kind: 'stations' as const, at: new Date(now).toISOString(), stations: ['Asked', 'You', 'Answered'], none: 'No cards wait on you', words: { moving: 'moving', waiting: 'waiting on you', stopped: 'stopped' },
          runs: rows.map((r, i) => ({ id: String(i), text: r.cells[0]!.text, title: r.cells[0]!.title ?? r.cells[0]!.text, station: 1, seconds: Math.max(0, (now - Date.parse(r.at)) / 1000), state: 'waiting' as const })) },
        cast: [{ label: 'Waits on you', value: rows.length ? String(rows.length) : 'no cards', ...(rows.length ? { aside: agoText(oldest!.at, now), tone: 'you' as const, href } : {}) }],
        ...(rows.length || notRead.length ? {} : { zero: true }),
      }),
  }
  return {
    ...base, card, rows: rows.map(r => r.cells), ...(lead ? { lead } : {}),
    ...(rows.length ? {} : { empty: notRead.length === 2 ? notRead.join(' · ') : notRead.length ? `nothing in what was read; ${notRead.join(' · ')}` : line ? `no card or question from ${line} waits on the Owner` : 'no card or question waits on the Owner' }),
    notes: [
      'Rows: oldest first; what is asked in the requester\'s own words, its number under it. A request counts while pending and not expired; a drill is left out (it is never approved). A question counts while open.',
      ...(line ? [`Only what ${line}'s session asked: the requester's thread is the seat's thread in the roster.${seatOf ? '' : ' The roster was not read, so no row can be tied to the line.'}`] : []),
      seatOf ? (unseated ? `Asked by: ${unseated} of ${rows.length} rows came from a session that sits no seat; they show the session.` : 'Asked by: the seat whose session asked.') : `Asked by: the roster ${seats && !seats.ok ? `was not read (${seats.reason})` : 'was not read'}; rows show the session.`,
      ...(notRead.length && rows.length ? [`Not read: ${notRead.join(' · ')}; what is shown is not all.`] : []),
      'Times: Chicago time. Waiting is since the request or question was made; Until is when it expires (red under an hour).',
      'What he alone can clear and no card asks for, such as an alert, is not a row here: the widget counts it too (get_brief w=needs-owner).',
      'To decide, open Approvals or Questions in the Console; this block opens neither.',
    ],
  }
}

/** What waits on the Owner (Brief spec 3b), one line's with line=. */
export const NEEDS_OWNER = blockModule({ ids: NEEDS_OWNER_BLOCKS, readings: noReadings(NEEDS_OWNER_BLOCKS), build: (_id, spec, src) => needsOwnerBlock(ownerAsksOf(src), src.seats, spec.line), card: true })
