/*
 * The brief's recipe, read from the address (#brief?b=…&pipeline=…&days=…). An agent answers a question about its
 * line by handing over this address; the page reads every number from the system when it opens. The address chooses
 * blocks and a scope only: it carries no number and no text, and anything else in it is ignored (counted, never
 * echoed back, so an address cannot make the page say something).
 */

import { SERVICE_BLOCKS } from './servicesBlocks'
import type { BriefPageDef } from '@/api/briefPages'
import { type Arrangement, arrangementOf, widgetsOf } from '../../sdk/arrangement'
import { PLAN_SECTIONS, type PlanSectionId } from './planView'
import { FULL_FORM, PLAN_CARD_BLOCKS, type PlanCardId } from './planCards'
import { CARD_STATES, type CardState } from './cards/cardTypes'
import { CLASSES, CLASS_BY_ID, NOW_ID, UI_BLOCKS, UI_PRESETS, byClass, pageLine, type WidgetFamily } from './blockRegistry'
import { OWED_DUES, OWED_SOURCES, type OwedDue, type OwedSource } from './owedBlocks'
import { AUDIT_STATES, type AuditOrder, type AuditState } from './auditBlocks'
import { CI_BLOCKS } from './ciBlocks'
import { type BlockId, type OwnCardId, isBlockId, isOwnCard } from './blockModules'

export { CI_BLOCKS, type CiBlockId } from './ciBlocks'
export { BLOCKS, type BlockId } from './blockModules'
/** The CI page's sections, in its order, when the address names all five CI blocks: part= may keep some of them. */
export const CI_SECTIONS = ['glance', 'worse', 'pipelines', 'trend', 'flow', 'failures'] as const
export type CiSectionId = (typeof CI_SECTIONS)[number]
/* The CI report's release blocks (ci-rhythm, ci-merges) are their own list (ciRhythm.ts CI_REPORT_BLOCKS), only when
 * named: the CI page is the five above exactly (isCiPage). */
/** The blocks an address with no b shows: a line's blocks need line=, so they come only when named. */
export const DEFAULT_BLOCKS: readonly BlockId[] = [...SERVICE_BLOCKS, ...CI_BLOCKS]

export const BRIEF_HASH = 'brief'
export const DEFAULT_DAYS = 7
export const MAX_DAYS = 31
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const GOAL = /^[A-Za-z][A-Za-z0-9-]{0,15}$/
/** A round of a line (R2) or the next round's candidates (next). */
const ROUND = /^(R[1-9][0-9]{0,4}|next)$/
/** The plan page's one order (impl-brief §3): who should be seen to first, how far the round got, nearest until, whom
 *  to go to. urgency is the default and is not written. */
export const PLAN_ORDERS = ['urgency', 'flow', 'due', 'who'] as const
export type PlanOrder = (typeof PLAN_ORDERS)[number]
const KEYS = new Set(['page', 'proposal', 'b', 'pipeline', 'domain', 'line', 'scope', 'from', 'goal', 'round', 'order', 'part', 'words', 'days', 'as', 'view', 'preset', 'form', 'group', 'lead', 'only', 'row', 'of', 'due', 'state', 'repo', 'open', 'rules', 'whole'])
export const isPlanCard = (id: string): id is PlanCardId => (PLAN_CARD_BLOCKS as readonly string[]).includes(id)
const isStationCard = isOwnCard
/** A block with a summary form: the plan's (worked out from line-plan) or one that works its own card out (station). */
export type CardBlockId = PlanCardId | OwnCardId
export const isCardBlock = (id: string): id is CardBlockId => isPlanCard(id) || isStationCard(id)
/** A card on the page: a block with a summary form, or any other block drawn in the frame's default S face (b=<id>@S). */
export type CardId = CardBlockId | BlockId
const FAMILY_OF = new Map(UI_BLOCKS.map(b => [b.id, b.families] as const))
/** The sections drawn inside a page (CI report, line-plan): the blocks and part= of the url each is registered with.
 *  A section that is a block too (the CI sections, ciSections.ts) keeps its page here for b=<id> and @XL; its S, M
 *  and L open its own card. */
