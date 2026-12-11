/*
 * The station's page (preset=station&line=11-station; task m_01M942Z29H, page spec station-page-spec v1, 12-05): does
 * anyone wait on the station, and has what the station hands out arrived and worked. Five blocks of its own, each a
 * table (its full form) and a card (its summary form), and the summary form of four services blocks the page uses as
 * they are (services-current, services-reach, services-guard, services-gaps).
 *
 * Every number is a count of a list the platform served or a reading's own value; a record the platform keeps none of
 * says not measured with the record that is missing (LAW-8). Whose sessions sit a seat comes from the roster only
 * (catalog seats), never from matching session ids here.
 */

import { defineBlocks, UI_PRESETS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type SeatEntry, muted, notMeasured, rowsOf, seatEntryByThread } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardChart, CardException, CardSummary, CardTableCell, ChartPart, Mark } from './cards/cardTypes'
import { type HandedTask, type StationAsks, type TaskList, stuckTask, taskStop } from './handedOut'
import type { UnheardThread } from './teamIdle'
import { owedOf } from './reachBlock'
import { peopleOf, unnamed } from './liveActivity'
import { MISSING, byRule, currentSummary, missesSummary, refusalsBefore } from './servicesBlocks'
import { interfaceLine } from './capabilityBlocks'
import { blockModule } from './blockModule'
import { CT_DAY as DAY_CT, clip, CT_TIME } from './briefKit'

export const STATION_BLOCKS = defineBlocks('station-conclusion', 'station-desk', 'station-doorbell', 'station-hints', 'station-lines', 'station-law-text')
export type StationBlockId = (typeof STATION_BLOCKS)[number]
/** The services blocks the station's page shows in their summary form. */
export const STATION_SERVICE_CARDS = ['services', 'services-current', 'services-reach', 'services-guard', 'services-gaps', 'services-tools', 'services-skills', 'services-hooks', 'services-can', 'services-actions', 'services-outcomes', 'services-users', 'services-lines'] as const
export type StationCardId = StationBlockId | (typeof STATION_SERVICE_CARDS)[number]

/** The seat whose desk this is: the line the block registry's station preset opens (ui-blocks.json presets), not an id
 *  written here (S16, LANE-NO-HARDCODE). */
export const STATION_SEAT = UI_PRESETS.find(p => p.id === 'station')?.line ?? ''
/** The reading the law-text block waits for (residual_scan's owner_law drift, gap 4 of the page spec). */
export const LAW_TEXT_READING = 'law_scan_owner_law'

export const STATION_READINGS: Record<StationBlockId, string[]> = {
  'station-conclusion': [LAW_TEXT_READING],
  'station-desk': [],
  'station-doorbell': [],
  'station-hints': ['guard_blocks', 'guard_hint_adoption_ratio'],
  // 8-3's per-line readings (12-07): where each line was stopped; capability_misses for what it looked for in vain.
  'station-lines': ['line_guard_blocks', 'line_wall_blocks', 'capability_misses'],
  'station-law-text': [LAW_TEXT_READING],
}

/** GET /api/v1/bus/guard-hints?days=N: how often each hook hint was given in the window, to how many sessions.
 *  first_recorded: when the platform recorded its first hint, null when none yet; absent from an older server. */
export type GuardHints = { days: number; since: string; total: number; kinds: { hint: string; count: number; sessions: number; last: string }[]; first_recorded?: string | null; note?: string }

/*
 * The station page's platform reads, as paths and checks the page (through the engine) and get_brief's text face
 * (readBriefSources, straight from the platform) share, so both read the same thing and refuse the same answers.
 */
export function guardHintsOf(body: unknown): GuardHints {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as GuardHints).kinds)) throw new Error('guard hints: unexpected answer')
  return body as GuardHints
}
/** Every task to roster:<seat>, all states (station-desk, audit-desk). */
/** The asks sent to the station and how it answered them, the last week (letters-asks; counts and waits, no text). */
export function stationAsksOf(body: unknown): StationAsks {
  const asks = (body as { asks?: StationAsks } | null)?.asks
  if (!asks || typeof asks.asked !== 'number') throw new Error('asks: unexpected answer')
  return asks
}

/** A task to the station still waiting for someone: not yet delivered nor closed. */
const OPEN = new Set(['queued', 'claimed', 'read'])
const DESK_COLUMNS = ['queued', 'claimed', 'delivered', 'accepted', 'returned', 'closed'] as const
const DESK_MARK: Record<(typeof DESK_COLUMNS)[number], Mark> = { queued: 'todo', claimed: 'doing', delivered: 'waiting', accepted: 'done', returned: 'idle', closed: 'grey-2' }

