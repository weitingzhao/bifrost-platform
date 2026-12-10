/*
 * Owner's words (#brief?b=owner-said; line 1-plan): What the Owner said last, how long ago, and whether he has gone to sleep.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · owner-said,
 * ZONE-2), get_brief from the platform (/api/v1/agentrt/owner-said?limit=50&latest=true). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object; the TODOs are the line's to fill in.
 */

import { defineBlocks } from './blockRegistry'
import { muted } from './briefCells'
import { blockSource } from './blockSource'
import { CT_DAY, clip, CT_TIME, isObj } from './briefKit'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const OWNER_SAID_BLOCKS = defineBlocks('owner-said')

/** One message the Owner said, as the route gives it (lawstore OwnerSaid): when, from which machine, the words. */
export type SaidRow = { at: string; host: string; text: string; truncated: boolean }
/** What the route answers, as far as the block uses it: the newest messages oldest first (latest=true), and whether he
 *  has gone to sleep (lawstore.OwnerPresence over the last two days). */
export type OwnerSaidAnswer = { since: string; messages: SaidRow[]; asleep: boolean }

/** The answer checked: one object with messages[] and presence.asleep, or it throws, so a failed read is a reason,
 *  never an empty block. */
export function ownerSaidOf(body: unknown): OwnerSaidAnswer {
  answerObject(body, 'Owner words')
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

const when = (iso: string) => CT_TIME.format(Date.parse(iso))
/** The words on one line, cut; a message the collector cut says so. */
const said = (m: SaidRow) => `${clip(m.text.replace(/\s+/g, ' ').trim(), 90)}${m.truncated ? ' …(cut)' : ''}`

/** The full form (XL, as=page, as=text): the newest messages, newest first. */
function table(answer: OwnerSaidAnswer): Face {
  const rows = [...answer.messages].reverse().map(m => [{ text: when(m.at) }, m.host ? { text: m.host } : muted('–'), { text: said(m) }])
  return { rows, ...(rows.length === 0 ? { empty: `nothing said since ${CT_DAY.format(Date.parse(answer.since))}` } : {}) }
}

/** The card (S): when he last said something, and whether he has gone to sleep (a card for him waits until he is up). */
function card(answer: OwnerSaidAnswer): CardFace {
  const { messages, since, asleep } = answer
  const last = messages[messages.length - 1]
  const state = 'clear' as const
  if (!last) return { main: { value: '0', unit: 'messages' }, say: `nothing said since ${CT_DAY.format(Date.parse(since))}${asleep ? '; gone to sleep' : ''}`, state }
  return {
    main: { value: when(last.at).split(', ').pop()!, unit: `last said, ${CT_DAY.format(Date.parse(last.at))} CT`, ...(asleep ? { tone: 'idle' as const } : {}) },
    say: asleep ? 'gone to sleep: no card until he is up' : `awake: ${messages.length} message${messages.length === 1 ? '' : 's'} read, newest first in the full form`,
    state,
  }
}

/** Owner's words (Brief spec 3b): its blocks, and the source they read. */
export const OWNER_SAID = sourceBlock({
  ids: OWNER_SAID_BLOCKS, source: OWNER_SAID_SOURCE, scope: 'the Owner\'s last message, from the collected session transcripts', unit: 'last said',
  frame: { columns: ['When (CT)', 'Host', 'Said'], cols: [{ role: 'text' as const }, { role: 'text' as const }, { role: 'text' as const, wrap: 'word' as const }] },
  table, card,
})
export const ownerSaidBlock = OWNER_SAID.build
