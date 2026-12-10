/*
 * A block's summary form (the card): the same four things for every block, so the page, the text face and the block
 * registry say one shape. main is the one number, say the one sentence, state how it stands, exceptions the 0 to 3
 * rows that want someone, each a link to its row in the block's full form. The block works its summary out from its
 * own reads; the page only lays the cards out (card standard, plan-page-story step 3).
 */

import { BLOCK_GOAL } from '../blockRegistry'

/** The six state words, the only colours a card uses (card standard 4). */
export const CARD_STATES = ['you', 'idle', 'waiting', 'doing', 'todo', 'done'] as const
export type CardState = (typeof CARD_STATES)[number]
export const CARD_STATE_WORD: Record<CardState, string> = {
  you: 'Waiting on you', idle: 'Nobody moving', waiting: 'Waiting on others', doing: 'Being done', todo: 'Not started', done: 'Done',
}
/** A mark with no state: a share of something that is not a state, drawn in grey (card standard 4). */
export type Mark = CardState | 'grey-1' | 'grey-2' | 'grey-3' | 'none'

/** One mark of a chart: its value, its word, and the hover text that says it whole. */
export type ChartPart = { key: Mark; label: string; value: number; title: string; href?: string; /** Said in place of the number (a part not read: "not measured"). */ shown?: string; /** The bar's stage it sits in (a group of the plan page's order); parts of one stage sit together under its heading. */ stage?: string }

/** The small chart, shaped like the data (card standard 5). */
export type CardChart =
  /** Counts by state: one column each, the value on its cap. */
  | { kind: 'columns'; parts: ChartPart[] }
  /** A whole in parts: one bar, a segment each, 2px apart. */
  | { kind: 'segments'; parts: ChartPart[]; tall?: boolean }
  /** A share as cells: one per thing counted (a close condition), its word inside. */
  | { kind: 'cells'; parts: { key: Mark; label: string; sub: string; title: string }[]; /** No text in the cells (names go to the hover title) and one line under them. */ bare?: boolean; caption?: string }
  /** A set of sessions: a dot each; ring marks letters waiting unread. */
  | { kind: 'dots'; parts: { key: Mark; ring: boolean; title: string }[]; left: string; right: string }
  /** A time series: one column a day, the value on the highest and the last. */
  | { kind: 'days'; parts: { label: string; value: number; title: string }[] }
  /** Moments in a window: a tick each, newest right. */
  | { kind: 'ticks'; parts: { minutesAgo: number; title: string }[]; spanMinutes: number }
  /** Steps: a ring each, filled by its share; the last may be a dashed one to come. */
  | { kind: 'steps'; parts: { label: string; sub: string; share: number | null; title: string; href?: string }[] }
  /** One line of words in a state's colour mark (a note still holding, or not). */
  /** A timeline from start to end (ISO), today on it, and marks at their dates (each row's until). */
  | { kind: 'span'; start: string; end: string; now: number; marks: { at: string; key: Mark; title: string }[] }
  | { kind: 'line'; key: Mark; text: string; /** The sentence whole, on hover. */ title?: string }
  /** A git graph (the CI report's merges, CI line m_01M97QKVJ4): a lane a repository and one a branch under it, a row a
   *  commit newest first, a branch's commits hollow; `more` rows past the drawn ones, said under it as +N. */
  | { kind: 'graph'; lanes: { key: string; group: number; branch: boolean; title: string }[]; rows: { lane: number; text: string; repo: string; aside: string; title: string }[]; more: number; href: string }

export type CardException = { key: Mark; text: string; aside: string; href: string; /** What shows on hover instead of text and aside (the names a count stands for). */ title?: string }

/** A group of the block's rows, named on the card (the items card lists every open item, by group). */
export type CardGroup = { /** Unique within its section (two mixed groups may share a key). */ id?: string; key: CardState; label: string; /** The label in full, when it is cut. */ title?: string; count: number; href: string; /** The part of the card it sits in (Holds closing R3); a new section starts with its heading. */ section?: string; sectionNote?: { text: string; owed?: string }; /** The group mixes states (the page's order is not by state): its heading draws no dot, each chip draws its own. */ mixed?: boolean; chips: { id: string; text: string; aside: string; other: boolean; title: string; /** Its row in the full form. */ href?: string; /** Its own state, in a mixed group. */ key?: CardState }[] }

