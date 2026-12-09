/*
 * Owner's words (#brief?b=owner-said; line 1-plan): What the Owner said last, how long ago, and whether he has gone to sleep.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · owner-said,
 * ZONE-2), get_brief from the platform (/api/v1/agentrt/owner-said?limit=50&latest=true). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object; the TODOs are the line's to fill in.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { CT_DAY, clip } from './briefKit'

export const OWNER_SAID_BLOCKS = defineBlocks('owner-said')
export type OwnerSaidId = (typeof OWNER_SAID_BLOCKS)[number]

/** One message the Owner said, as the route gives it (lawstore OwnerSaid): when, from which machine, the words. */
export type SaidRow = { at: string; host: string; text: string; truncated: boolean }
/** What the route answers, as far as the block uses it: the newest messages oldest first (latest=true), and whether he
 *  has gone to sleep (lawstore.OwnerPresence over the last two days). */
export type OwnerSaidAnswer = { since: string; messages: SaidRow[]; asleep: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: one object with messages[] and presence.asleep, or it throws, so a failed read is a reason,
 *  never an empty block. */
export function ownerSaidOf(body: unknown): OwnerSaidAnswer {
  if (!isObj(body)) throw new Error('Owner words: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.since !== 'string' || !Array.isArray(body.messages) || !isObj(body.presence) || typeof body.presence.asleep !== 'boolean')
    throw new Error('Owner words: unexpected answer: no since, messages or presence')
  const messages = body.messages.map((m: unknown, i: number): SaidRow => {
    if (!isObj(m) || typeof m.said_at !== 'string' || Number.isNaN(Date.parse(m.said_at)) || typeof m.text !== 'string')
      throw new Error(`Owner words: unexpected answer: message ${i} has no time or words`)
    return { at: m.said_at, host: typeof m.host === 'string' ? m.host : '', text: m.text, truncated: m.truncated === true }
  })
  return { since: body.since, messages, asleep: body.presence.asleep }
}

/** Its source: the page asks the engine, get_brief the platform path. latest=true: past 50 the route keeps the newest. */
export const OWNER_SAID_SOURCE = blockSource<OwnerSaidAnswer>({
  name: 'owner-said', label: 'owner words', path: '/api/v1/agentrt/owner-said?limit=50&latest=true', engine: { group: 'agents', name: 'owner-said', params: { limit: '50', latest: 'true' } },
  parse: ownerSaidOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=owner-said'
const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const when = (iso: string) => CT_TIME.format(Date.parse(iso))
/** The words on one line, cut; a message the collector cut says so. */
const said = (m: SaidRow) => `${clip(m.text.replace(/\s+/g, ' ').trim(), 90)}${m.truncated ? ' …(cut)' : ''}`

/** The full form (XL, as=page, as=text): the newest messages, newest first. */
function table(id: OwnerSaidId, src: BriefSources): Block {
  const r = OWNER_SAID_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, columns: ['When (CT)', 'Host', 'Said'], cols: [{ role: 'text' as const }, { role: 'text' as const }, { role: 'text' as const, wrap: 'word' as const }], source: `/api/v1/agentrt/owner-said (engine agents · owner-said)` }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `owner words not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows = [...r.data.messages].reverse().map(m => [{ text: when(m.at) }, m.host ? { text: m.host } : muted('–'), { text: said(m) }])
  return { ...base, rows, ...(rows.length === 0 ? { empty: `nothing said since ${CT_DAY.format(Date.parse(r.data.since))}` } : {}) }
}

/** The card (S): when he last said something, and whether he has gone to sleep (a card for him waits until he is up). */
function card(id: OwnerSaidId, src: BriefSources, now: number): CardSummary {
  const r = OWNER_SAID_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'the Owner\'s last message, from the collected session transcripts', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null, exceptions: [] }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: 'last said' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured' }
  }
  const { messages, since, asleep } = r.data
  const last = messages[messages.length - 1]
  const state = 'clear' as const
  if (!last) return { ...base, main: { value: '0', unit: 'messages' }, say: `nothing said since ${CT_DAY.format(Date.parse(since))}${asleep ? '; gone to sleep' : ''}`, state }
  return {
    ...base,
    main: { value: when(last.at), unit: 'last said (CT)', ...(asleep ? { tone: 'idle' as const } : {}) },
    say: asleep ? 'gone to sleep: no card until he is up' : `awake: ${messages.length} message${messages.length === 1 ? '' : 's'} read, newest first in the full form`,
    state,
  }
}

export function ownerSaidBlock(id: OwnerSaidId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Owner's words (Brief spec 3b): its blocks, and the source they read. */
export const OWNER_SAID = blockModule({ ids: OWNER_SAID_BLOCKS, readings: noReadings(OWNER_SAID_BLOCKS), build: ownerSaidBlock, card: true, sources: [OWNER_SAID_SOURCE] })
