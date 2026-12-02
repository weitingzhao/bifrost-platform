import type { Block, Cell, Tone, Word } from '@bifrost/ui/city/cards'
import type { Panel } from '@bifrost/ui/city/content'
import type { LineageResponse } from '@/api/lineage'
import { linesActivity, quietLabel, type LineActivity } from '@/api/lineageActivity'
import { lineLanesHref } from '@/pages/shell/delivery/deliveryLanesModel'

/**
 * What each line did, on the City (the chief of staff's brief, 2026-11-22, ISSUE-61: the City shows, as the
 * Console does, what every line did lately and whether it went live, without asking anyone). Read from the lineage read
 * (GET /api/v1/lineage) and counted by `linesActivity`, the one function the Console's Commit lineage counts with,
 * over the same window it opens with (14 days): one number on both sides.
 *
 * Coming from the Console with a line picked (`sel=<session>` in the address), that line's row comes first, marked;
 * each row opens that line's lanes on Work → Delivery (`session=<session>`, the shared context's focus line), and a
 * picked line (`sel=<session>`) comes back here marked.
 *
 * Which domain a line sits is the seat roster's (the map line's live read, GET /api/v1/catalog/seats). When it is not
 * read, the lines stand on the city level only and a district says why; nothing is matched here by hand.
 */
export const LINES_DAYS = 14


/** One row of the seat roster, in the shape Crew fixed (2026-11-23, m_01M84GG2…); served by the map's scan. */
export type RosterSeat = {
  id: string
  name?: string
  kind: string
  harness?: string
  session?: string
  run_key?: string
  domain_id: string | null
  also_domain_ids?: string[]
  ended?: string | null
}
/** The lineage read, and the platform's cut for "moving" (GET /agentrt/seats thresholds.line_active_hours; null: not read). */
export type LinesRead = { data?: LineageResponse; error?: unknown; activeHours?: number | null }
export type RosterRead = { data?: RosterSeat[]; error?: unknown }

/** How long since a line moved: moving (ok) or quiet (boundary: not a fault, the line's own pace; never unknown, which means not read). */
// Written short ("<1h", "5h", "3d"), the words in its title (2026-11-25, PROD at 390: "within the hour" took three
// lines and pushed the PROD column off the card).
export const paceOf = (l: LineActivity): { text: string; tone: Tone; title?: string } =>
  l.quietHours == null ? { text: 'unknown', tone: 'unknown' }
    : l.movingToday == null ? { text: shortPace(l.quietHours), title: `${quietLabel(l.quietHours)}; moving not judged: the platform's active cut was not read`, tone: 'unknown' }
      : { text: shortPace(l.quietHours), title: quietLabel(l.quietHours), tone: l.movingToday ? 'ok' : 'boundary' }