/** A reading's note says its times in UTC; the page says Chicago time. */
const ctNote = (note: string) => note.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/g, t => `${CT_TIME.format(new Date(t))} CT`)
// hourCycle h23, not hour12 false: some ICU builds (CI's node) then print midnight as 24:00 (ci-platform-qzwhb, 12-07).
const bare = (t: string) => t.replace(/^thread:/, '')
const minutes = (from: string, now: number) => Math.max(0, Math.round((now - Date.parse(from)) / 60_000))
const waitText = (min: number) => (min >= 1440 ? `${Math.round(min / 60)} h` : min >= 120 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`)

export type StationCtx = { spec: BriefSpec; src: BriefSources; now: number; href: (id: StationCardId) => string }

/** Who a thread is: the map's name, else unnamed and eight characters (never the bare id; design review 12-05 #6). */
function namer(src: BriefSources): (thread: string) => string {
  const people = peopleOf(src.workforce?.ok ? src.workforce.data : undefined, src.sessionManifests?.ok ? src.sessionManifests.data : undefined)
  const seated = seatedThreads(src.seats)
  return t => seated.get(bare(t))?.title ?? seated.get(bare(t))?.seat ?? people.get(bare(t))?.name ?? (/^(roster|seat):/.test(t) ? t.replace(/^(roster|seat):/, '') : unnamed(t))
}

function stationThread(seats: Read<SeatEntry[]> | undefined): string | null {
  const t = seats?.ok ? seats.data.find(s => s.seat === STATION_SEAT)?.thread : undefined
  return t ? bare(t) : null
}

/** Each seated thread (now or before) to its seat entry: the roster's word, the page matches nothing itself. */
function seatedThreads(seats: Read<SeatEntry[]> | undefined): Map<string, SeatEntry> {
  return seatEntryByThread(seats?.ok ? seats.data.filter(s => !s.ended) : [])
}

/** Threads of seats the roster ended: their sessions stopped, so their unread mail is not a doorbell that failed
 *  (11-station, 12-05: station-claude-mini02 and 6-hw-upgrade were listed). */
function endedThreads(seats: Read<SeatEntry[]> | undefined): Set<string> {
  return new Set(seats?.ok ? seats.data.filter(s => s.ended && s.thread).map(s => bare(s.thread!)) : [])
}

type Desk = { tasks: HandedTask[]; open: HandedTask[]; late: HandedTask[]; counts: Record<(typeof DESK_COLUMNS)[number], number>; letters: UnheardThread | null; lettersRead: boolean; reason: string | null
  /** The asks sent to the station the last week (letters-asks); null with asksReason when not read. */
  asks: StationAsks | null; asksReason: string | null }

function deskOf(c: StationCtx): Desk {
  const t: Read<TaskList> | undefined = c.src.stationTasks
  const idle = c.src.allIdle
  const st = stationThread(c.src.seats)
  const letters = idle?.ok && st ? (idle.data.unheard ?? []).find(u => bare(u.thread) === st) ?? null : null
  const counts = Object.fromEntries(DESK_COLUMNS.map(k => [k, 0])) as Desk['counts']
  const a = c.src.stationAsks
  const asks = a?.ok ? a.data : null
  const asksReason = a?.ok ? null : a ? `asks not read: ${a.reason}` : 'asks not read'
  if (!t?.ok) return { tasks: [], open: [], late: [], counts, letters, lettersRead: Boolean(idle?.ok && st), reason: t ? `tasks not read: ${t.reason}` : 'tasks not read', asks, asksReason }
  // The read holds the tasks the seat's thread sent too: one handed to another line waits on that line, not on this desk.
  const self = (w: string) => bare(w) === bare(t.data.for) || bare(w) === st
  const tasks = t.data.tasks.filter(x => !self(x.from) || self(x.to))
  for (const x of tasks) {
    const k = (DESK_COLUMNS as readonly string[]).includes(x.state) ? (x.state as (typeof DESK_COLUMNS)[number]) : x.state === 'read' ? 'claimed' : 'closed'
    counts[k]++
  }
  const open = tasks.filter(x => OPEN.has(x.state)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const late = open.filter(x => x.late)
  return { tasks, open, late, counts, letters, lettersRead: Boolean(idle?.ok && st), reason: null, asks, asksReason }
}

/** The asks line: how often the station was asked this week, answered, unanswered, how fast it replied. */
function asksText(d: Desk): string {
  const x = d.asks
  if (!x) return `asks: not measured (${d.asksReason})`
  const secs = (n: number | null) => (n == null ? null : waitText(Math.round(n / 60)))
  return `asked ${x.asked} in 7 d · answered ${x.answered} · unanswered ${x.unanswered}${x.unanswered && x.open_oldest_seconds != null ? ` (oldest ${secs(x.open_oldest_seconds)})` : ''} · reply median ${secs(x.reply_median_seconds) ?? 'none answered'}`
}

type Bell = { rows: (UnheardThread & { seat: SeatEntry | null })[]; quiet: number; /** Silent too, and in no seat, so nobody's line: said beside, as Who is here counts the seated. */ off: number; busy: number; reason: string | null }

function bellOf(c: StationCtx): Bell {
  const idle = c.src.allIdle
  if (!idle?.ok) return { rows: [], quiet: 0, off: 0, busy: 0, reason: idle ? `mail not read: ${idle.reason}` : 'mail not read' }
  if (!Array.isArray(idle.data.unheard)) return { rows: [], quiet: 0, off: 0, busy: 0, reason: 'not measured: the team read serves no unheard threads' }
  const seated = seatedThreads(c.src.seats)
  const ended = endedThreads(c.src.seats)
  const rows = idle.data.unheard.filter(u => !ended.has(bare(u.thread))).map(u => ({ ...u, seat: seated.get(bare(u.thread)) ?? null })).sort((a, b) => b.waiting_minutes - a.waiting_minutes)
  const silent = rows.filter(r => !r.busy), quiet = c.src.seats?.ok ? silent.filter(r => r.seat).length : silent.length
  return { rows, quiet, off: silent.length - quiet, busy: rows.filter(r => r.busy).length, reason: null }
}

const threadName = (r: { thread: string; seat: SeatEntry | null }) => r.seat ? (r.seat.title ?? r.seat.seat) : unnamed(r.thread)

/** of: how many landed rules the scan checked (the reading's label); null: it does not say. */
type Law = { drift: number | null; of: number | null; rows: { text: string }[]; reason: string }

function lawOf(c: StationCtx): Law {
  const ev = c.src.evaluation.ok ? c.src.evaluation.data : null
  const rs = ev ? rowsOf(ev, LAW_TEXT_READING) : []
  const v = rs.find(r => r.value != null)
  // The daily laws-checkup posts the record; the readout serves closed CT days only, so a record reads the day after it
  // was posted. Said as that rule, not as a date guessed here.
  if (!v) return { drift: null, of: null, rows: [], reason: `${rs.find(r => r.note)?.note ?? 'the owner_law drift residual_scan works out is not posted as a reading yet (law_scan_owner_law)'} · the daily laws-checkup (00:30 CT) posts one; it reads once that CT day has ended` }
  const of = Number(v.labels?.of)
  return { drift: v.value ?? 0, of: of > 0 ? of : null, rows: rs.filter(r => r.labels?.row).map(r => ({ text: r.labels!.row! })), reason: '' }
}

type Hints = { refusals: Map<string, number> | null; before: Map<string, number> | null; total: number | null; hints: GuardHints | null; hintsReason: string | null; hintsSince: string | null; refusalsReason: string | null }

function hintsOf(c: StationCtx): Hints {
  const ev = c.src.evaluation.ok ? c.src.evaluation.data : null
  const here = c.src.prodRecords === false
  const rs = ev && !here ? rowsOf(ev, 'guard_blocks') : null
  const refusals = rs && rs.some(r => r.value != null) ? byRule(rs) : rs ? new Map<string, number>() : null
  const before = rs ? refusalsBefore(rs) : null
  const h = c.src.guardHints
  // A window that ends before the hints were first recorded has no record, not zero hints (11-station, 12-05); when
  // that was is the route's first_recorded (TD-619), null while no hint has been recorded at all.
  const end = h?.ok ? Date.parse(h.data.since) + h.data.days * 86_400_000 : NaN
  const first = h?.ok ? h.data.first_recorded : undefined
  const firstAt = first ? Date.parse(first) : NaN
  const noneYet = first === null
  const before1st = h?.ok && h.data.total === 0 && (noneYet || (Number.isFinite(end) && end <= firstAt))
  return {
    refusals, before, total: refusals ? [...refusals.values()].reduce((a, b) => a + b, 0) : null,
    hints: h?.ok && !before1st ? h.data : null,
    // A window that starts before the first record counts only the part since then (a 0 there is not a week of zero).
    hintsSince: h?.ok && !before1st && first && Date.parse(h.data.since) < firstAt ? `recorded since ${DAY_CT.format(new Date(firstAt))}` : null,
    hintsReason: before1st ? (noneYet ? 'no hint recorded yet' : `recording started ${DAY_CT.format(new Date(firstAt))}`) : h ? (h.ok ? null : `hints not read: ${h.reason}`) : 'hints not read',
    refusalsReason: here ? 'not read here: STG keeps no guard ledger' : rs ? null : c.src.evaluation.ok ? null : `readings not read: ${c.src.evaluation.reason}`,
  }
}

/** Hints followed: guard_hint_adoption_ratio (8-3, platform cc58f4ff4), a row per hint kind and line, over 7 closed CT
 *  days. A row under 5 hints reads too_few with no value; its count is in the note ("4 of 4 hints adopted ..."), so the
 *  sums take every row and the ratio is said only as counts. Null when the readout does not serve the reading. */
type Adoption = { adopted: number; hints: number; byKind: Map<string, [number, number]>; days: number | null } | null
function adoptionOf(c: StationCtx): Adoption {
  const ev = c.src.evaluation.ok ? c.src.evaluation.data : null
  if (!ev || c.src.prodRecords === false) return null
  const rs = rowsOf(ev, 'guard_hint_adoption_ratio')
  let adopted = 0, hints = 0
  const byKind = new Map<string, [number, number]>()
  for (const r of rs) {
    const m = /^(\d+) of (\d+) hints adopted/.exec(r.note ?? '')
    const n = m ? Number(m[2]) : r.samples ?? 0
    const a = m ? Number(m[1]) : r.value != null ? Math.round(r.value * n) : null
    if (a == null || !n) continue
    adopted += a; hints += n
    const k = r.labels?.hint ?? '?', was = byKind.get(k) ?? [0, 0]
    byKind.set(k, [was[0] + a, was[1] + n])
  }
  if (!hints) return null
  const w = rs.find(r => r.window?.days)?.window?.days
  return { adopted, hints, byKind, days: w ?? null }
}
// The reading counts the ledger hints only (12-08 PROD: ledger-work-unmatched, ledger-wait-overdue, ledger-round-stranded);
// the card says which, so 99/101 is not read against every hint in the window.
const kindsWord = (a: NonNullable<Adoption>) => [...a.byKind.keys()].every(k => k.startsWith('ledger-')) ? 'ledger ' : ''
const followed = (a: NonNullable<Adoption>) => `${a.adopted} of ${a.hints} hints followed within 60 min (${[...a.byKind.keys()].sort().join(', ')})${a.days ? `, ${a.days} closed days` : ''}`
// The card's side line is one short line at 1280 (12-08: the long form was cut after "60 min:").
const followedShort = (a: NonNullable<Adoption>) => `${a.adopted}/${a.hints} ${kindsWord(a)}hints followed`

/** One line's count from a per-line reading (labels.line). no_seat is not a line: sessions the roster seats nowhere,
 *  said apart as an upper bound, never dropped. Null when the readout does not serve the reading. */
type PerLine = { by: Map<string, number>; top: Map<string, string>; total: number; unseated: number; note?: string } | null
function perLine(c: StationCtx, name: string): PerLine {
  const ev = c.src.evaluation.ok ? c.src.evaluation.data : null
  if (!ev || c.src.prodRecords === false) return null
  const rs = rowsOf(ev, name).filter(r => r.value != null)
  if (!rs.length) return null
  const by = new Map<string, number>(), top = new Map<string, string>()
  let total = 0, unseated = 0
  for (const r of rs) {
    const line = r.labels?.line ?? '?', n = Math.round(r.value!)
    total += n
    if (line === 'no_seat') { unseated += n; continue }
    by.set(line, (by.get(line) ?? 0) + n)
    if (r.labels?.top_wall) top.set(line, r.labels.top_wall)
  }
  const note = rs.find(r => r.note)?.note
  return { by, top, total, unseated, ...(note ? { note } : {}) }
}
type Lines = { refused: PerLine; walls: PerLine; misses: PerLine; misses_note?: string; asks: Map<string, number> | null; asksReason: string; rows: { line: string; refused: number | null; walls: number | null; top?: string; misses: number | null; asked: number | null; sum: number }[] }
function linesOf(c: StationCtx): Lines {
  const refused = perLine(c, 'line_guard_blocks'), walls = perLine(c, 'line_wall_blocks'), misses = perLine(c, 'capability_misses')
  const ev = c.src.evaluation.ok ? c.src.evaluation.data : null
  const rawNote = misses ? undefined : ev ? rowsOf(ev, 'capability_misses').find(r => r.note)?.note : undefined
  const missesNote = rawNote ? ctNote(rawNote) : undefined
  // Asks to the station by sending line (letters/asks by_from): who leans on the station, beside who was stopped.
  const a = c.src.stationAsks
  const asks = a?.ok && a.data.by_from ? new Map(Object.entries(a.data.by_from).filter(([l]) => l !== 'unknown')) : null
  const asksReason = !a ? 'asks not read' : !a.ok ? `asks not read: ${a.reason}` : a.data.by_from ? '' : 'this server counts asks without by_from'
  const names = new Set([...(refused?.by.keys() ?? []), ...(walls?.by.keys() ?? []), ...(misses?.by.keys() ?? []), ...(asks?.keys() ?? [])])
  const at = (p: PerLine, l: string) => (p ? p.by.get(l) ?? 0 : null)
  const rows = [...names].map(line => {
    const r = at(refused, line), w = at(walls, line), m = at(misses, line)
    return { line, refused: r, walls: w, ...(walls?.top.get(line) ? { top: walls.top.get(line)! } : {}), misses: m, asked: asks ? asks.get(line) ?? 0 : null, sum: (r ?? 0) + (w ?? 0) + (m ?? 0) }
  }).sort((a, b) => b.sum - a.sum || a.line.localeCompare(b.line))
  return { refused, walls, misses, ...(missesNote ? { misses_note: missesNote } : {}), asks, asksReason, rows }
}

// ---- the tables (full forms) ----

export function stationBlock(id: StationBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const c: StationCtx = { spec, src, now, href: x => `#brief?b=${x}&line=${STATION_SEAT}` }
  const b = tableOf(id, c)
  return { ...b, card: stationCard(id, c) }
}

