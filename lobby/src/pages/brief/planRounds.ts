import type { PlanStages } from './deliveryStages'
import { type Rollup, unreadText } from './planView'

/*
 * A line's rounds on its plan page (LANE-FACE2-ROUNDS): past rounds, the current one, the next. The ledger computes
 * each round's state, the items that stayed in it, how they left (done, carried with where to, dropped, open, left,
 * in_round) and its candidates (open items under a goal some round lists, in no round); this module only arranges them.
 * A line with no round reads none of this and its page is as before.
 *
 * Which round the page shows: the address's round= (R1, or next for the candidates); else the current round (the
 * ledger's current_round); none current the latest ended. A round's main number is the ledger's rollup, delivered of all its items ("3 of 10").
 */

export type LedgerRoundStay = { round: string; joined_at: string; left_at?: string; outcome?: string; to?: string; why?: string; by?: string }
export type LedgerRound = {
  id: string; title: string; text?: string; parent?: string; goals?: string[]; standards?: string[]
  planned_start?: string; started?: string; ended?: string; decided_by?: string; expected_close?: string
  state: 'past' | 'current' | 'scheduled' | string
  items?: string[]; outcomes?: Record<string, number>; carried_to?: Record<string, number>; rollup?: Rollup | null
  /** Other lines' items the round counts on (the round's includes), with their own state; its rollup counts them. */
  included?: { id: string; line: string; title: string; status?: string | null; reason?: string | null; delivery?: { delivered: boolean; delivered_at?: string; why?: string } }[]
  /** Every item in it delivered (its rollup's items_delivered equals items_total), whatever its standards read. */
  ready_to_close?: boolean
  /** Not in the ledger: a goal written with no round is drawn as one round, the whole goal (lineBlocks makes it). */
  implicit?: boolean
}
export type LedgerCandidate = { id: string; title: string; added_at?: string; status?: string }

type Entry = { id: string; title: string; status?: string; round?: string; rounds?: LedgerRoundStay[]; kind?: string }

export type RoundCardView = {
  id: string; when: 'past' | 'now' | 'next'; tag: string; title: string; href: string
  dates: string | null; main: { value: string; label: string } | null
  bar: { state: 'done' | 'progress' | 'waiting' | 'idle' | 'carry'; n: number; title: string }[]
  lines: string[]; step: { label: string; sub: string | null }
}
export type RoundGroup = { key: string; name: string; /** Of items, how many are other lines'. */ others?: number; items: { id: string; title: string; status: string | null; note: string | null; why?: string | null }[] }
export type PlanRounds = {
  cards: RoundCardView[]
  /** What each round handed to the next, between card i and i+1 ("6 →"); null: nothing counted. */
  links: (string | null)[]
  picked: string
  /** The picked round, past or going on, drawn the same way: Finished in this round, then Open in this round (where an
   *  item went or came from on its row). Null when the candidates are picked. */
  pickedView: { id: string; title: string; state: string; groups: RoundGroup[] } | null
  /** The current round's items by stage (the main number's source), when there is a current round. */
  stages: PlanStages | null
  /** ahead: what the candidate already has while no round holds it (its commits, a delivering item's commits, a
   *  delivered task), in words; null: nothing yet. */
  candidates: { id: string; title: string; status: string | null; added: string | null; ahead: string | null }[]
  /** The round going on that the candidates with work are ahead of (its short id); null when none goes on. */
  aheadOf: string | null
}

const short = (id: string) => id.slice(id.lastIndexOf('/') + 1)
const num = (id: string) => Number(short(id).replace(/^\D+/, '')) || 0
const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const ct = (at: string) => CT.format(new Date(at))
const hours = (from: string, to: number) => {
  const h = (to - Date.parse(from)) / 3_600_000
  return h < 48 ? `${Math.round(h * 10) / 10} h` : `${Math.round(h / 24)} d`
}

/**
 * Goal, then round (LANE-FACE2-ROUNDS, LANE-PLAN-STRUCTURE): a round belongs to one goal, its parent; an older round
 * with no parent and one goal takes that goal; one with several goals belongs to no goal and is drawn under All.
 * Under a goal with rounds every section counts the picked round's items: round= when it names one of the goal's
 * rounds, else its current round, else none (the goal whole) unless only an implicit one; round=next its candidates.
 */