const shortPace = (h: number): string => h < 1 ? '<1h' : h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`

/** The domains a session sits, by the roster (a session may sit two seats, so two domains). */
export function domainsOf(roster: readonly RosterSeat[], session: string): string[] {
  const out = new Set<string>()
  for (const s of roster) {
    if (!session || s.session !== session) continue
    if (s.domain_id) out.add(s.domain_id)
    for (const d of s.also_domain_ids ?? []) out.add(d)
  }
  return [...out]
}

function nameCell(r: LineActivity, focus: string | undefined, domainsOf?: (r: LineActivity) => Word[]): Cell {
  const name: Word = { text: r.title, title: r.session, ...(r.session === focus ? { mark: { text: 'picked' } } : {}) }
  return domainsOf ? { lines: [name, ...domainsOf(r)] } : name
}

const whyOf = (e: unknown) => e instanceof Error ? e.message : e ? String(e) : 'reading'

/** A line's domains, said under its name (not a column of their own: six columns do not fit a phone's card). */
function table(rows: LineActivity[], focus?: string, domainsOf?: (r: LineActivity) => Word[]): Block {
  // Newest first (linesActivity's order); the line picked in the Console first of all.
  const ordered = focus ? [...rows.filter(r => r.session === focus), ...rows.filter(r => r.session !== focus)] : rows
  return {
    kind: 'table',
    head: [{ label: 'Line' }, { label: 'Moved' }, { label: 'Main', num: true }, { label: 'STG', num: true }, { label: 'PROD', num: true }],
    empty: `No line committed in the last ${LINES_DAYS} days`,
    rows: ordered.map(r => ({
      key: r.session,
      title: r.session,
      href: lineLanesHref(r.session),
      ghost: r.movingToday === false,
      cells: [
        nameCell(r, focus, domainsOf),
        paceOf(r), r.merged, r.stg, r.prod,
      ],
    })),
  }
}

const SOURCE = `From the lineage read (commit trailers on the Gitea mirror, recorded releases), the last ${LINES_DAYS} days, counted as the Console's Commit lineage counts them (by the furthest stage a commit reached: in PROD also counts as STG and merged). Moving: a commit within the platform's active cut (GET /agentrt/seats thresholds).`
const NO_ROSTER = 'Which domain each line sits is unknown: the seat roster (GET /api/v1/catalog/seats) is not read'

/** The city level's card: every line, newest first, with what it merged and how far it went. */
export function townLines(read: LinesRead, roster: RosterRead, now: Date, focus?: string): Block[] {
  if (!read.data) return [{ kind: 'note', text: `What the lines did is not known: ${whyOf(read.error)}` }]
  const activeHours = read.activeHours ?? null
  const rows = linesActivity(read.data.threads, now, activeHours)
  const moving = rows.filter(r => r.movingToday).length
  const seats = roster.data
  const col = seats ? (r: LineActivity): Word[] => {
    const ds = domainsOf(seats, r.session)
    return ds.length > 0 ? ds : [{ text: 'no seat', tone: 'unknown' }]
  } : undefined
  const missing = focus && focus.startsWith('local_') && !rows.some(r => r.session === focus)
  return [
    activeHours != null
      ? { kind: 'facts', rows: [{ label: 'Moving', value: { text: moving, tone: 'ok' }, note: `committed in the last ${activeHours} h` }, { label: 'Quiet', value: rows.length - moving, note: `of ${rows.length} lines with commits in ${LINES_DAYS} days` }] }
      : { kind: 'facts', rows: [{ label: 'Moving', value: { text: '?', tone: 'unknown' }, note: "the platform's active cut (GET /agentrt/seats) is not read" }, { label: 'Lines', value: rows.length, note: `with commits in ${LINES_DAYS} days` }] },
    ...(missing ? [{ kind: 'note' as const, text: `The line picked in the Console committed nothing in the last ${LINES_DAYS} days.` }] : []),
    table(rows, focus, col),
    { kind: 'note', text: seats ? SOURCE : `${SOURCE} ${NO_ROSTER}${roster.error ? ` (${whyOf(roster.error)})` : ''}.` },
  ]
}

/** A district's card: the lines that sit its domain, by the roster; said plainly when the roster is not read. */
export function districtLines(read: LinesRead, roster: RosterRead, id: string, now: Date): Block[] {
  if (!roster.data) return [{ kind: 'note', tone: 'unknown', text: `${NO_ROSTER}${roster.error ? ` (${whyOf(roster.error)})` : ''}. The lines are on the city level.` }]
  if (!read.data) return [{ kind: 'note', text: `What the lines did is not known: ${whyOf(read.error)}` }]
  const sessions = new Set(roster.data.filter(s => s.session && (s.domain_id === id || (s.also_domain_ids ?? []).includes(id))).map(s => s.session!))
  if (sessions.size === 0) return [{ kind: 'note', text: 'No seat in the roster sits this domain.' }]
  const rows = linesActivity(read.data.threads, now, read.activeHours ?? null).filter(r => sessions.has(r.session))
  const silent = [...sessions].filter(s => !rows.some(r => r.session === s))
  return [
    table(rows),
    ...(silent.length > 0 ? [{ kind: 'note' as const, text: `${silent.length} seat${silent.length === 1 ? '' : 's'} of this domain committed nothing in ${LINES_DAYS} days.` }] : []),
    { kind: 'note', text: SOURCE },
  ]
}

export const linesPanel = (read: LinesRead, roster: RosterRead, now: Date, focus?: string): Panel =>
  ({ id: 'lines', title: `Lines · ${LINES_DAYS} days`, dock: 'right', cards: townLines(read, roster, now, focus) })

export const districtLinesPanel = (read: LinesRead, roster: RosterRead, id: string, now: Date): Panel =>
  ({ id: 'lines', title: 'Lines in this domain', dock: 'right', cards: districtLines(read, roster, id, now) })