function tableOf(id: StationBlockId, c: StationCtx): Block {
  if (id === 'station-desk') {
    const d = deskOf(c)
    const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Task', 'From', 'State', 'Waited', 'Need by'], source: `tasks to roster:${STATION_SEAT} (GET /api/v1/agentrt/tasks?for=roster:${STATION_SEAT}&state=all) · asks to it the last week (GET /api/v1/agentrt/letters/asks?to=roster:${STATION_SEAT}) · the station thread's mail unread past 30 min (GET /api/v1/agentrt/team-idle?all=1, unheard)` }
    if (d.reason) return { ...base, rows: [], empty: d.reason }
    const rows: Cell[][] = d.open.map(t => [
      { text: clip(t.summary, 80), title: `${t.task_id}: ${t.spec.task}` },
      { text: namer(c.src)(t.from), title: t.from },
      { text: t.state, ...(d.late.includes(t) ? { tone: 'down' as const } : {}) },
      { text: waitText(minutes(t.at, c.now)), title: `sent ${CT_TIME.format(new Date(t.at))} CT` },
      t.need_by ? { text: CT_TIME.format(new Date(t.need_by)), ...(t.overdue ? { tone: 'down' as const, title: 'past its need_by' } : {}) } : muted('–'),
    ])
    const delivered = d.counts.delivered + d.counts.accepted + d.counts.returned
    return {
      ...base, rows,
      lead: `${d.open.length} open of ${d.tasks.length} · ${Object.entries(d.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')} · returned ${d.counts.returned} of ${delivered} delivered`,
      notes: [`Asks to the station: ${asksText(d)}.`, d.letters ? `The station's thread: ${d.letters.unread} letters unread, oldest ${waitText(d.letters.waiting_minutes)}${d.letters.busy ? ' (busy: the session works, the letters wait)' : ''}.` : d.lettersRead ? 'The station\'s thread: no letter unread past 30 min.' : 'The station\'s thread: mail not read (the roster or the team read failed).'],
      ...(rows.length ? {} : { empty: 'no task to the station is open' }),
    }
  }
  if (id === 'station-doorbell') {
    const b = bellOf(c)
    const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Session', 'Seat', 'Unread', 'Oldest waited', 'Last sign'], source: 'threads whose oldest unread letter waited past 30 min (GET /api/v1/agentrt/team-idle?all=1, unheard) · seats from the roster (GET /api/v1/catalog/seats)' }
    if (b.reason) return { ...base, rows: [], empty: b.reason }
    return {
      ...base,
      rows: b.rows.map(r => [
        { text: threadName(r), title: r.thread },
        r.seat ? { text: r.seat.seat } : muted('–', 'sits no seat'),
        { text: String(r.unread) },
        { text: waitText(r.waiting_minutes), ...(r.busy ? {} : { tone: 'down' as const }) },
        r.busy ? { text: 'busy', title: 'a sign of life since: a long foreground wait, the letters unread all the same' } : r.last_sign ? muted(CT_TIME.format(new Date(r.last_sign)), 'no sign since the oldest letter came') : muted('none'),
      ]),
      lead: `${b.quiet} sessions have mail and no sign of life, ${b.busy} busy with mail waiting`,
      ...(b.rows.length ? {} : { empty: 'every letter is read within 30 min' }),
    }
  }
  if (id === 'station-hints') {
    const h = hintsOf(c)
    const ad = adoptionOf(c)
    const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Kind', 'Name', 'Count', 'Before', 'Sessions', 'Followed'], source: 'refusals: guard_blocks by rule, before = the same reading of the window before · hints: GET /api/v1/bus/guard-hints?days=N · followed: guard_hint_adoption_ratio (7 closed CT days)' }
    const took = (k: string): Cell => { const t = ad?.byKind.get(k); return t ? { text: `${t[0]} of ${t[1]}` } : muted('–', ad ? 'guard_hint_adoption_ratio does not count this kind, or none in the 7 closed days' : 'guard_hint_adoption_ratio not read') }
    const rows: Cell[][] = []
    if (h.refusals) for (const [k, n] of [...h.refusals].sort((a, b) => b[1] - a[1])) rows.push([{ text: 'refusal' }, { text: k }, { text: String(n) }, h.before ? { text: String(h.before.get(k) ?? 0) } : muted('–'), muted('–', 'the guard ledger counts refusals, not sessions'), muted('–')])
    else rows.push([{ text: 'refusal' }, { text: 'all rules' }, notMeasured(h.refusalsReason ?? 'guard_blocks not read'), muted('–'), muted('–'), muted('–')])
    if (h.hints) for (const k of [...h.hints.kinds].sort((a, b) => b.count - a.count)) rows.push([{ text: 'hint' }, { text: k.hint }, { text: String(k.count) }, muted('–', 'the hints read has no window before'), { text: String(k.sessions) }, took(k.hint)])
    else rows.push([{ text: 'hint' }, { text: 'all hints' }, notMeasured(h.hintsReason ?? 'not read'), muted('–'), muted('–'), muted('–')])
    return { ...base, rows, notes: [ad ? `Followed: the session wrote its ledger or made a Work commit within 60 minutes of the hint. ${followed(ad)}. A kind × line under 5 hints reads too_few and is still counted here.` : 'Followed after a hint: guard_hint_adoption_ratio not read.', ...(h.hints?.note ? [h.hints.note] : [])] }
  }
  if (id === 'station-lines') {
    const L = linesOf(c)
    const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Line', 'Refused', 'Walls', 'Wall hit most', 'Searches found nothing', 'Asked the station'], source: 'line_guard_blocks, line_wall_blocks, capability_misses by labels.line (the roster domain of the session); asks to the station by sender line (GET /api/v1/agentrt/letters/asks, by_from); no_seat and unknown said apart, an upper bound' }
    const cell = (p: PerLine, n: number | null, why: string): Cell => (p && n != null ? { text: String(n) } : notMeasured(why))
    const asked = (n: number | null): Cell => (L.asks && n != null ? { text: String(n) } : notMeasured(L.asksReason))
    const rows: Cell[][] = L.rows.map(r => [{ text: r.line }, cell(L.refused, r.refused, 'line_guard_blocks not read'), cell(L.walls, r.walls, 'line_wall_blocks not read'), r.top ? { text: r.top } : muted('–'), cell(L.misses, r.misses, L.misses_note ?? 'capability_misses not read'), asked(r.asked)])
    const unknownAsks = c.src.stationAsks?.ok ? c.src.stationAsks.data.by_from?.unknown : undefined
    const unseated = [L.refused?.unseated, L.walls?.unseated, L.misses?.unseated, unknownAsks]
    const num = (n: number | null | undefined): Cell => (n == null ? muted('–') : { text: String(n) })
    if (unseated.some(n => n)) rows.push([muted('no seat', 'sessions the roster seats nowhere: an upper bound, not a line'), num(unseated[0]), num(unseated[1]), muted('–'), num(unseated[2]), num(unseated[3])])
    const notes = [
      L.walls ? `Walls: ${L.walls.unseated} of ${L.walls.total} sit no seat${L.walls.note ? `; ${L.walls.note}` : ''}.` : null,
      L.refused?.note ? `Refused: ${L.refused.note}.` : null,
    ].filter((x): x is string => !!x)
    return { ...base, rows, notes, ...(rows.length ? {} : { empty: 'no per-line reading was read' }) }
  }
  if (id === 'station-law-text') {
    const l = lawOf(c)
    const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Row of OWNER_LAW.md', 'Where it says it landed'], source: `${LAW_TEXT_READING} (residual_scan's owner_law drift)` }
    if (l.drift == null) return { ...base, rows: [], empty: `not measured: ${l.reason}` }
    return { ...base, rows: l.rows.map(r => [{ text: r.text }, muted('gone')]), lead: `${l.drift} rows marked landed whose file or section is gone`, ...(l.rows.length || !l.drift ? {} : { empty: 'the reading counts rows and names none' }) }
  }
  // station-conclusion
  const d = deskOf(c), b = bellOf(c), l = lawOf(c)
  const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Waits on the station', 'Count', 'Oldest'], source: 'the same reads as the desk, the doorbell and the law text; nothing counted again' }
  const oldestTask = d.open[0]
  return {
    ...base,
    rows: [
      [{ text: 'Tasks open' }, d.reason ? notMeasured(d.reason) : { text: String(d.open.length) }, oldestTask ? { text: waitText(minutes(oldestTask.at, c.now)) } : muted('–')],
      [{ text: 'Letters unread past 30 min' }, d.lettersRead ? { text: String(d.letters?.unread ?? 0) } : notMeasured('the station\'s thread mail not read'), d.letters ? { text: waitText(d.letters.waiting_minutes) } : muted('–')],
      [{ text: 'Sessions with mail and no sign of life' }, b.reason ? notMeasured(b.reason) : { text: String(b.quiet) }, b.rows[0] ? { text: waitText(b.rows[0].waiting_minutes) } : muted('–')],
      [{ text: 'Rules whose text has left the law' }, l.drift == null ? notMeasured(l.reason) : { text: String(l.drift) }, muted('–')],
    ],
    notes: [`The station's plan: #brief?preset=plan&line=${STATION_SEAT}.`],
  }
}