type Member = { id: string; round?: string; rounds?: LedgerRoundStay[] }
export type RoundScope =
  | { kind: 'round'; id: string; full: string; state: string; title: string; implicit: boolean; standards: string[]; rollup: Rollup | null; has: (e: Member) => boolean }
  | { kind: 'next'; has: (e: Member) => boolean }

/** The goal a round belongs to: its parent, else its one goal; null for a round over several goals. */
export const goalOfRound = (r: LedgerRound): string | null => r.parent ?? (r.goals?.length === 1 ? r.goals[0] : null)

export function roundScopeOf(rounds: readonly LedgerRound[] | undefined, candidates: readonly LedgerCandidate[] | undefined, param: string | null, currentId: string | null): RoundScope | null {
  if (!rounds?.length) return null
  const rs = [...rounds].sort((a, b) => num(a.id) - num(b.id))
  if (param === 'next' && !rs.some(r => r.state === 'scheduled')) {
    const ids = new Set((candidates ?? []).map(c => c.id))
    return { kind: 'next', has: e => ids.has(e.id) }
  }
  const current = rs.find(r => r.id === currentId)
  // No round asked for and none going on: the goal (or line) whole, not a past or scheduled round (I42 rule,
  // ui-design m_01M973NHT5: G1 opened on R5, scheduled, 0 of 1). A goal no round is written for keeps its implicit one.
  const r = rs.find(x => short(x.id) === param) ?? current ?? (param == null && !rs.every(x => x.implicit) ? null : rs[rs.length - 1])
  if (!r) return null
  const items = new Set(r.items ?? [])
  return {
    kind: 'round', id: short(r.id), full: r.id, state: r.state, title: r.title, implicit: r.implicit === true, standards: r.standards ?? [], rollup: r.rollup ?? null,
    // An item taken out of the round (its stay there reads left) is not in it, though the round's list still names it:
    // R3 of 10-cockpit counted I13 and I14 after they left it (PROD 12-06 00:20 CT).
    has: e => {
      const stays = (e.rounds ?? []).filter(s => s.round === r.id)
      if (stays.length && stays.every(s => s.outcome === 'left')) return false
      return e.round === r.id || items.has(e.id) || stays.length > 0
    },
  }
}

/** The chip on an item that came over from an earlier round: "from R1", and when that round closed without it. */
export function fromRoundOf(e: Entry, ended: Map<string, string | undefined>): { text: string; title: string } | null {
  if (!e.round) return null
  const s = (e.rounds ?? []).find(x => x.outcome === 'carried' && x.to === e.round)
  if (!s) return null
  const end = ended.get(s.round)
  return { text: `from ${short(s.round)}`, title: `${short(s.round)}${end ? ` closed ${ct(end)} CT` : ' closed'} without it done; carried to ${short(e.round)}` }
}

