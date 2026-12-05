import { type Block, type Cell, type Read, muted, notMeasured } from './briefCells'
import { type OwnerRequest, askerSession } from './ownerBlocks'
import { type PlanGroup, type PlanItem, type Rollup, type SegState, type LedgerDay, barOf, daysOf, daysText } from './planView'

/*
 * One line's blocks (line=<seat id>). line-plan: the line's ledger items, each with the state the platform computes
 * from the commits whose Work trailer names the item and from the audit's conclusions. Titles, texts and decisions
 * are the line's own words and are marked so; an item with no Work key has no evidence, so its state is not measured,
 * and what the line itself wrote about it is never shown as a fact.
 */

export const LINE_BLOCKS = ['lines-plan', 'line-plan', 'needs-owner', 'line-alive'] as const
export type LineBlockId = (typeof LINE_BLOCKS)[number]

export type LedgerEntry = {
  id: string
  kind?: string
  title: string
  text?: string
  work?: string[]
  since?: string
  /** When the item's newest version was written (since is the first write). */
  changed_at?: string
  version?: number
  status?: string
  status_reason?: string
  until?: string
  waiting_on?: string
  wait?: { what?: string; since?: string; escalate_to?: string }
  progress?: { done: number; total: number; unit: string } | null
}

export type LedgerStandard = { id: string; title: string; reading?: { name?: string; value?: number | null; target?: number; unit?: string; status?: string; reason?: string } }

/** GET /api/v1/agentrt/ledger/lines/{line}: one line's goal, standards, items, done items and decisions. */
export type LedgerLine = {
  id: string
  goal?: string
  standards?: LedgerStandard[]
  items?: LedgerEntry[]
  done?: { count?: number; recent?: LedgerEntry[] }
  decided?: LedgerEntry[]
  rollup?: Rollup
  /** How many days back the lineage looks for commits naming a Work key. */
  window_days?: number
  /** Each day's moves, oldest first, when the read asked ?days=N. */
  daily?: LedgerDay[]
  computed_at?: string
}

/** The days of moves a plan block asks for: the ledger answers daily[] for them, oldest first, ending today. */
export const PLAN_DAYS = 7
export const ledgerPath = (line: string) => `/api/v1/agentrt/ledger/lines/${encodeURIComponent(line)}?days=${PLAN_DAYS}`

export function ledgerOf(body: unknown): LedgerLine {
  const o = body as LedgerLine | null
  if (o == null || typeof o !== 'object' || typeof o.id !== 'string') throw new Error('ledger: unexpected answer')
  return o
}

const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

/** How long ago, said short: minutes, hours, then days. */
export function agoText(at: string, now: number): string {
  const m = Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}

// The order states are listed in: what needs a look first.
const ORDER: Record<string, number> = { fail: 0, warn: 1, boundary: 2, pending: 3, unknown: 4, ok: 5, info: 6 }

/** What a waiting item waits on, as the line wrote it (the ledger's waiting_on, else its wait). */
const waitWhat = (e: LedgerEntry) => e.waiting_on ?? e.wait?.what
/** Whether the line wrote that it waits on the Owner: it names the Owner or a card (cards are the Owner's to approve). */
export const waitsOnOwner = (e: LedgerEntry) => /\bowner\b|card #?\d+/i.test(waitWhat(e) ?? '')

const clip = (t: string, n = 72) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

/** The platform's cards, newest 500 in summary (GET /api/v1/approvals?status=all&view=summary&limit=500). */
export const CARDS_PATH = '/api/v1/approvals?status=all&view=summary&limit=500'

/** The card an item says it waits on, as the platform has it: pending (on the Owner now), decided, expired, not
 *  found, or not read; whether the line's own session asked it. Nothing when the item names no card number. */
export type CardState = { number: number; text: string; pending: boolean } | { number: null; text: string; pending: false }