// ---- the cards (summary forms) ----

function base(id: StationCardId, c: StationCtx, rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say' | 'size'>): CardSummary {
  return { id, name: BLOCK_NAME.get(id) ?? id, scope: STATION_SEAT, at: new Date(c.now).toISOString(), every: '60 s', state: rest.exceptions?.length ? 'watch' : 'clear', exceptions: [], chart: null, href: c.href(id), source: 'system',
    // A sentence under the number and rows beside a chart (Desk, Hints): the row grows to fit (Owner 12-07 screenshot).
    fit: true, ...rest }
}

function stationCard(id: StationBlockId, c: StationCtx): CardSummary {
  if (id === 'station-desk') {
    const d = deskOf(c)
    if (d.reason) return base(id, c, { size: 'm', main: { value: '–', unit: '' }, say: d.reason, state: 'unmeasured' })
    const letters = d.letters?.unread ?? 0
    const oldest = d.late[0] ?? d.open[0]
    const delivered = d.counts.delivered + d.counts.accepted + d.counts.returned
    const parts: ChartPart[] = DESK_COLUMNS.map(k => ({ key: DESK_MARK[k], label: k, value: d.counts[k], title: `${k}: ${d.counts[k]} of ${d.tasks.length}` }))
    return base(id, c, {
      size: 'm',
      // Unanswered asks wait on the desk like open tasks: one main number, its parts said beside it (letter m_01M951EGME).
      counted: { stops: d.open.filter(stuckTask).map(t => taskStop(t, 'Station', c.now)), called: 'stopped' },
      main: { value: String(d.open.length + (d.asks?.unanswered ?? 0)), unit: `open: ${d.open.length} task${d.open.length === 1 ? '' : 's'}, ${d.asks ? `${d.asks.unanswered} ask${d.asks.unanswered === 1 ? '' : 's'}` : 'asks not measured'} · ${d.lettersRead ? `${letters} letter${letters === 1 ? '' : 's'} unread` : 'letters not read'}` },
      say: d.late.length ? `${d.late.length} task${d.late.length === 1 ? '' : 's'} unread for ${waitText(minutes(d.late[0].at, c.now))}` : oldest ? `${d.open.length} open, oldest ${waitText(minutes(oldest.at, c.now))}` : 'no task waits on the station',
      exceptions: [
        ...d.late.slice(0, 2).map((t): CardException => ({ key: 'idle', text: `${clip(t.summary, 46)}`, aside: `${waitText(minutes(t.at, c.now))} · from ${namer(c.src)(t.from)}${t.need_by ? ` · need by ${CT_TIME.format(new Date(t.need_by))}` : ''}`, href: c.href(id) })),
        ...(d.letters && !d.letters.busy ? [{ key: 'idle' as const, text: `${d.letters.unread} letters unread on the station's thread`, aside: waitText(d.letters.waiting_minutes), href: c.href(id) }] : []),
      ].slice(0, 3),
      chart: { kind: 'columns', parts },
      foot: [`returned ${d.counts.returned} of ${delivered} delivered`, asksText(d)],
      ...(d.asks ? {} : { notMeasured: [d.asksReason ?? 'asks'] }),
      zero: d.open.length === 0 && letters === 0 && d.asks?.unanswered === 0,
    })
  }
  if (id === 'station-doorbell') {
    const b = bellOf(c)
    if (b.reason) return base(id, c, { size: 'm', main: { value: '–', unit: '' }, say: b.reason, state: 'unmeasured' })
    const seatedQuiet = b.rows.filter(r => r.seat && !r.busy)
    const oldest = b.rows.find(r => !r.busy)
    const chart: CardChart = { kind: 'dots', parts: b.rows.map(r => ({ key: r.busy ? 'doing' : 'grey-2', ring: Boolean(r.seat), title: `${threadName(r)}: ${r.unread} unread, oldest ${waitText(r.waiting_minutes)}${r.busy ? ' · busy' : ' · no sign of life'}` })), left: `${b.quiet + b.off} quiet`, right: `${b.busy} busy` }
    return base(id, c, {
      size: 'm',
      counted: { stops: seatedQuiet.map(r => ({ text: threadName(r), seconds: r.waiting_minutes * 60, who: threadName(r), say: `${threadName(r)} has had mail for ${waitText(r.waiting_minutes)} and shows no sign of life`, note: `${r.unread} unread` })), called: 'silent with mail' },
      main: { value: String(b.quiet), unit: 'silent with mail' },
      say: b.quiet ? `${b.quiet} session${b.quiet === 1 ? ' has' : 's have'} mail and no sign of life; oldest ${waitText((seatedQuiet[0] ?? oldest)!.waiting_minutes)}${b.off ? `; ${b.off} more in no seat` : ''}` : b.off ? `every seat reads its mail; ${b.off} in no seat ${b.off === 1 ? 'does' : 'do'} not` : b.busy ? `${b.busy} busy sessions have mail waiting; none is silent` : 'every letter is read within 30 min',
      exceptions: seatedQuiet.slice(0, 2).map(r => ({ key: 'idle' as const, text: `${threadName(r)}: ${r.unread} unread`, aside: waitText(r.waiting_minutes), href: c.href(id) })),
      chart,
      zero: b.rows.length === 0,
    })
  }
  if (id === 'station-hints') {
    const h = hintsOf(c)
    const ranked = h.refusals ? [...h.refusals].sort((a, b) => b[1] - a[1]) : []
    const hintTotal = h.hints?.total ?? null
    // The two rules whose refusals rose most over the window before, by the read's own counts: no threshold here.
    const was = (k: string) => h.before?.get(k) ?? 0
    const rose = h.before ? ranked.filter(([k, n]) => n > was(k)).sort((a, b) => b[1] - was(b[0]) - (a[1] - was(a[0]))).slice(0, 2) : []
    // At most three rules and one hint by name, the rest as others: eight columns' words ran into each other at 1440 too
    // (design review 12-05 #5; design re-review 6131e356).
    const rest = (xs: [string, number][], n: number, key: Mark, what: string): ChartPart[] => {
      const shown = xs.slice(0, n).map(([k, v]) => ({ key, label: k, value: v, title: `${what} ${k}: ${v}${what === 'refused' && h.before ? `, before ${h.before.get(k) ?? 0}` : ''}` }))
      const others = xs.slice(n)
      return others.length ? [...shown, { key, label: `+${others.length}`, value: others.reduce((a, [, v]) => a + v, 0), title: others.map(([k, v]) => `${k} ${v}`).join(', ') }] : shown
    }
    const hintRows = [...(h.hints?.kinds ?? [])].sort((a, b) => b.count - a.count).map(k => [k.hint.replace(/^(ledger|progress)-/, ''), k.count] as [string, number])
    const parts: ChartPart[] = [...rest(ranked, 3, 'grey-2', 'refused'), ...rest(hintRows, 1, 'doing', 'hint')]
    const ad = adoptionOf(c)
    const notMeasuredParts = [h.refusals ? null : `refusals: ${h.refusalsReason ?? 'not read'}`, h.hints ? null : h.hintsReason, ad ? null : 'whether a hint was followed: guard_hint_adoption_ratio not read'].filter((x): x is string => !!x)
    return base(id, c, {
      size: 'm',
      main: { value: h.total == null ? '–' : String(h.total), unit: `refusals · ${hintTotal == null ? (h.hintsReason && !h.hintsReason.startsWith('hints not read') ? `hints: ${h.hintsReason}` : 'hints not read') : `${hintTotal} hint${hintTotal === 1 ? '' : 's'}${h.hintsSince ? ` · ${h.hintsSince}` : ''}`}` },
      say: ranked[0] ? `${ranked[0][0]} refused ${ranked[0][1]} times` : h.refusals ? 'no refusal in the window' : 'refusals not read',
      // A rise is listed, not judged: the rows leave the card clear.
      state: 'clear',
      exceptions: rose.map(([k, n]) => ({ key: 'grey-2' as const, text: `${k}: ${n}, was ${was(k)}`, aside: `+${n - was(k)}`, href: c.href(id) })),
      ...(ad ? { side: [followedShort(ad)] } : {}),
      chart: parts.length ? { kind: 'columns', parts } : null,
      notMeasured: notMeasuredParts,
      ...(h.total == null && hintTotal == null ? { state: 'unmeasured' as const } : {}),
    })
  }
  if (id === 'station-lines') {
    const L = linesOf(c)
    if (!L.refused && !L.walls) return base(id, c, { size: 'm', main: { value: '–', unit: '' }, say: 'the per-line readings were not read', state: 'unmeasured' })
    const stopped = L.rows.filter(r => (r.refused ?? 0) + (r.walls ?? 0) > 0)
    const head = stopped[0]
    const part = (r: Lines['rows'][number]) => [r.refused ? `${r.refused} refused` : null, r.walls ? `${r.walls} walls` : null, r.misses ? `${r.misses} not found` : null].filter(Boolean).join(', ')
    return base(id, c, {
      size: 'm', scope: `every line · ${c.spec.days} d`,
      main: { value: String(stopped.length), unit: stopped.length === 1 ? 'line stopped' : 'lines stopped' },
      unread: [...(L.refused ? [] : ['refusals']), ...(L.walls ? [] : ['walls'])],
      say: head ? `${head.line} most: ${part(head)}` : 'no line was stopped in the window',
      chart: stopped.length ? { kind: 'columns', parts: stopped.slice(0, 6).map(r => ({ key: 'idle' as const, label: r.line, value: (r.refused ?? 0) + (r.walls ?? 0), title: `${r.line}: ${part(r)}` })) } : null,
      notMeasured: [
        ...(L.walls?.unseated ? [`walls of no seat: ${L.walls.unseated} of ${L.walls.total}`] : []),
        ...(L.misses ? [] : [`searches found nothing: ${L.misses_note ?? 'not read'}`]),
      ],
      zero: stopped.length === 0,
    })
  }
  if (id === 'station-law-text') {
    const l = lawOf(c)
    if (l.drift == null) return base(id, c, { size: 's', main: { value: 'not measured', unit: '' }, say: l.reason, state: 'unmeasured', notMeasured: [l.reason] })
    // So many off, and not of how many, is not yet a share of its goal.
    const of = l.of == null ? { state: 'unmeasured' as const, notMeasured: ['of how many landed rules: its scan does not say yet'] } : { state: l.drift ? 'watch' as const : 'clear' as const, gauge: { good: Math.max(0, l.of - l.drift), of: l.of, what: 'landed rules are where they say', was: null } }
    return base(id, c, { size: 's', ...of, main: { value: String(l.drift), unit: 'rows off the law' }, say: l.of == null ? 'its scan does not say yet of how many landed rules' : l.drift ? 'rules marked landed whose file or section is gone' : 'every landed rule is where it says', exceptions: l.rows.slice(0, 3).map(r => ({ key: 'idle' as const, text: clip(r.text, 50), aside: '', href: c.href(id) })), zero: l.drift === 0 })
  }
  // station-conclusion
  const d = deskOf(c), b = bellOf(c), l = lawOf(c)
  const letters = d.letters?.unread ?? 0
  const asksOpen = d.asks?.unanswered ?? 0
  const waits = d.open.length + letters + asksOpen
  const oldestMin = Math.max(d.open[0] ? minutes(d.open[0].at, c.now) : 0, d.letters?.waiting_minutes ?? 0, asksOpen && d.asks?.open_oldest_seconds != null ? Math.round(d.asks.open_oldest_seconds / 60) : 0)
  const oldest: CardException[] = [
    ...d.open.map(t => ({ min: minutes(t.at, c.now), e: { key: (minutes(t.at, c.now) > 60 ? 'idle' : 'waiting') as Mark, text: `${clip(t.summary, 40)}`, aside: `${waitText(minutes(t.at, c.now))} · from ${namer(c.src)(t.from)}`, href: c.href('station-desk') } })),
    ...(d.letters ? [{ min: d.letters.waiting_minutes, e: { key: (d.letters.waiting_minutes > 60 ? 'idle' : 'waiting') as Mark, text: `${d.letters.unread} letters unread`, aside: waitText(d.letters.waiting_minutes), href: c.href('station-desk') } }] : []),
  ].sort((a, b) => b.min - a.min).slice(0, 3).map(x => x.e)
  const unmeasured = [d.reason, d.asks ? null : d.asksReason, d.lettersRead ? null : 'the station\'s mail', b.reason, l.drift == null ? `law text: ${l.reason}` : null].filter((x): x is string => !!x)
  const conclusionParts: ChartPart[] = [
      { key: 'doing' as const, label: 'tasks', value: d.open.length, title: `${d.open.length} desk tasks open`, href: c.href('station-desk') },
      { key: 'todo' as const, label: 'letters', value: letters, title: `${letters} letters unread at the station`, href: c.href('station-desk') },
      d.asks
        ? { key: 'waiting' as const, label: 'asks unanswered', value: asksOpen, title: `${asksOpen} of ${d.asks.asked} asks this week unanswered`, href: c.href('station-desk') }
        : { key: 'none' as const, label: 'asks unanswered', value: 0, shown: 'not measured', title: d.asksReason ?? 'asks not read', href: c.href('station-desk') },
      ...(b.reason ? [] : [{ key: 'idle' as const, label: 'silent sessions', value: b.quiet, title: `${b.quiet} sessions have mail and no sign of life`, href: c.href('station-doorbell') }]),
      ...(b.reason ? [{ key: 'none' as const, label: 'silent sessions', value: 0, shown: 'not read', title: `doorbell not read: ${b.reason}`, href: c.href('station-doorbell') }] : []),
      l.drift == null
        ? { key: 'none' as const, label: 'law text', value: 0, shown: 'not measured', title: `law text: ${l.reason}`, href: c.href('station-law-text') }
        : { key: 'waiting' as const, label: 'rows off the law', value: l.drift, title: `${l.drift} rows off the law`, href: c.href('station-law-text') },
  ]
  return base(id, c, {
    size: 'hero',
    main: { value: String(waits), unit: `wait${waits === 1 ? 's' : ''} on the station` },
    say: waits ? `${d.open.length} task${d.open.length === 1 ? '' : 's'}, ${asksOpen} ask${asksOpen === 1 ? '' : 's'} and ${letters} letter${letters === 1 ? '' : 's'} wait on the station; oldest ${waitText(oldestMin)}` : 'nothing waits on the station',
    exceptions: oldest,
    // What waits, side by side: tasks, letters, silent sessions, the law text, each its own number with its dot. No bar:
    // tasks, letters and sessions are not parts of one whole, so a share of one bar read wrong (design re-review
    // 6131e356). One that could not be read says so in its place, never 0.
    chart: null,
    legend: conclusionParts,
    // The conclusion format v1's Interface line, the same words on every line's conclusion (capabilityBlocks).
    side: [interfaceLine(c.src.capabilities, STATION_SEAT).text],
    href: `#brief?preset=plan&line=${STATION_SEAT}`,
    ...(unmeasured.length ? { notMeasured: unmeasured } : {}),
  })
}