export function roundsOf(
  rounds: readonly LedgerRound[] | undefined, candidates: readonly LedgerCandidate[] | undefined, entries: readonly Entry[],
  line: string, pickedParam: string | null, currentId: string | null, hrefOf: (round: string | null) => string,
  stagesFor: (items: Entry[]) => PlanStages, now: number, aheadOf: (id: string) => string | null = () => null,
): PlanRounds | null {
  if (!rounds?.length) return null
  const rs = [...rounds].sort((a, b) => num(a.id) - num(b.id))
  const current = rs.find(r => r.id === currentId)
  const cands = (candidates ?? []).map(c => ({ id: short(c.id), title: c.title, status: c.status ?? null, added: c.added_at ?? null, ahead: aheadOf(c.id) }))
  const scheduled = rs.filter(r => r.state === 'scheduled')
  let roundStages: PlanStages | null = null

  const cards: RoundCardView[] = rs.map(r => {
    const id = short(r.id), o = r.outcomes ?? {}
    if (r.state === 'past') {
      // unread (items-v3): items whose state was not read right after a release; not "open", and no "N of M done" while any is.
      const total = Object.values(o).reduce((n, x) => n + x, 0), done = o.done ?? 0, carried = o.carried ?? 0, unread = o.unread ?? 0
      const away = Object.entries(r.carried_to ?? {}).map(([to, n]) => `${n} carried to ${short(to)}`)
      const other = (['dropped', 'open', 'left'] as const).filter(k => o[k]).map(k => `${o[k]} ${k}`).concat(unread ? [unreadText(unread)] : [])
      return {
        id, when: 'past', tag: `${id} · past`, title: r.title, href: hrefOf(id),
        dates: r.started && r.ended ? `${ct(r.started)} – ${ct(r.ended)} CT · ${hours(r.started, Date.parse(r.ended))}` : null,
        main: unread ? { value: 'reading', label: unreadText(unread) } : total ? { value: `${done} of ${total}`, label: 'done when it closed' } : null,
        bar: [{ state: 'done', n: done, title: `${done} done` }, { state: 'carry', n: carried, title: `${carried} carried on` }, { state: 'idle', n: total - done - carried, title: other.join(', ') }],
        lines: [[...(done || !unread ? [`${done} done`] : []), ...(away.length ? away : carried ? [`${carried} carried`] : []), ...other].join(' · ')],
        step: { label: id, sub: unread ? 'reading' : total ? `${done}/${total} done` : null },
      }
    }
    const items = itemsIn(r, entries).map(m => m.e)
    const st = stagesFor(items)
    if (r === current) roundStages = st
    const fromBefore = items.filter(e => (e.rounds ?? []).some(s => s.outcome === 'carried' && s.to === r.id)).length
    // How many items and how many delivered are the ledger's rollup (other lines' items it counts included), so every
    // place that shows the round reads one number; null: not served, said, never counted here.
    const total = r.rollup?.items_total ?? null, doneN = r.rollup?.items_delivered ?? null
    const isNow = r === current
    const unreadN = r.rollup?.items_unread ?? 0
    const whole = r.implicit === true
    // I41: while the ledger reads items after a release, the stages counted here read low (commits not placed yet):
    // the card says reading and draws no count or bar until the rollup has read every item.
    const reading = unreadN > 0
    return {
      id, when: isNow ? 'now' : 'next', tag: whole ? 'One round · whole goal' : isNow ? `${id} · now` : `${id} · next`, title: r.title, href: hrefOf(whole ? null : id),
      dates: whole ? null : isNow && r.started ? `since ${ct(r.started)} CT · ${hours(r.started, now)}` : r.planned_start ? `to start ${ct(r.planned_start)} CT` : null,
      main: reading ? { value: 'reading', label: unreadText(unreadN) } : total == null || doneN == null ? { value: 'not measured', label: 'the round serves no rollup' } : total ? { value: `${doneN} of ${total}`, label: 'items on PROD' } : { value: '0', label: 'items in it yet' },
      bar: reading || total == null || doneN == null ? [] : [
        { state: 'done', n: doneN, title: `${doneN} on PROD` },
        { state: 'idle', n: total - doneN, title: `${total - doneN} not on PROD yet` },
      ],
      lines: [
        ...(reading && total != null ? [`${total} item${total === 1 ? '' : 's'} in it; how far each got is being read`] : []),
        whole ? 'no round written in the ledger: the whole goal counts as one round'
          : `${items.length - fromBefore} new · ${fromBefore} carried in${r.included?.length ? ` · ${r.included.length} from other lines` : ''}`,
      ],
      step: { label: whole ? 'Whole goal' : isNow ? `${id} now` : `${id} next`, sub: reading ? 'reading' : total && doneN != null ? `${doneN}/${total} PROD` : null },
    }
  })
  if (!scheduled.length && !rs.every(r => r.implicit)) {
    cards.push({
      id: 'next', when: 'next', tag: 'Next · not scheduled', title: 'not scheduled', href: hrefOf('next'), dates: null,
      main: { value: String(cands.length), label: cands.length === 1 ? 'candidate' : 'candidates' }, bar: [],
      lines: cands.slice(0, 3).map(c => `· ${c.title}`), step: { label: 'Next', sub: `${cands.length} cand.` },
    })
  }
  const links = cards.slice(1).map((c, i) => {
    const from = rs[i]
    const n = from && c.id !== 'next' ? from.carried_to?.[`${line}/${c.id}`] ?? 0 : 0
    return n ? `${n} →` : null
  })
  const want = pickedParam && cards.some(c => c.id === pickedParam) ? pickedParam : null
  const picked = want ?? (current ? short(current.id) : short(rs[rs.length - 1].id))
  const pr = rs.find(r => short(r.id) === picked)
  const pickedView = pr ? { id: picked, title: pr.title, state: pr.state, groups: bodyOf(pr, entries, picked, rs) } : null
  return { cards, links, picked, pickedView, stages: roundStages, candidates: cands, aheadOf: current ? short(current.id) : null }
}
type MemberOf = { e: Entry; s?: LedgerRoundStay }
/** A round's own items: the ones the ledger lists in it, each with its stay there. */
function itemsIn(r: LedgerRound, entries: readonly Entry[]): MemberOf[] {
  const listed = new Set(r.items ?? [])
  return entries.filter(e => listed.has(e.id)).map(e => ({ e, s: (e.rounds ?? []).find(x => x.round === r.id) }))
}
/** Done in the round: it left the round done, or is done and still in it. */
const isDone = ({ e, s }: MemberOf) => s?.outcome === 'done' || ((!s?.outcome || s.outcome === 'in_round') && e.status === 'ok')