/** One cell of a card's table: words, the state mark beside them, hatched (a state told apart by shape, not hue), or a
 *  field the reads do not carry yet (drawn dashed, "not measured · <field>"). */
export type CardTableCell = { text: string; title?: string; mark?: Mark; hatch?: boolean; owed?: boolean; muted?: boolean; href?: string; /** A mark drawn as its text in the mark's colour, no dot (the punch list's tick). */ tick?: boolean; /** An empty box drawn by the stylesheet at the tick's size; the text stays for the text face. */ box?: boolean; /** The text's first word drawn as a small tag in a design-system role; the rest in the secondary colour. */ chip?: { role: 'success' | 'danger' | 'warning' | 'neutral'; word: string }; /** The text wraps in its cell instead of being cut (Delivered's state, with where a past round's item went). */ wrap?: boolean }
/** A table under the hero's number: one row per thing it counts (a close condition), its columns named once. */
export type CardTable = {
  columns: string[]
  /** Column widths other than the tick list's (tick, item, state, until): goals, a name first and three short columns;
   *  list, an item, what it waits for, a date; matrix, a row's name then equal columns whose cells wrap, never cut
   *  (the SDK's layers × questions); breakdown, a kind, its count, whose and how to fix, each cell one line cut to its
   *  width with its title whole (the SDK card's count broken down); ladder, the same for a half-row card's probes
   *  (question, probe, has, right, measured). */
  layout?: 'goals' | 'list' | 'matrix' | 'breakdown' | 'ladder'
  /** A row with group is a heading over the rows after it (a standard over its items), spanning every column. */
  rows: { id: string; cells: CardTableCell[]; href?: string; /** The group row this row sits under, when that group folds. */ under?: string; group?: { text: string; aside?: string; title?: string; href?: string; link?: string; /** Folded at first: its rows show on a click. */ fold?: boolean; /** The group's state colour, drawn as a dot before its name. */ mark?: Mark } }[]
  /** Under the table: every word its columns use, each with what it means, and one line on how to read them. */
  legend?: { note: string; groups: { head: string; words: { word: string; means: string }[] }[]; /** The words fold into one line at every width; the note stays. */ fold?: boolean }
}

export type CardSize = 'hero' | 'list' | 'm' | 's' | 'clear'
/** The widget families (VISUAL-LANGUAGE.md, Widgets): S 1×1, M 2×1, L 3×2, XL 6×2 at six columns; cardLayout.CELLS
 *  has them at four and two. */
export type Family = 'S' | 'M' | 'L' | 'XL'

/** One line beside a card's number: text, or text with where it goes on a click. */
export type CardSide = string | { text: string; href: string }
export const sideText = (s: CardSide) => (typeof s === 'string' ? s : s.text)

/** How well a card's thing stands, read in one look: the share that is good (more is always better), of what, and what
 *  it was before it last changed. The card's number is the share (gaugeMain), its colour the grade's. was null: the
 *  system keeps no earlier value, and the card says so. */