export function cardStateOf(e: LedgerEntry, cards: Read<OwnerRequest[]> | undefined, seatSession: string | null, now: number): CardState | null {
  const what = waitWhat(e) ?? ''
  const n = /card #?(\d+)/i.exec(what)?.[1]
  if (!n) return waitsOnOwner(e) ? { number: null, text: 'no card number written', pending: false } : null
  const number = Number(n)
  if (!cards) return { number, text: `card #${number}: not read`, pending: false }
  if (!cards.ok) return { number, text: `card #${number}: not read (${cards.reason})`, pending: false }
  const c = cards.data.find(x => x.number === number)
  if (!c) return { number, text: `card #${number}: not among the platform's newest 500 cards`, pending: false }
  const expired = c.status === 'expired' || (c.status === 'pending' && Date.parse(c.expires_at) <= now)
  const withdrawn = c.status === 'rejected' && (c as { decided_by?: string }).decided_by != null && (c as { decided_by?: string }).decided_by !== 'owner'
  const word = expired ? 'expired' : withdrawn ? 'withdrawn by its requester' : c.status
  const other = seatSession && askerSession(c) !== seatSession ? ' · asked by another session' : ''
  return { number, text: `card #${number}: ${word}${other}`, pending: c.status === 'pending' && !expired }
}

/** The state as a cell: the platform's word, its reason on hover. A Work key no commit in the window names is "no
 *  commit found", not "not measured": that is kept for what cannot be read at all. */
function stateCell(e: LedgerEntry, card: CardState | null): Cell {
  const why = e.status_reason ?? ''
  const p = e.progress && e.progress.total > 0 ? `${e.progress.done} of ${e.progress.total} on PROD` : null
  switch (e.status) {
    case 'ok': return { text: 'done', tone: 'up', ...(why ? { title: why } : {}) }
    case 'fail': return { text: 'failed', tone: 'down', ...(why ? { title: why } : {}) }
    case 'warn': return { text: 'overdue', tone: 'down', title: why, ...(e.until ? { sub: `past ${CT_DAY.format(new Date(e.until))}` } : {}) }
    case 'boundary': {
      const what = waitWhat(e)
      const until = e.until ? `until ${CT_DAY.format(new Date(e.until))}` : 'until: not served'
      // Red only while the platform has the card pending, or the card cannot be read: a decided, expired or missing
      // card is not on the Owner now, whatever the ledger still says.
      const red = waitsOnOwner(e) && (!card || card.pending || /not read/.test(card.text))
      return { text: what ? `${waitsOnOwner(e) ? 'waits on the Owner' : 'waits'}: ${clip(what)}` : 'waits: on what is not served', title: why, sub: card ? `${until} · ${card.text}` : until, ...(red ? { tone: 'down' as const } : {}) }
    }
    case 'pending': return { text: p ?? 'in progress', title: why }
    case 'unknown': return muted(NO_COMMIT)
    default: return muted(e.status ?? '–', why || undefined)
  }
}

export const NO_COMMIT = 'no commit found'