const SECTION_AT = new Map(UI_BLOCKS.flatMap(b => {
  const m = /^#brief\?(.*)$/.exec(b.url)
  if (!m || isPlanCard(b.id)) return []
  const u = new URLSearchParams(m[1])
  const blocks = (u.get('b') ?? '').split(',').filter(Boolean)
  const part = u.get('part')
  return part && blocks.length && !part.includes(',') ? [[b.id, { blocks, part }] as const] : []
}))
/** How a block is drawn: its table, one bar per day (trend) or each row's part of the whole (share). The same few for every block. */
export const VIEWS = ['table', 'trend', 'share'] as const
export type BriefView = (typeof VIEWS)[number]

export type BriefSpec = {
  blocks: BlockId[]
  /** One CI pipeline by its short name (platform, infra, frontend…), or every pipeline. */
  pipeline: string | null
  /** One domain by its id (the action catalog's domains), or every domain. */
  domain: string | null
  /** The place the map's off-map block shows (map-off-map; repo=bifrost-trade-infra), or its first. */
  repo?: string | null
  /** One line by its seat id (3-4-verify-release-ci), for the line blocks. */
  line: string | null
  /** A block's own range (area-base, domains, a seat…), for the blocks that read one: unlike line=, the head and
   *  the way back to the lobby never read it (Owner lost on line-capabilities, 12-08). */
  scope?: string | null
  /** The summary (a registered preset) a widget was opened from: the head's way back to it. An unknown one is ignored. */
  from?: string | null
  /** One goal of that line by its id in the ledger (G2), for line-plan: only the items under it. */
  goal: string | null
  /** One round of that line (R1) or next, for line-plan's rounds: the one shown; null is the round going on. */
  round: string | null
  /** The order every plan block that lists items follows (order=); urgency when not written. */
  order: PlanOrder
  /** line-plan sections to keep, in standard order; null means all. */
  part: PlanSectionId[] | null
  /** CI page sections to keep, in the page's order; null means all. A part= id is a plan section or a CI section. */
  ciPart: CiSectionId[] | null
  /** words=1: the line blocks carry the line's own words (an item's text) under the table, marked as its own. */
  words: boolean
  /** rules=1: the text face gives each block's rules whole, not the one line that points at them. */
  rules: boolean
  /** whole=1: the text face of a page of cards holds every card's block in full too (briefText wholePart). */
  whole?: boolean
  /** The address of the lobby (ScopePage): #brief with no page or block named. */
  lobby: boolean
  days: number
  /** The face: the page for people, or 'text', the same blocks as compact text for an agent to judge from. */
  as: 'page' | 'text'
  /** How the blocks are drawn (VIEWS); a block that cannot be drawn so keeps its table and says so. */
  view: BriefView
  /** Agents' notes: at is the number of preceding blocks; section targets the preceding line-plan. */
  notes: { id: string; at: number; section?: PlanSectionId }[]
  /** Plan blocks in their summary form (cards), in the address's order: a preset's (preset=plan), b=<block>@s, or every
   *  plan block b names with form=summary. null: no cards. The cards are worked out from the line-plan block. */
  cards: CardId[] | null
  /** The family the address named for a card (b=<id>@M, widget contract 7): the card is drawn in it. Left out: the card's
   *  own. Only a family the block declares (ui-blocks.json families); written only when some are named. */
  drawIn?: Partial<Record<CardId, WidgetFamily>>
  /** Blocks built only to work a card out (a station block named @s): not drawn as tables, not written back. */
  cardOnly: BlockId[]
  /** The preset the address named (preset=plan), kept on the links the page makes. */
  preset: string | null
  /** A summary of the user's own (page=my-<name>, BRIEF-SPEC 5f): its widgets come from the user's kept pages. */
  page?: string | null
  /** The widgets the user's kept list gave this summary (applyLayout), in order: what the address does not repeat. */
  layout?: CardId[] | null
  /** The title of a summary of the user's own. */
  pageTitle?: string | null
  /** An agent's proposed arrangement to preview (proposal=<sha256 hex>, BRIEF-SPEC 5l): drawn until kept or dismissed. */
  proposal?: string | null
  /** The kept arrangement: its places in order and its groups (BRIEF-SPEC 5i); null where the user kept none. */
  arrangement?: Arrangement | null
  /** Cards opened in place, oldest first, at most OPEN_MAX (open=map-domains,map-checks): each card's block table under
   *  its row. Only on a page of cards that are not a board (OPEN_BOARDS); written only when some are open. */
  open?: CardId[]
  /** Plan blocks in their full form (b=plan-items, no @s), in the address's order. plan-items draws its own full form
   *  (ItemsFull); the others are the line-plan drawing cut to their sections. */
  full: PlanCardId[]
  /** Whether the line-plan drawing is shown: b names line-plan, or a plan block whose full form is line-plan's sections. */
  planFull: boolean
  /** One group of the items (group=idle): the items card lists only it, the full form only its section. */
  group: CardState | null
  /** What leads the page (lead=now): a class, or one of its blocks (lead=ci-issues); null: the page's own choice. */
  band?: string | null
  /** The cards that are on the page only to answer for a class it has no block of: the address does not write them. */
  stands?: CardId[]
  /** With lead: the other kinds fold to their names (only=1). */
  only?: boolean
  /** One item's row in the items' full form (row=I25): the card's chip lands on it (design review 12-06 B3). */
  row: string | null
  /** The owed page's filters: one source (of=plan|debt|scan), and only overdue or due within a week (due=). */
  of: OwedSource | null
  due: OwedDue | null
  /** The audit page's list part (state=: action, waiting, accepted; all when not written) and its order (order=due|line). */
  auditState: AuditState
  auditOrder: AuditOrder
  /** How many parts of the address were not understood (an unknown block, parameter or value). */
  ignored: number
  /** The address asked for a summary or blocks by name and none of them exists: get_brief answers with the names there are. */
  noSuch?: boolean
}