export type CardGauge = { good: number; of: number; /** What was counted ("tests passed"). */ what: string; was?: { good: number; of: number; since: string } | null }
export const isGraded = (g: Pick<CardGauge, 'of'>) => g.of > 0
/** One rule for every card, so a word means the same on all of them. */
export const GRADE_RULE = 'green at 100%, yellow from 80%, red below'
export function gradeOf(g: Pick<CardGauge, 'good' | 'of'>): { word: 'Healthy' | 'Fair' | 'Poor'; key: CardState } {
  const s = g.of ? g.good / g.of : 1
  return s >= 1 ? { word: 'Healthy', key: 'done' } : s >= 0.8 ? { word: 'Fair', key: 'idle' } : { word: 'Poor', key: 'you' }
}
/** The share in words; never 100% while something is still short. */
export function shareText(g: Pick<CardGauge, 'good' | 'of'>): string {
  const p = g.of ? (g.good / g.of) * 100 : 100
  return `${Math.min(100, Math.floor(p + 1e-9))}%`
}
/** Where it came from: up or down from what it was. */
export function movedText(g: CardGauge): { text: string; dir: 'up' | 'down' | 'none' } | null {
  if (g.was === undefined) return null
  if (!g.was) return { text: 'no earlier value kept yet', dir: 'none' }
  const up = g.good / (g.of || 1) >= g.was.good / (g.was.of || 1)
  // Two shares that round alike say nothing: the counts then.
  const from = g.was.of !== g.of && shareText(g.was) === shareText(g) ? `${g.was.good} of ${g.was.of} → ${g.good} of ${g.of}` : g.was.of === g.of ? `${g.was.good} → ${g.good}` : `${shareText(g.was)} → ${shareText(g)}`
  return { text: `${from} since ${g.was.since}`, dir: up ? 'up' : 'down' }
}
/** Now over the goal. */
export const fracText = (g: Pick<CardGauge, 'good' | 'of'>) => `${g.good} / ${g.of}`
/** How much nearer the goal than before (+) or further (-), in places; null when nothing was kept. */
export function movedBy(g: CardGauge): { text: string; dir: 'up' | 'down' | 'none'; title: string } | null {
  if (!g.was) return null
  const n = g.was.of - g.was.good - (g.of - g.good)
  return { text: n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0', dir: n > 0 ? 'up' : n < 0 ? 'down' : 'none', title: movedText(g)!.text }
}
export const gaugeMain = (g: Pick<CardGauge, 'good' | 'of'>): CardSummary['main'] => ({ value: shareText(g), unit: '', tone: gradeOf(g).key, grade: gradeOf(g).word })

/** One step of what is going on now: how many are at it, and each with how long. bad: a step nothing should be at. */
export type FlowLane = { label: string; live?: boolean; bad?: boolean; rows: { id: string; text: string; aside: string; title?: string; href?: string }[] }

/** A widget alone, drawn the way its kind is read (KindFace); what the block has no reading for is left out. */
export type KindFace =
  /** Now: things at stations, in order. seconds: how long at this one, as of at. */
  | { kind: 'stations'; at: string; stations: string[]; runs: { id: string; text: string; title?: string; station: number; seconds: number | null; /** What it is at, in its own words. */ note?: string | undefined; state: 'moving' | 'waiting' | 'stopped' }[]; /** The states in this thing's own words. */ words?: Record<'moving' | 'waiting' | 'stopped', string>; /** Said when nothing is at any station. */ none?: string }
  /** Health: measures by day. limit and side: the normal range is above or under it; null: none is set. */
  | { kind: 'vitals'; rows: { id: string; name: string; normal: string | null; limit: number | null; side: 'above' | 'under'; points: { label: string; value: number | null; text?: string }[]; value: string; out: boolean }[] }
  /** Build: work in time (ms); end null: no finish date. due: when the whole is due. */
  | { kind: 'timeline'; now: number; due: number | null; rows: { id: string; text: string; title?: string; start: number; end: number | null; state: 'doing' | 'todo'; aside: string }[] }
  /** Debt: how long each has been owed. what: what a row is. */
  | { kind: 'ageing'; what: string; rows: { id: string; text: string; title?: string; seconds: number; age: string }[] }

export type CardSummary = {
  /** The registered block id (plan-items). */
  id: string
  /** Still reading these (what each read reads; BRIEF-SPEC 5j): the frame draws the card's place with its name and a
   *  placeholder, and says how long it has waited; the card's own face comes when they answer. */
  reading?: string[]
  name: string
  /** The short name the Summary row's tab shows, 14 characters at most (BRIEF-SPEC 5e); absent: name. */
  tab?: string
  /** What it counts: G2 › R2, whole line, whole line · 30 d. */
  scope: string
  /** When it was worked out (ISO), and how often the page works it out again ("60 s", "when written"). */
  at: string | null
  every: string
  /** pct: a share drawn beside the unit, as loud as the number (Delivered's "on PROD · 67%"). */
  main: { value: string; unit: string; pct?: string; /** The number's colour, one of the state colours: green all well, yellow something stalled or waiting, red something wants someone. Grey or none: plain. */ tone?: Mark; /** The number is a verdict, and this is its word (Poor, Fair, Healthy): its colour says how good, not what state some work is in, so nothing reads it as Waiting on you or Nobody moving. */ grade?: string; /** A short line beside the number (a past round's count left undelivered). */ aside?: string }
  say: string
  /** What the chart counts, over it where a second chart stands beside it. */
  chartName?: string
  /** What is going on now, step by step (a Now band draws the lanes of its cards side by side). */
  flow?: FlowLane[]
  /** How the widget is drawn alone, in its kind's shape. */
  face?: KindFace
  /** How well it stands (CardGauge); its card's main comes from gaugeMain. */
  gauge?: CardGauge
  /** How many of all it looked at are as its registry goal says, for a card whose number is another one: what it counts
   *  for in Health. */
  met?: { good: number; of: number }
  /** A small link in the head's right corner, next to the time (Delivered's "verify N% ›"). */
  link?: { text: string; href: string; title?: string }
  /** clear: nothing to watch; watch: has exceptions; unmeasured: the number could not be read. */
  state: 'clear' | 'watch' | 'unmeasured'
  /** Something of it is broken now, in a word that follows "is" (degraded, failing): the one thing that puts a widget of
   *  its goal in the red; short of a goal is not it. */
  fault?: string
  exceptions: CardException[]
  chart: CardChart | null
  /** The full form, where the card's › and its number go. */
  href: string
  /** The system's numbers, or the line's own words (a note): drawn dashed and marked LINE. */
  source: 'system' | 'line'
  /** A medium card that takes half the row, its exceptions beside the number (a card whose rows are its answer). */
  wide?: boolean
  /** The card's words wrap rather than cut (its name, its exceptions' titles and asides) and its grid row grows to
   *  hold them: for cards that name a repository, a step or a whole question (the CI report, CI line m_01M97EN5). */
  fit?: boolean
  /** The size the block asks for when it has no exceptions; exceptions make a small card medium. */
  size: CardSize
  /** The family the block draws this card in; left out, the frame takes it from size (cardLayout.familyOf). */
  family?: Family
  /** A number that is 0 with nothing else to say folds into the All clear row. */
  zero?: boolean
  /** What keeps the foot row from reading All clear (task m_01M96ZKZWB: items not delivered); it leads that row instead. */
  notClear?: { text: string; title?: string; href?: string }
  /** Lines under the number: beside it on a hero or a list, under its sentence on a medium card. */
  /** A line may carry where it goes (a conclusion's Interface line → line-capabilities, conclusion format v1). */
  side?: CardSide[]
  /** The line's newest brief note (put_brief_note line=<seat>): its own words under the card's, drawn dashed and marked
   *  LINE, never in main, say or the system's numbers (conclusion format v1). by: its seat, or the thread that wrote it. */
  lineNote?: { text: string; by: string; at: string }
  legend?: ChartPart[]
  /** Each legend value drawn in its own state's colour (good green, problem yellow, bad red): a legend of states, not counts. */
  legendTone?: boolean
  /** The bar and its legend sit beside the number, over the table, so the colours are read before the rows (board card rules). */
  keyFirst?: boolean
  second?: { name: string; aside: string; chart: CardChart; legend: string[] }
  foot?: string[]
  groups?: CardGroup[]
  /** The hero's rows (Closes when: one per standard) and the lines under them. */
  table?: CardTable
  /** A small chart beside the hero's number, under its side lines (Closes when's timeline). */
  beside?: CardChart
  lines?: string[]
  /** Fields the reads do not carry yet, each drawn once as a dashed chip "not measured · <field>", never as 0. */
  owed?: string[]
  /** Numbers the block could not read from any reading (said on the card and in the text face). */
  notMeasured?: string[]
  /** Links that narrow what the card lists (the owed page's source, due and line); on: the one the address keeps. */
  filters?: { label: string; href: string; on: boolean }[]
}

/** The size a card is drawn at: exceptions make a small card medium; a zero with nothing to say folds away. */
export function sizeOf(c: CardSummary): CardSize {
  if (c.size === 'hero' || c.size === 'list') return c.size
  if (c.zero && c.exceptions.length === 0) return 'clear'
  // A small card that cannot be read folds into the foot row too, under Not measured (card standard 6; design review 12-05 #2).
  if (c.size === 's' && c.state === 'unmeasured' && c.exceptions.length === 0) return 'clear'
  if (c.exceptions.length > 0) return 'm'
  return c.size
}

/** The card in one line of text (as=text, get_brief): the same four things the card draws. */
/** It has a goal and no number against it yet: no share, and its own state judges something else, so nothing says clear. */
export const notJudged = (c: Pick<CardSummary, 'id' | 'gauge' | 'reading' | 'source'>) => !c.gauge && !c.reading?.length && c.source !== 'line' && BLOCK_GOAL.has(c.id)
export function cardText(c: CardSummary): string {
  // Still reading: the page draws the place and says so; an empty number with a state would read as a verdict (5j).
  if (c.reading?.length) return `${c.name} · still reading (${c.reading.join(', ')})`
  const unjudged = notJudged(c)
  const head = `${c.name} [${c.scope}] ${unjudged ? `not measured · goal: ${BLOCK_GOAL.get(c.id)} · ` : ''}${c.gauge ? `${shareText(c.gauge)} · ${fracText(c.gauge)} ${c.gauge.what}${BLOCK_GOAL.has(c.id) ? ` · goal: ${BLOCK_GOAL.get(c.id)}` : ''}${movedBy(c.gauge) ? ` (${movedBy(c.gauge)!.text}: ${movedBy(c.gauge)!.title})` : ''}` : `${c.main.value}${c.main.unit ? ` ${c.main.unit}` : ''}${c.main.pct ? ` · ${c.main.pct}` : ''}`}${c.main.aside ? ` · ${c.main.aside}` : ''}${c.link ? ` · ${c.link.text}` : ''} · ${c.say} · ${unjudged && c.state === 'clear' ? 'not measured' : c.state}${c.source === 'line' ? ' · the line\'s own words' : ''}`
  // The lines the page draws beside the number carry numbers too (the CI conclusion's median main → PROD).
  const side = c.side?.length ? `\n  ${c.side.map(sideText).join(' · ')}` : ''
  // A legend of states (legendTone) is numbers too: the sides of a conclusion and how each stands.
  const states = c.legendTone && c.legend?.length ? `\n  ${c.legend.map(p => `${p.label} ${p.shown ?? p.value}`).join(' · ')}` : ''
  const ex = c.exceptions.map(e => `\n  ! ${e.text}${e.aside ? ` (${e.aside})` : ''}`).join('')
  const nm = c.notMeasured?.length ? `\n  not measured: ${c.notMeasured.join('; ')}` : ''
  // A board's groups as the page draws them: each heading, its rows shown, its "+N more"; rows under a fold stay folded.
  const table = c.table ? c.table.rows.filter(r => !r.under).map(r => (r.group ? `\n  [${r.group.mark ? `${r.group.mark}: ` : ''}${r.group.text}]` : `\n  ${r.cells.map((x, i) => `${c.table!.layout === 'matrix' && i > 0 ? `${c.table!.columns[i]}: ` : ''}${x.owed ? `not measured · ${x.text}` : x.text}`).join(' | ')}`)).join('') : ''
  const lines = (c.lines ?? []).map(l => `\n  ${l}`).join('')
  const owed = c.owed?.length ? `\n  not measured: ${c.owed.join('; ')}` : ''
  const note = c.lineNote ? `\n  the line's own words (${c.lineNote.by}${c.lineNote.at ? `, ${c.lineNote.at.slice(0, 16).replace('T', ' ')}Z` : ''}): ${c.lineNote.text}` : ''
  return head + states + side + ex + table + lines + nm + owed + note
}