export function linePlanBlock(line: string | null, read: Read<LedgerLine> | undefined, now = Date.now(), words = false, cards?: Read<OwnerRequest[]>, seatSession: string | null = null): Block {
  const base = {
    id: 'line-plan' as const, title: line ? `What ${line} planned, and how far it got` : 'What a line planned, and how far it got', columns: ['Item', 'Work', 'State', 'Changed'],
    source: `the line's ledger (GET /api/v1/agentrt/ledger/lines/${line ?? '<line>'}): items, Work keys and decisions are the line's own words; each state is computed from the commits whose Work trailer names it (main, STG, PROD) and the audit's conclusions`,
  }
  if (!line) return { ...base, rows: [], empty: 'name a line: line=<seat id>, e.g. line=3-4-verify-release-ci' }
  if (!read) return { ...base, rows: [], empty: 'not read' }
  if (!read.ok) return { ...base, rows: [], empty: `ledger not read: ${read.reason}` }
  const l = read.data
  const open = (l.items ?? []).filter(e => e.kind !== 'note')
  const done = l.done?.recent ?? []
  const items = [...open, ...done].sort((a, b) => (ORDER[a.status ?? ''] ?? 9) - (ORDER[b.status ?? ''] ?? 9) || (b.since ?? '').localeCompare(a.since ?? ''))
  const short = (id: string) => id.slice(id.lastIndexOf('/') + 1)
  const noKeyCell = notMeasured('no Work key: no commit can be tied to it')
  // When an item last changed: its newest version, else its first write; both dates and the version on hover.
  const changedOf = (e: LedgerEntry) => {
    const at = e.changed_at ?? e.since
    if (!at) return null
    const title = `${e.since ? `first written ${CT_DAY.format(new Date(e.since))}` : ''}${e.version && e.version > 1 ? ` · v${e.version}` : ''}${e.changed_at ? ` · changed ${CT_DAY.format(new Date(e.changed_at))}` : ''}`.replace(/^ · /, '')
    return { text: `${agoText(at, now)} ago`, title }
  }
  const stateOf = (e: LedgerEntry) => (e.work && e.work.length ? stateCell(e, e.status === 'boundary' ? cardStateOf(e, cards, seatSession, now) : null) : noKeyCell)
  const rows: Cell[][] = items.map(e => {
    const c = changedOf(e)
    return [
      { text: e.title, sub: short(e.id), ...(e.text ? { title: `the line's own words: ${e.text}` } : {}) },
      e.work && e.work.length ? { text: e.work.join(', ') } : noKeyCell,
      stateOf(e),
      c ? { text: c.text, ...(c.title ? { title: c.title } : {}) } : muted('–'),
    ]
  })
  for (const d of l.decided ?? []) rows.push([{ text: d.title, sub: short(d.id), ...(d.text ? { title: `the line's own words: ${d.text}` } : {}) }, muted('–'), muted('decided', 'weighed and not done: the line\'s own words'), d.since ? { text: `${agoText(d.since, now)} ago`, title: CT_DAY.format(new Date(d.since)) } : muted('–')])
  const r = l.rollup ?? {}
  const keyed = open.filter(e => e.work?.length)
  const count = (st: string) => keyed.filter(e => e.status === st).length
  const noKey = open.length - keyed.length
  const doneN = r.items_done ?? done.length
  const parts = [
    count('fail') ? `${count('fail')} failed` : '',
    `${count('warn')} overdue`, `${count('boundary')} waiting`, `${count('pending')} in progress`, `${count('unknown')} ${NO_COMMIT}`,
    noKey ? `${noKey} not measured` : '', `${doneN} done`,
  ].filter(Boolean)
  const owner = keyed.filter(e => e.status === 'boundary' && waitsOnOwner(e))
  const ownerCards = owner.map(e => cardStateOf(e, cards, seatSession, now))
  const pendingCards = ownerCards.filter(c => c?.pending).length
  const cardsRead = cards?.ok === true
  const counted: Partial<Record<SegState, number>> = { ok: doneN, pending: count('pending'), boundary: count('boundary'), warn: count('warn'), fail: count('fail'), unknown: count('unknown') }
  const bar = barOf(r, counted)
  // The done share is the ledger's (percent_done, its rule in the notes); the page divides nothing.
  const pct = bar.percent == null ? 'done share not served' : `${bar.percent}% done (${bar.percentOf})`
  const lead = `${pct} · ${parts.join(' · ')}${bar.commits ? ` · ${bar.commits.done} of ${bar.commits.total} commits on PROD` : ''}${owner.length ? ` · ${owner.length} of the waiting on the Owner${cardsRead ? ` (${pendingCards} with a card pending on the platform)` : ''}` : ''}`
  // The page's own drawing: items grouped by state, each with its bar of commits on PROD and what it waits on.
  const groupKey = (e: LedgerEntry) => (e.work && e.work.length ? (e.status ?? 'unknown') : 'nokey')
  const GROUPS: [string, string][] = [['warn', 'Overdue'], ['fail', 'Failed'], ['boundary', 'Waiting'], ['pending', 'In progress'], ['unknown', 'No commit found'], ['nokey', 'Not measured'], ['ok', 'Done']]
  const planItem = (e: LedgerEntry): PlanItem => {
    const st = stateOf(e)
    const c = changedOf(e)
    const waiting = e.status === 'boundary'
    return {
      id: short(e.id), title: e.title, work: e.work ?? [], stateText: st.text,
      progress: e.progress && e.progress.total > 0 ? { done: e.progress.done, total: e.progress.total } : null,
      wait: waiting ? st.text : null, waitSub: waiting ? (st.sub ?? null) : null, red: st.tone === 'down',
      changed: c ? `changed ${c.text}` : null, changedTitle: c?.title || null,
    }
  }
  const groups: PlanGroup[] = GROUPS.map(([key, label]) => ({ key, label, items: items.filter(e => groupKey(e) === key).map(planItem) })).filter(g => g.items.length > 0)
  if ((l.decided ?? []).length) groups.push({ key: 'decided', label: 'Decided, not doing', items: (l.decided ?? []).map(d => ({ id: short(d.id), title: d.title, work: [], stateText: 'decided', progress: null, wait: null, waitSub: null, red: false, changed: d.since ? `written ${agoText(d.since, now)} ago` : null, changedTitle: null })) })
  const days = daysOf(l.daily)
  const daily = {
    days,
    note: days.length
      ? 'Each day (Chicago): commits the items name that first reached PROD that day · items whose last commit went live that day · ledger versions written. Item state changes per day are not served: the ledger keeps no state history.'
      : 'Each day\'s moves: not measured here — this platform\'s ledger served no daily record (it comes with ?days=; the ledger\'s line, approvals, serves it from its next PROD).',
  }
  // Items with the same Work key read different states when one has commits listed by hand and the other only the key.
  const byKey = new Map<string, LedgerEntry[]>()
  for (const e of keyed) for (const k of e.work ?? []) byKey.set(k, [...(byKey.get(k) ?? []), e])
  const split = [...byKey].filter(([, es]) => es.some(e => e.status === 'unknown') && es.some(e => e.status !== 'unknown')).map(([k, es]) => `${k} (${es.map(e => short(e.id)).join(', ')})`)
  const all = [...open, ...done, ...(l.decided ?? [])]
  const lastWrite = all.map(e => e.changed_at ?? e.since ?? '').sort().at(-1)
  const inWindow = l.window_days ? `in the lineage's last ${l.window_days} days` : "in the lineage's recent window (the window's length is not served on this read)"
  const standardList = (l.standards ?? []).map(s => ({ id: short(s.id), title: s.title, text: s.reading?.reason ?? 'no reading', status: s.reading?.status ?? null }))
  const standards = standardList.map(s => `${s.id} ${s.title}: ${s.text}${s.status ? ` (${s.status})` : ''}`)
  const said = words ? [...items, ...(l.decided ?? [])].filter(e => e.text).map(e => `${short(e.id)} (the line's own words): ${e.text}`) : []
  return {
    ...base, rows, lead,
    plan: { kind: 'line', goal: l.goal ?? null, standards: standardList, bar, daily, groups },
    notes: [
      ...(l.goal ? [`Goal (the line's own words): ${l.goal}`] : []),
      ...(standards.length ? [`Standards, read by the system: ${standards.join(' · ')}`] : []),
      `${NO_COMMIT}: ${count('unknown')} of ${open.length} open items have a Work key that no commit ${inWindow} names: not started yet, or commits the lineage missed.${noKey ? ` Not measured: ${noKey} have no Work key at all.` : ''}`,
      ...(split.length ? [`Items with the same Work key read different states: ${split.join('; ')}; reported to the ledger's line (approvals).`] : []),
      `Waits on the Owner: what the item waits on names the Owner or a card (the line's own words of what it waits on). The card's state is the platform's (${CARDS_PATH}): pending is on the Owner now; decided, expired or not found is not, whatever the ledger says; red only while pending or not read.${cards && !cards.ok ? ` Cards not read: ${cards.reason}.` : ''}`,
      `Changed: when the item's newest version was written, else its first write; the dates and the version on hover.${lastWrite ? ` Newest write: ${agoText(lastWrite, now)} ago.` : ''}`,
      daily.note,
      ...(days.length ? [daysText(days)] : []),
      ...(bar.commits ? ['Two shares, counted apart: the done share counts items (the ledger\'s rule below); commits on PROD counts every commit the items name.'] : []),
      'Commits of this line with Work unassigned: not measured — no read counts a line\'s commits by their Work trailer.',
      `Rows: overdue and waiting first, then in progress, ${NO_COMMIT}, done (the ${done.length} most recent of ${l.done?.count ?? done.length}), then decisions.${words ? '' : ' The line\'s own words under each item: add words=1.'}`,
      ...(r.rule ? [`Done share: ${r.rule}.`] : []),
      ...said,
    ],
  }
}