/** A services block the station's page shows as a card, worked out from the block the page built and the same reads. */
/** "ui 2 · trade 3 · platform 3": checkouts counted by the repository family their name starts with. */
function repoCounts(names: string[]): string {
  const n = new Map<string, number>()
  for (const x of names) { const k = x.replace(/^bifrost-/, '').split('-')[0]!; n.set(k, (n.get(k) ?? 0) + 1) }
  return [...n].map(([k, v]) => `${k} ${v}`).join(' · ')
}

export function serviceCard(b: Block, spec: BriefSpec, src: BriefSources, now = Date.now()): CardSummary | null {
  const c: StationCtx = { spec, src, now, href: x => `#brief?b=${x}` }
  const id = b.id as StationCardId
  if (b.id === 'services') return servicesCard(b, spec, c)
  if (b.id === 'services-current') {
    const s = currentSummary(spec, src)
    if (!s.reached) return base(id, c, { size: 'm', main: { value: '–', unit: '' }, say: b.empty ?? 'the lists of main or of the sessions were not read', state: 'unmeasured', scope: 'every session' })
    const seated = s.lacking.filter(x => x.seat)
    const lack = s.reached.reported - s.reached.full
    return base(id, c, {
      size: 'm', scope: 'every session', name: 'Hooks and skills reached',
      main: { value: `${s.reached.full}/${s.reached.reported}`, unit: 'complete' },
      gauge: { good: s.reached.full, of: s.reached.reported, what: 'sessions have every hook and skill main gives', was: null },
      chart: { kind: 'segments', parts: [{ key: 'done', label: 'complete', value: s.reached.full, title: `${s.reached.full} sessions have every hook and skill main gives` }, ...(lack ? [{ key: 'idle' as const, label: 'lacking', value: lack, title: `${lack} sessions lack one or more` }] : [])] },
      say: s.arrival ? `new hooks and skills reach a session in ${waitText(Math.round(s.arrival.median / 60))} (median)` : 'no new hook or skill timed yet',
      exceptions: seated.slice(0, 2).map(x => ({ key: 'idle' as const, text: `${x.seat}: lacks ${clip(x.lacks.join(', '), 40)}`, aside: '', href: c.href(id) })),
      ...(s.mcp ? { foot: [`MCP: ${s.mcp.current} current, ${s.mcp.behind} behind, ${s.mcp.unknown} unknown`] } : {}),
    })
  }
  if (b.id === 'services-reach') {
    const ck = b.rows.filter(r => r[1]?.text.startsWith('shared checkout ·'))
    const behind = ck.filter(r => r[2]?.tone === 'down'), owed = src.reach?.ok ? owedOf(src.reach.data) : null
    if (!ck.length) return base(id, c, { size: 'm', main: { value: '–', unit: '' }, say: 'no shared checkout reported its commits', state: 'unmeasured', scope: 'shared checkouts' })
    return base(id, c, {
      size: 'm', scope: 'shared checkouts', name: 'Checkouts vs main',
      ...(owed ? { counted: { n: owed.n, called: `commits ${owed.atLeast ? 'or more ' : ''}not where they go` } } : {}),
      main: { value: `${behind.length}/${ck.length}`, unit: 'behind main' },
      unread: src.reach?.ok ? Object.entries(src.reach.data.unreleased).filter(([, u]) => !u.ok || u.data.reason).map(([repo]) => repo) : [],
      chart: { kind: 'cells', bare: true, caption: repoCounts(ck.map(r => r[0].text)), parts: ck.map(r => ({ key: r[2]?.tone === 'down' ? 'idle' as const : 'done' as const, label: r[0].text.replace(/^bifrost-/, ''), sub: r[2]?.tone === 'down' ? `${r[2].text} behind` : 'main', title: `${r[0].text} on ${r[1].text.replace('shared checkout · ', '')}: ${r[2]?.text ?? ''}` })) },
      say: `${behind.length} of ${ck.length} shared checkouts lack commits on main`,
      exceptions: behind.slice(0, 2).map(r => ({ key: 'idle' as const, text: `${r[0].text} on ${r[1].text.replace('shared checkout · ', '')}: ${r[2].text} behind`, aside: r[3]?.text ?? '', href: c.href(id) })),
      zero: behind.length === 0,
    })
  }
  if (b.id === 'services-guard') {
    const n = b.rows.reduce((a, r) => a + (Number(r[1]?.text) || 0), 0)
    const top = b.rows[0]
    return base(id, c, {
      size: 's', scope: `${spec.days} d`,
      main: { value: b.rows.length ? String(n) : '–', unit: 'refusals' },
      say: top ? `${top[0].text} ${top[1].text}${top[2] ? `, before ${top[2].text}` : ''}` : (b.empty ?? 'none'),
      notMeasured: ['refused rightly or wrongly'],
      zero: n === 0,
    })
  }
  if (b.id === 'services-gaps') {
    // The searches that found nothing come from capability_misses (counted from 12-08 00:00 CT); the block's other rows
    // (asks to the station) stay not measured with the record that is missing.
    const m = missesSummary(spec, src)
    const rest = b.rows.slice(1).filter(r => r[1]?.text === 'not measured').map(r => `${r[0].text.toLowerCase()}: ${r[1]?.title ?? r[1]?.text ?? ''}`)
    if (!m || m.total == null) {
      // The reading's note names its start in UTC; the page says Chicago time.
      const note = m?.note ? ctNote(m.note) : undefined
      const why = [`searched for a capability, found none: ${note ?? MISSING.notFound}`, ...rest]
      return base(id, c, { size: 's', scope: `every agent · ${spec.days} d`, name: "Agents' misses", main: { value: 'not measured', unit: '' }, say: note ?? 'no record yet of what agents looked for and did not find', state: 'unmeasured', notMeasured: why })
    }
    const lineLabel = (l: string) => (l === 'no_seat' ? 'no seat' : l)
    // Medium once counted: a small card draws no exceptions, and the lines are the point (cards/Cards.tsx Small).
    return base(id, c, {
      size: m.byLine.length ? 'm' : 's', scope: `every agent · ${spec.days} d`, name: "Agents' misses",
      main: { value: String(m.total), unit: m.total === 1 ? 'search found nothing' : 'searches found nothing' },
      say: m.byHarness.length ? m.byHarness.map(([h, n]) => `${h} ${n}`).join(' · ') : 'no search came back empty',
      exceptions: m.byLine.slice(0, 3).map(([l, n]) => ({ key: 'idle' as const, text: `${lineLabel(l)}: ${n}`, aside: l === 'no_seat' ? 'upper bound' : '', href: c.href(id) })),
      ...(rest.length ? { notMeasured: rest } : {}),
      zero: m.total === 0,
    })
  }
  if ((KIND_CARDS as readonly string[]).includes(b.id)) return kindCard(b as Block & { id: KindCardId }, spec, c)
  return null
}