/**
 * One round's body, the same for a past round and the round going on (two groups, in this order, both always drawn):
 * Finished in this round, and Open in this round with where each went (→ R2, dropped, taken out) or came from (from R1).
 * Done: the item left the round done, or is done and still in it.
 */
function bodyOf(r: LedgerRound, entries: readonly Entry[], picked: string, rs: readonly LedgerRound[]): RoundGroup[] {
  const ended = new Map(rs.map(x => [x.id, x.ended]))
  const members = itemsIn(r, entries)
  const noteOf = ({ e, s }: { e: Entry; s?: LedgerRoundStay }): string | null => {
    if (s?.outcome === 'carried' && s.to) return `→ ${short(s.to)}`
    if (s?.outcome === 'dropped') return `dropped${s.why ? `: ${s.why}` : ''}${s.by ? ` (${s.by})` : ''}`
    if (s?.outcome === 'left') return 'taken out'
    if (s?.outcome === 'open') return `still open when ${picked} closed`
    if (s?.outcome === 'unread') return 'state not read yet (just after a release)'
    return fromRoundOf(e, ended)?.text ?? null
  }
  const row = (m: { e: Entry; s?: LedgerRoundStay }) => ({ id: short(m.e.id), title: m.e.title, status: m.e.status ?? null, note: noteOf(m) })
  // Other lines' items the round counts on, in the same two lists, named with their line and id.
  const inc = (r.included ?? []).map(x => ({ id: x.id, title: x.title, status: x.status ?? null, note: `${x.line}'s item`, why: x.reason ?? null }))
  const incDone = inc.filter(x => x.status === 'ok'), incOpen = inc.filter(x => x.status !== 'ok')
  return [
    { key: 'done', name: 'Finished in this round', others: incDone.length, items: [...members.filter(isDone).map(row), ...incDone] },
    { key: 'open', name: 'Open in this round', others: incOpen.length, items: [...members.filter(m => !isDone(m)).map(row), ...incOpen] },
    ...unread(r, entries, picked),
  ]
}

/**
 * The round's items the page's read of the ledger does not hold: the line read serves only its newest done items,
 * so most of an older round's done items are not in it. The card's counts are the ledger's own (outcomes); this
 * group names the rest by id, and how many of each outcome they are, so the list adds up to the card.
 */
function unread(r: LedgerRound, entries: readonly Entry[], picked: string): RoundGroup[] {
  const have = new Set(entries.map(e => e.id))
  const missing = (r.items ?? []).filter(id => !have.has(id))
  if (!missing.length) return []
  const seen = new Map<string, number>()
  for (const e of entries) for (const s of e.rounds ?? []) if (s.round === r.id) seen.set(s.outcome ?? '', (seen.get(s.outcome ?? '') ?? 0) + 1)
  const short_ = Object.entries(r.outcomes ?? {}).map(([k, n]) => [k, n - (seen.get(k) ?? 0)] as const).filter(([, n]) => n > 0)
    .sort(([a], [b]) => ORDER.indexOf(a || 'in_round') - ORDER.indexOf(b || 'in_round'))
  const what = short_.map(([k, n]) => `${n} ${k || 'in_round'}`).join(', ')
  return [{
    key: 'unread', name: `Not in this read${what ? ` (${what} in ${picked})` : ''}: the line's read serves only its newest done items`,
    items: missing.map(id => ({ id: short(id), title: short(id), status: null, note: 'title not in this read' })),
  }]
}
const ORDER = ['done', 'carried', 'dropped', 'open', 'left', 'in_round']