/** Cards open in place at once; opening one more closes the oldest (Foundation 地图's design for card pages, 12-07). */
export const OPEN_MAX = 2
/** The presets that are boards: their cards do not open in place (决定 2026-12-06: plan and ci are boards). */
export const OPEN_BOARDS: readonly string[] = ['plan', 'ci']

/** Whether this page's cards open in place: a page of cards, not a board's. */
export function opensInPlace(spec: Pick<BriefSpec, 'cards' | 'preset'>): boolean {
  return spec.cards != null && !(spec.preset != null && OPEN_BOARDS.includes(spec.preset)) && !spec.cards.some(isPlanCard)
}

/** The open cards after a click on id: open again closes it; a third closes the oldest. */
export function toggleOpen(open: readonly CardId[], id: CardId): CardId[] {
  return open.includes(id) ? open.filter(x => x !== id) : [...open, id].slice(-OPEN_MAX)
}

/** Whether a location hash opens the brief (#brief or #brief?…). */
export function isBriefHash(hash: string): boolean {
  const h = hash.replace(/^#/, '')
  return h === BRIEF_HASH || h.startsWith(`${BRIEF_HASH}?`)
}

export function parseBriefHash(hash: string): BriefSpec {
  const h = hash.replace(/^#/, '')
  const q = new URLSearchParams(h.includes('?') ? h.slice(h.indexOf('?') + 1) : '')
  // The lobby has no id: preset=lobby is what somebody calls it, and opens it.
  if (q.get('preset') === 'lobby') q.delete('preset')
  let ignored = 0
  // A section (ci-worse, plan-goal) is opened by its page's blocks and part= (its registered url): b=<section> or
  // b=<section>@XL reads as that address, the way it is written back (widget contract 7). A section that is a block
  // (ci-worse@S) opens its own card in S, M and L; a plan section's S is a plan card.
  const b0 = q.get('b')
  if (b0 != null) {
    const kept: string[] = []
    const parts = (q.get('part') ?? '').split(',').filter(Boolean)
    for (const tok of b0.split(',').map(t => t.trim().replace(/^[^@]+/, id => NOW_ID.get(id) ?? id))) {
      const m = /^([a-z][a-z-]+?)(?:@(s|S|M|L|XL))?$/.exec(tok)
      const at = m ? SECTION_AT.get(m[1]) : undefined
      if (!m || !at || (m[2] != null && m[2] !== 'XL' && isBlockId(m[1]))) { kept.push(tok); continue }
      if (m[2] != null && m[2] !== 'XL') ignored++
      for (const b of at.blocks) if (!kept.includes(b)) kept.push(b)
      if (!parts.includes(at.part)) parts.push(at.part)
    }
    q.set('b', kept.join(','))
    if (parts.length) q.set('part', parts.join(','))
  }
  for (const k of new Set(q.keys())) if (!KEYS.has(k)) ignored++
  const blocks: BlockId[] = []
  const notes: BriefSpec['notes'] = []
  const summaryAll = q.get('form') === 'summary'
  if (q.get('form') != null && q.get('form') !== '' && !summaryAll && q.get('form') !== 'full') ignored++
  const cards: CardId[] = []
  const drawIn: Partial<Record<CardId, WidgetFamily>> = {}
  const full: PlanCardId[] = []
  let preset: string | null = null
  const pg = q.get('page')
  const page = pg != null && /^my-[a-z0-9][a-z0-9-]{0,60}$/.test(pg) ? pg : null
  if (pg != null && page == null) ignored++
  const po = q.get('proposal')
  const proposal = po != null && /^[0-9a-f]{64}$/.test(po) ? po : null
  if (po != null && proposal == null) ignored++
  const pr = q.get('preset')
  if (pr != null && pr !== '') {
    const p = UI_PRESETS.find(x => x.id === pr)
    if (p) {
      preset = p.id
      // A preset with plain: S draws its blocks that work out no summary in the frame's default S face; others leave them out.
      for (const b of p.blocks) {
        if (cards.includes(b as CardId)) continue
        if (isCardBlock(b) || (p.plain === 'S' && isBlockId(b))) cards.push(b as CardId)
        else ignored++
      }
    } else ignored++
  }
  let raw = q.get('b')
  // The plan page's old address (b=line-plan, the whole drawing) opens the preset plan now: the cards say what the
  // drawing said (plan page step 6). The drawing stays one click away: form=full, part= or round= keep it.
  if (raw?.trim() === 'line-plan' && preset == null && q.get('form') !== 'full' && q.get('part') == null && q.get('round') == null) {
    const p = UI_PRESETS.find(x => x.id === 'plan')
    if (p) {
      preset = p.id
      for (const b of p.blocks) if (isCardBlock(b) && !cards.includes(b)) cards.push(b)
      raw = null
    }
  }
  if ((raw == null || raw.trim() === '') && preset == null && page == null) blocks.push(...DEFAULT_BLOCKS)
  else if (raw != null)
    for (const part of raw.split(',')) {
      const id = part.trim()
      const note = /^note-([0-9a-f]{12})(?:@([a-z-]+))?$/.exec(id)
      const plan = /^(plan-[a-z-]+?)(?:@(s|S|M|L|XL))?$/.exec(id)
      const own = /^([a-z][a-z-]+?)@(s|S|M|L|XL)$/.exec(id)
      // @s: the card in its own family; @S|@M|@L|@XL: in that one, when the block declares it (widget contract 7).
      const asCard = (card: CardId, f: string | undefined) => {
        if (!cards.includes(card)) cards.push(card)
        if (f == null || f === 's') return
        if ((FAMILY_OF.get(card) ?? ['S']).includes(f as WidgetFamily)) drawIn[card] = f as WidgetFamily
        else ignored++
      }
      if (plan && isPlanCard(plan[1])) {
        const card = plan[1]
        if (plan[2] || summaryAll) asCard(card, plan[2]); else if (!full.includes(card)) full.push(card)
      } else if (own && isStationCard(own[1])) {
        asCard(own[1], own[2])
      } else if (own && isBlockId(own[1])) {
        // A block with no summary form: S is the frame's default face, XL its table; it has no M or L face yet.
        const b = own[1] as BlockId
        if (own[2] === 'XL') { if (!blocks.includes(b)) blocks.push(b) } else if (own[2] === 's' || own[2] === 'S') asCard(b, undefined)
        else { ignored++; asCard(b, undefined) }
      } else if (summaryAll && isStationCard(id)) {
        if (!cards.includes(id)) cards.push(id)
      } else if (note) {
        const section = note[2]
        if (section && (blocks.at(-1) !== 'line-plan' || !(PLAN_SECTIONS as readonly string[]).includes(section))) ignored++
        else if (!notes.some(n => n.id === note[1])) notes.push({ id: note[1], at: blocks.length, ...(section ? { section: section as PlanSectionId } : {}) })
      } else if (isBlockId(id)) {
        if (!blocks.includes(id as BlockId)) blocks.push(id as BlockId)
      } else if (id !== '') ignored++
    }
  // Checked against the blocks' own names only: a preset not found falls to the page's default blocks above.
  const asked = [...(pr ? [pr] : []), ...(raw ? raw.split(',').map(x => x.trim()).filter(Boolean) : [])]
  const noSuch = asked.length > 0 && preset == null && page == null && !cards.length && !raw?.includes('note-') && (pr && !raw?.trim() ? true : !blocks.length)
  const named = (key: string): string | null => {
    const v = q.get(key)
    if (v == null || v === '') return null
    if (NAME.test(v)) return v
    ignored++
    return null
  }
  const pipeline = named('pipeline')
  const domain = named('domain')
  const repo = named('repo')
  // A preset about one line's work (about_line) that lists plan cards reads that line's plan unless the address names one.
  const about = preset ? UI_PRESETS.find(x => x.id === preset) : undefined
  // The lead may be a class the page has no block of: the class's own stand-ins answer for the page's line.
  const bd = q.get('lead')
  const aClass = CLASSES.find(c => c.id === bd)
  const stands: CardId[] = about && aClass && !byClass(cards, about).some(g => g.kind === aClass.id) ? aClass.stand_in.filter(isCardBlock) : []
  cards.push(...stands)
  const band = bd && (aClass || (about && cards.includes(bd as CardId)) || (pr == null && raw == null && bd === 'all')) ? bd : null
  if (bd && !band) ignored++
  const line = named('line') ?? (about?.about_line && about.blocks.some(isPlanCard) ? about.about_line : null) ?? (about && stands.length ? pageLine(about) : null)
  const scope = named('scope')
  const fromRaw = named('from')
  const from = fromRaw && UI_PRESETS.some(p => p.id === fromRaw) ? fromRaw : null
  if (fromRaw && !from) ignored++
  const p = q.get('part')
  const requested = p == null ? null : p.split(',').map(id => id.trim()).filter(Boolean)
  const isPlan = (id: string) => (PLAN_SECTIONS as readonly string[]).includes(id)
  const isCi = (id: string) => (CI_SECTIONS as readonly string[]).includes(id)
  if (requested) for (const id of requested) if (!isPlan(id) && !isCi(id)) ignored++
  // A part= naming only CI sections leaves the plan's sections alone, and the other way round.
  const part = requested == null || (!requested.some(isPlan) && requested.some(isCi)) ? null : PLAN_SECTIONS.filter(id => requested.includes(id))
  const ciPart = requested == null || !requested.some(isCi) ? null : CI_SECTIONS.filter(id => requested.includes(id))
  let group: CardState | null = null
  const gr = q.get('group')
  if (gr != null && gr !== '') {
    if ((CARD_STATES as readonly string[]).includes(gr)) group = gr as CardState
    else ignored++
  }

  const only = q.get('only') === '1'
  const rw = q.get('row')
  let row: string | null = null
  if (rw != null && rw !== '') {
    if (/^[A-Za-z0-9._-]{1,40}$/.test(rw)) row = rw
    else ignored++
  }
  // Plan blocks in their full form are the line-plan drawing cut to their sections (one group's section with group=);
  // cards need the line-plan block too, built whole, drawn only when the address shows it.
  const namedPlan = blocks.includes('line-plan')
  let planPart = part
  // plan-items draws its own full form from the built view; the rest are line-plan sections.
  const drawn = full.filter(id => id !== 'plan-items')
  if (drawn.length) {
    const want = new Set(drawn.flatMap(id => FULL_FORM[id]))
    if (!namedPlan) planPart = PLAN_SECTIONS.filter(id => want.has(id) || (part ?? []).includes(id))
  }
  if ((full.length || cards.some(isPlanCard)) && !namedPlan) blocks.push('line-plan')
  // A station card is worked out from its block: build it, and draw its table only when the address names it.
  const cardOnly: BlockId[] = []
  for (const c of cards) if (!isPlanCard(c) && !blocks.includes(c as BlockId)) { blocks.push(c as BlockId); cardOnly.push(c as BlockId) }
  // open=: cards of this page, in the order opened; an unknown one, or any on a board, is left out and counted.
  const open: CardId[] = []
  const op = q.get('open')
  if (op != null && op !== '') {
    const canOpen = opensInPlace({ cards: cards.length ? cards : null, preset })
    for (const id of op.split(',').map(x => x.trim()).filter(Boolean)) {
      if (canOpen && cards.includes(id as CardId) && !open.includes(id as CardId)) open.push(id as CardId)
      else ignored++
    }
  }
  const opened = open.slice(-OPEN_MAX)
  let goal: string | null = null
  const g = q.get('goal')
  if (g != null && g !== '') {
    if (GOAL.test(g)) goal = g
    else ignored++
  }
  let round: string | null = null
  const r = q.get('round')
  if (r != null && r !== '') {
    if (ROUND.test(r)) round = r
    else ignored++
  }
  let order: PlanOrder = 'urgency'
  let auditOrder: AuditOrder = 'due'
  const o = q.get('order')
  if (o != null && o !== '') {
    if ((PLAN_ORDERS as readonly string[]).includes(o)) order = o as PlanOrder
    else if (o === 'line') auditOrder = 'line'
    else ignored++
  }
  const rules = q.get('rules') === '1'
  const whole = q.get('whole') === '1'
  const lobby = [...q.keys()].every(k => k === 'line' || k === 'as' || k === 'lead' || k === 'at' || k === 'w' || k === 'by' || k === 'proposal')
  let words = false
  const w = q.get('words')
  if (w === '1') words = true
  else if (w != null && w !== '' && w !== '0') ignored++
  let days = DEFAULT_DAYS
  const d = q.get('days')
  if (d != null && d !== '') {
    const n = /^\d{1,2}$/.test(d) ? Number(d) : NaN
    if (n >= 1 && n <= MAX_DAYS) days = n
    else ignored++
  }
  let as: BriefSpec['as'] = 'page'
  const a = q.get('as')
  if (a === 'text') as = 'text'
  else if (a != null && a !== '' && a !== 'page') ignored++
  let view: BriefView = 'table'
  const v = q.get('view')
  if (v != null && v !== '') {
    if ((VIEWS as readonly string[]).includes(v)) view = v as BriefView
    else ignored++
  }
  let of: OwedSource | null = null
  const ofQ = q.get('of')
  if (ofQ != null && ofQ !== '') {
    if ((OWED_SOURCES as readonly string[]).includes(ofQ)) of = ofQ as OwedSource
    else ignored++
  }
  let auditState: AuditState = 'all'
  const stateQ = q.get('state')
  if (stateQ != null && stateQ !== '') {
    if ((AUDIT_STATES as readonly string[]).includes(stateQ)) auditState = stateQ as AuditState
    else ignored++
  }
  let due: OwedDue | null = null
  const dueQ = q.get('due')
  if (dueQ != null && dueQ !== '') {
    if ((OWED_DUES as readonly string[]).includes(dueQ)) due = dueQ as OwedDue
    else ignored++
  }
  return { ...(noSuch ? { noSuch } : {}), ...(repo ? { repo } : {}), ...(scope ? { scope } : {}), ...(from ? { from } : {}), blocks, pipeline, domain, line, goal, round, order, part: planPart, ciPart, words, rules, ...(whole ? { whole } : {}), ...(stands.length ? { stands } : {}), lobby, days, as, view, notes, cards: cards.length ? cards : null, ...(Object.keys(drawIn).length ? { drawIn } : {}), cardOnly, preset, ...(only ? { only } : {}), ...(page ? { page } : {}), ...(proposal ? { proposal } : {}), ...(opened.length ? { open: opened } : {}), full, planFull: namedPlan || drawn.length > 0, group, ...(band ? { band } : {}), row, of, due, auditState, auditOrder, ignored }
}

/** The address for a recipe (what the skill teaches an agent to write). */
export function briefHash(spec: Pick<BriefSpec, 'blocks' | 'pipeline' | 'days'> & { stands?: CardId[]; domain?: string | null; repo?: string | null; line?: string | null; scope?: string | null; from?: string | null; goal?: string | null; round?: string | null; order?: PlanOrder; part?: BriefSpec['part']; ciPart?: BriefSpec['ciPart']; words?: boolean; rules?: boolean; whole?: boolean; as?: BriefSpec['as']; view?: BriefView; notes?: BriefSpec['notes']; cards?: BriefSpec['cards']; drawIn?: BriefSpec['drawIn']; cardOnly?: BriefSpec['cardOnly']; full?: BriefSpec['full']; preset?: string | null; page?: string | null; proposal?: string | null; layout?: BriefSpec['layout']; open?: BriefSpec['open']; planFull?: boolean; group?: CardState | null; band?: string | null; only?: boolean; row?: string | null; of?: OwedSource | null; due?: OwedDue | null }): string {
  const q = new URLSearchParams()
  const items: string[] = []
  // A preset's cards are its own; cards the address added, and the line-plan drawing beside cards, are written out.
  // A summary the user keeps a list for (applyLayout): its list is its own, as a preset's is.
  const presetCards = new Set<string>(spec.layout ?? (spec.preset ? UI_PRESETS.find(p => p.id === spec.preset)?.blocks ?? [] : []))
  for (const c of spec.stands ?? []) presetCards.add(c)
  if (spec.page) q.set('page', spec.page)
  if (spec.preset) q.set('preset', spec.preset)
  if (spec.proposal) q.set('proposal', spec.proposal)
  for (const c of spec.cards ?? []) if (!presetCards.has(c) || spec.drawIn?.[c]) items.push(`${c}@${spec.drawIn?.[c] ?? 's'}`)
  for (const f of spec.full ?? []) items.push(f)
  // line-plan added only to build the cards or a full form is not written: the address names what it shows.
  const onlyToBuild = ((spec.cards ?? []).some(isPlanCard) || (spec.full?.length ?? 0) > 0) && spec.planFull === false
  const fullParts = new Set((spec.full ?? []).flatMap(f => (f === 'plan-items' ? [] : FULL_FORM[f])))
  const built = new Set<string>(spec.cardOnly ?? [])
  spec = { ...spec, blocks: (onlyToBuild ? spec.blocks.filter(b => b !== 'line-plan') : spec.blocks).filter(b => !built.has(b)), part: spec.full?.length && spec.part ? (spec.part.every(p => fullParts.has(p)) ? null : spec.part) : spec.part }
  const token = (n: BriefSpec['notes'][number]) => `note-${n.id}${n.section ? `@${n.section}` : ''}`
  spec.blocks.forEach((b, i) => {
    for (const n of spec.notes ?? []) if (n.at === i) items.push(token(n))
    items.push(b)
  })
  for (const n of spec.notes ?? []) if (n.at >= spec.blocks.length) items.push(token(n))
  if (items.length || (!spec.preset && !spec.page)) q.set('b', items.join(','))
  if (spec.pipeline) q.set('pipeline', spec.pipeline)
  if (spec.domain) q.set('domain', spec.domain)
  if (spec.repo) q.set('repo', spec.repo)
  if (spec.line) q.set('line', spec.line)
  if (spec.scope) q.set('scope', spec.scope)
  if (spec.from) q.set('from', spec.from)
  if (spec.goal) q.set('goal', spec.goal)
  if (spec.round) q.set('round', spec.round)
  if (spec.order && spec.order !== 'urgency') q.set('order', spec.order)
  if (spec.part != null || spec.ciPart != null) q.set('part', [...(spec.part ?? []), ...(spec.ciPart ?? [])].join(','))
  if (spec.words) q.set('words', '1')
  if (spec.rules) q.set('rules', '1')
  if (spec.whole) q.set('whole', '1')
  if (spec.days !== DEFAULT_DAYS) q.set('days', String(spec.days))
  if (spec.view && spec.view !== 'table') q.set('view', spec.view)
  if (spec.group) q.set('group', spec.group)
  if (spec.band) q.set('lead', spec.band)
  if (spec.only) q.set('only', '1')
  if (spec.row) q.set('row', spec.row)
  if (spec.of) q.set('of', spec.of)
  if (spec.due) q.set('due', spec.due)
  if (spec.open?.length) q.set('open', spec.open.join(','))
  if (spec.as === 'text') q.set('as', 'text')
  // The whole drawing alone says form=full: its bare old address opens the preset plan now (plan page step 6).
  if (q.get('b') === 'line-plan' && !spec.preset && !q.has('part') && !q.has('round')) q.set('form', 'full')
  return `#${BRIEF_HASH}?${q.toString().replace(/%2C/g, ',').replace(/%40/g, '@')}`
}

/** The X-Bifrost-View header one opening of the brief sends (brief-use): the face and the blocks, at most 20, so the
 *  platform counts console_page_views_total{page,format} and brief_block_reads_total{block}. get_brief sends the same
 *  form from the MCP (mcp/platform/src/briefTool.ts briefView). */
export function briefViewHeader(spec: Pick<BriefSpec, 'blocks' | 'as'>): string {
  const names = [...new Set(spec.blocks)].slice(0, 20)
  return `page=brief; format=${spec.as === 'text' ? 'text' : 'page'}${names.length ? `; blocks=${names.join(',')}` : ''}`
}

/** The widgets a summary may hold: a card, or a block drawn in its S face (a preset with plain S draws those). */
export const isSummaryWidget = (id: string): boolean => isCardBlock(id) || isBlockId(id)

/** The page key the user's list for this summary is kept under: its preset, or its own page; null on other pages. */
export const layoutKey = (spec: Pick<BriefSpec, 'preset' | 'page'>): string | null => spec.page ?? spec.preset ?? null

/** The summary's widgets by default: a preset's registered list; a page of the user's own starts empty. */
export function defaultLayout(spec: Pick<BriefSpec, 'preset' | 'page'>): string[] {
  if (spec.page) return []
  const p = spec.preset ? UI_PRESETS.find(x => x.id === spec.preset) : undefined
  return p ? p.blocks.filter(b => isCardBlock(b) || (p.plain === 'S' && isBlockId(b))) : []
}

/** A preset's default arrangement (BRIEF-SPEC 5k): its list, its blocks of each class standing together where the first
 *  of them would. A preset whose layout is its line's own: its list alone. */
export function presetArrangement(spec: Pick<BriefSpec, 'preset' | 'page'>): Arrangement {
  const list = defaultLayout(spec).filter(isSummaryWidget)
  const p = spec.preset && !spec.page ? UI_PRESETS.find(x => x.id === spec.preset) : undefined
  const groups: Arrangement['groups'] = {}
  const of = new Map<string, string>()
  ;(p && !p.own_layout ? byClass(list, p) : []).forEach(g => {
    groups[`group-${g.kind}`] = { title: CLASS_BY_ID[g.kind].name, size: 'XL', blocks: g.blocks }
    g.blocks.forEach(b => of.set(b, `group-${g.kind}`))
  })
  // The classes stand together, in their order, where the first widget of one would.
  const order: string[] = []
  for (const id of list) {
    if (!of.has(id)) order.push(id)
    else if (!order.some(o => o in groups)) order.push(...Object.keys(groups))
  }
  return { order, groups }
}

/** The spec with the user's kept list for its summary (BRIEF-SPEC 5f): the cards are the list, in its order; cards the
 *  address added beyond the preset stay after them. No list kept: the spec as it was. The list is read as an address
 *  that names each widget (b=<id>@s), so what the address works out for a card (the blocks it is built from, its reads)
 *  is worked out for a listed one too; the preset, the page and its title are then put back. */
export function applyLayout(spec: BriefSpec, pages: Record<string, BriefPageDef>): BriefSpec {
  const key = layoutKey(spec)
  const kept = key ? pages[key] : undefined
  const title = spec.page ? kept?.title ?? null : null
  if (!kept) {
    if (spec.page) return { ...spec, pageTitle: title, layout: [] }
    const grouped = presetArrangement(spec)
    return Object.keys(grouped.groups).length ? { ...spec, arrangement: grouped } : spec
  }
  const arrangement = arrangementOf(kept, [])
  const list = widgetsOf(arrangement).filter(isSummaryWidget) as CardId[]
  const preset = new Set(defaultLayout(spec))
  const added = (spec.cards ?? []).filter(c => !preset.has(c) && !list.includes(c))
  const cards = [...list, ...added]
  const back = { preset: spec.preset, ...(spec.page ? { page: spec.page } : {}), ...(spec.proposal ? { proposal: spec.proposal } : {}), layout: list, pageTitle: title, ignored: spec.ignored, arrangement }
  if (!cards.length) return { ...spec, cards: null, blocks: spec.page ? [] : spec.blocks, ...back }
  const { arrangement: _a, ...plain } = spec
  const named = parseBriefHash(briefHash({ ...plain, preset: null, page: null, layout: null, cards, drawIn: spec.drawIn ?? {} }))
  return { ...named, ...back }
}