// ---- the kind blocks' cards (Brief spec v1.3 §1a, part C): each worked out from the table its block built, so card,
// table and text face say one count; a block that read nothing says why and is unmeasured, never 0 (LAW-8).

/** The first of the names a row lists, and how many more. */
const namedFirst = (list: string, n = 2): string => { const names = list.split(', ').filter(Boolean); return `${names.slice(0, n).join(', ')}${names.length > n ? ` +${names.length - n}` : ''}` }
const KIND_CARDS = ['services-tools', 'services-skills', 'services-hooks', 'services-can', 'services-actions', 'services-outcomes', 'services-users', 'services-lines'] as const
type KindCardId = (typeof KIND_CARDS)[number]

/** A count cell's number; null for a dash, a share or "not measured". */
const countOf = (x: Cell | undefined): number | null => (x && /^\d+$/.test(x.text) ? Number(x.text) : null)
const sumCol = (rows: Cell[][], i: number): number => rows.reduce((a, r) => a + (countOf(r[i]) ?? 0), 0)
const unread = (x: Cell | undefined): boolean => !!x && x.tone === 'muted' && x.text === 'not measured'

function kindCard(b: Block & { id: KindCardId }, spec: BriefSpec, c: StationCtx): CardSummary {
  const id = b.id
  const scope = `every agent · ${spec.days} d`
  const one = (rest: Partial<CardSummary> & Pick<CardSummary, 'main' | 'say'>) => base(id, c, { size: 's', scope, ...rest })
  if (!b.rows.length) {
    const why = b.empty ?? 'nothing read'
    // "no X in the window" is a measured zero; anything not read or not measured is not.
    return /not (read|measured)/.test(why) ? one({ main: { value: '–', unit: '' }, say: why, state: 'unmeasured' }) : one({ main: { value: '0', unit: '' }, say: why, zero: true })
  }
  const href = c.href(id)
  if (id === 'services-tools') {
    const named = b.rows.filter(r => r.length > 1)
    if (named.some(r => unread(r[1]))) return one({ main: { value: '–', unit: '' }, say: b.notes?.[0] ?? 'calls not measured', state: 'unmeasured' })
    const idle = b.rows.find(r => r.length === 1)
    const idleN = idle ? Number(idle[0]!.text.split(' ')[0]) || 0 : 0
    // A name called that the catalog does not hold (muted) is not one of its tools.
    const ours = named.filter(r => r[0]!.tone !== 'muted').length
    return one({
      main: { value: String(sumCol(named, 1)), unit: 'MCP calls' },
      gauge: { good: ours, of: ours + idleN, what: 'MCP tools were called', was: null },
      say: `${ours} tools called, ${idleN} not; most: ${named.slice(0, 3).map(r => `${r[0]!.text} ${r[1]!.text}`).join(' · ')}`,
      exceptions: idle ? [{ key: 'idle', text: `${idleN} tools not called`, aside: namedFirst(idle[0]!.sub ?? ''), title: idle[0]!.sub ?? '', href }] : [],
    })
  }
  if (id === 'services-skills') {
    const runsRead = !b.rows.some(r => unread(r[1]))
    const notRun = b.rows.filter(r => countOf(r[1]) === 0)
    return one({
      main: { value: String(b.rows.length), unit: 'skills' },
      ...(runsRead ? { gauge: { good: b.rows.length - notRun.length, of: b.rows.length, what: 'skills were run', was: null } } : {}),
      say: runsRead ? `${sumCol(b.rows, 1)} runs, ${b.rows.length - notRun.length} skills run` : 'runs not measured',
      exceptions: runsRead && notRun.length ? [{ key: 'idle', text: `${notRun.length} not run`, aside: '', title: notRun.map(r => r[0]!.text).join(', '), href }] : [],
      ...(runsRead ? {} : { notMeasured: ['runs per skill'] }),
    })
  }
  if (id === 'services-hooks') {
    const hosts = Math.max(...b.rows.map(r => countOf(r[1]) ?? 0))
    return one({ main: { value: String(b.rows.length), unit: 'hooks' }, say: `reported by up to ${hosts} host${hosts === 1 ? '' : 's'}`, notMeasured: ['runs per hook'] })
  }
  if (id === 'services-can') {
    const how = (t: string) => b.rows.filter(r => r[1]?.text === t).length
    const yours = b.rows.filter(r => r[2]?.text === 'yours').length
    return one({
      main: { value: `${how('direct')}/${b.rows.length}`, unit: 'run at once' },
      say: `${how('card')} become a card · ${how('Owner card')} an Owner card${yours ? ` · ${yours} yours` : ''}`,
    })
  }
  if (id === 'services-actions') {
    const tiers = new Map<string, number>()
    for (const r of b.rows) tiers.set(r[1]?.text ?? '?', (tiers.get(r[1]?.text ?? '?') ?? 0) + 1)
    const uses = b.columns.includes('Uses')
    return one({
      main: { value: String(b.rows.length), unit: 'platform actions' },
      say: [...tiers].sort().map(([t, n]) => `${t} ${n}`).join(' · '),
      ...(uses ? { side: [`${sumCol(b.rows, 3)} records this window`] } : { notMeasured: ['uses per action'] }),
    })
  }
  if (id === 'services-outcomes') {
    const done = sumCol(b.rows, 1), failed = sumCol(b.rows, 2), refused = sumCol(b.rows, 3)
    const parts: ChartPart[] = [
      { key: 'done', label: 'done', value: done, title: `${done} done` },
      ...(failed ? [{ key: 'you' as const, label: 'failed', value: failed, title: `${failed} failed` }] : []),
      ...(refused ? [{ key: 'idle' as const, label: 'refused', value: refused, title: `${refused} refused` }] : []),
    ]
    return one({
      main: { value: String(done + failed + refused), unit: 'action records' }, met: { good: done, of: done + failed },
      say: `${done} done · ${failed} failed · ${refused} refused`,
      chart: { kind: 'segments', parts },
      exceptions: b.rows.filter(r => (countOf(r[2]) ?? 0) > 0).slice(0, 3).map(r => ({ key: 'you' as const, text: `${r[0]!.text}: ${r[2]!.text} failed`, aside: '', href })),
    })
  }
  if (id === 'services-users') {
    return one({
      main: { value: String(sumCol(b.rows, 2)), unit: 'MCP calls' },
      say: b.rows.filter(r => (countOf(r[2]) ?? 0) > 0).map(r => `${r[0]!.text} ${r[3]!.text}`).join(' · '),
    })
  }
  // services-lines
  const unknown = b.rows.find(r => r[0]?.text === 'unknown'), lines = b.rows.filter(r => r !== unknown)
  return one({
    main: { value: String(sumCol(b.rows, 1)), unit: 'MCP calls' },
    say: `${lines.length} line${lines.length === 1 ? '' : 's'}; most: ${lines.slice(0, 3).map(r => `${r[0]!.text} ${r[1]!.text}`).join(' · ')}`,
    exceptions: unknown ? [{ key: 'idle', text: `no seat: ${unknown[1]!.text} calls`, aside: 'sessions that sit no seat', href }] : [],
  })
}

/** Each kind's own block, where its row in the services card goes. */
const SERVICE_KIND_BLOCK: Record<string, string> = { 'MCP tools': 'services-tools', Skills: 'services-skills', Hooks: 'services-hooks', 'Platform actions': 'services-actions' }

/** services in its summary form: what agents are given, kind by kind, and how much of it was used in the window. The
 *  numbers are the table's own cells (the services block built from the same reads), so card, table and text face say
 *  one count; a cell the block could not read stays "not measured", never 0 (LAW-8). */
function servicesCard(b: Block, spec: BriefSpec, c: StationCtx): CardSummary {
  const id = b.id as StationCardId
  const n = (cell: Cell | undefined): number | null => (cell && cell.tone !== 'muted' && /^\d+$/.test(cell.text) ? Number(cell.text) : null)
  const kinds = b.rows.map(r => ({ name: r[0]?.text ?? '', listed: n(r[1]), inUse: n(r[2]), uses: n(r[3]), row: r }))
  const listed = kinds.reduce((a, k) => a + (k.listed ?? 0), 0)
  if (!kinds.length || kinds.every(k => k.listed == null)) return base(id, c, { size: 'hero', scope: `every agent · ${spec.days} d`, name: 'Services for agents', main: { value: '–', unit: '' }, say: b.empty ?? 'the lists of tools, skills, hooks and actions were not read', state: 'unmeasured' })
  // A cell not measured is drawn as a dash with its reason on hover, and said once under the table (notMeasured):
  // the words did not fit a count column at 390 (local check 12-06 22:55 CT).
  const unread: string[] = []
  const cellOf = (x: Cell | undefined, kind: string, col: string): CardTableCell => {
    if (!x) return { text: '–', muted: true }
    if (x.tone === 'muted' && x.text === 'not measured') { unread.push(`${kind} ${col.toLowerCase()}${x.title ? `: ${x.title}` : ''}`); return { text: '–', muted: true, title: `not measured${x.title ? `: ${x.title}` : ''}` } }
    return { text: x.text, ...(x.title ? { title: x.title } : {}), ...(x.tone === 'muted' ? { muted: true } : {}) }
  }
  const COLS = ['Service', 'Listed', 'In use', 'Uses', 'Before']
  const tableRows = kinds.map(k => ({ id: k.name, href: `#brief?b=${SERVICE_KIND_BLOCK[k.name] ?? 'services'}`, cells: k.row.slice(0, 5).map((x, i) => (i === 0 ? { text: k.name } : cellOf(x, k.name, COLS[i]!))) }))
  const mcp = kinds.find(k => k.name === 'MCP tools')
  const acts = kinds.find(k => k.name === 'Platform actions')
  return base(id, c, {
    size: 'hero', scope: `every agent · ${spec.days} d`, name: 'Services for agents',
    main: { value: String(listed), unit: 'services for agents' },
    say: kinds.map(k => `${k.name} ${k.listed ?? '–'}`).join(' · '),
    side: [
      ...(mcp?.uses != null ? [`${mcp.uses} MCP calls this window`] : []),
      ...(acts?.uses != null ? [`${acts.uses} platform action records`] : []),
    ],
    table: { columns: COLS, rows: tableRows },
    ...(unread.length ? { notMeasured: unread } : {}),
    // The table's columns said in words, one short line each (the block's own source line ran past the card at 1280).
    lines: ['Uses: MCP calls · skill runs · hook refusals · action records', `Before: the ${spec.days} days before this window · a row opens that kind's own block`],
    href: c.href(id),
  })
}

/** The station blocks (Brief spec 3b). */
export const STATION = blockModule({ ids: STATION_BLOCKS, readings: STATION_READINGS, build: stationBlock, card: true })
