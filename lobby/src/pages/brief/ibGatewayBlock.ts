/*
 * IB gateway (#brief?b=ib-gateway; line 0-foundation-decouple): is the IB gateway up, and which of its slots hold a TWS
 * session. Asked 「IB 网关通不通」「TWS 连着吗」. Read only: no control, no account content (an account id or a snapshot in
 * the answer is not read).
 *
 * Its source is declared here (blockSource.ts, Brief spec 3b): the page through the engine (infra · ib-gateway.status,
 * ZONE-2), get_brief from the platform (/api/v1/plugins/ib-gateway/status), which judges the whole (reachability) and each
 * slot; this file only picks and lays out. A failed read, or an answer with `error`, is unmeasured, never "up" (LAW-8).
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const IB_GATEWAY_BLOCKS = defineBlocks('ib-gateway')
export type IbGatewayId = (typeof IB_GATEWAY_BLOCKS)[number]

/** GET /api/v1/plugins/ib-gateway/status as served (the fields the block reads). */
export type IbSlot = { slot: string; status?: string; connected: boolean; detail?: string }
export type IbGatewayStatus = { reachability: string; mode?: string; deployment?: { ready?: string; reachability?: string; detail?: string }; redis_reachability?: string; slots: IbSlot[] }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked, or it throws, so a bad answer is a reason. */
export function ibGatewayOf(body: unknown): IbGatewayStatus {
  if (!isObj(body)) throw new Error('IB gateway: unexpected answer: not one object')
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.reachability !== 'string' || !Array.isArray(body.slots)) throw new Error('IB gateway: unexpected answer: no reachability or slots')
  for (const s of body.slots) if (!isObj(s) || typeof s.slot !== 'string' || typeof s.connected !== 'boolean') throw new Error('IB gateway: unexpected answer: a slot without a name or connected')
  return body as unknown as IbGatewayStatus
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const IB_GATEWAY_SOURCE = blockSource<IbGatewayStatus>({
  name: 'ib-gateway', label: 'IB gateway', engine: { group: 'infra', name: 'ib-gateway.status', params: {} },
  parse: ibGatewayOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=ib-gateway'

/** Who set a slot aside and when, by its record (memory): the gateway is at its goal without it. The status answer does not know. */
const ASIDE: Record<string, { since: string; record: string }> = { secondary: { since: '2026-11-12', record: 'mem_01M8YB78PKDHQPRRQC6APP96N9' } }
const asideWords = (slot: string): string | undefined => ASIDE[slot] && `set aside ${ASIDE[slot].since} (Owner, ${ASIDE[slot].record})`
/** A slot without a session: why it is not the goal's, then why it does not connect. */
const slotWords = (s: IbSlot): string => [asideWords(s.slot), s.detail].filter(Boolean).join('; ')

const up = (word: string | undefined): boolean => word === 'ok'
const wordCell = (word: string | undefined): Cell => word ? { text: word, ...(up(word) ? {} : { tone: 'down' as const }) } : muted('–')

/** The full form (XL, as=page, as=text): the deployment, its Redis, then one row per slot. */
function table(id: IbGatewayId, src: BriefSources): Block {
  const r = IB_GATEWAY_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, source: '/api/v1/plugins/ib-gateway/status (engine infra · ib-gateway.status)', columns: ['What', 'State', 'Detail'], cols: [{ width: '28%', wrap: 'word' }, {}, { role: 'text', wrap: 'word' }] as Block['cols'] }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `IB gateway not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const g = r.data
  const detail = [g.deployment?.ready, g.mode].filter(Boolean).join(' · ')
  const rows: Cell[][] = [
    [{ text: 'Gateway' }, wordCell(g.deployment?.reachability), detail ? { text: detail } : muted('–')],
    [{ text: 'Its Redis' }, wordCell(g.redis_reachability), muted('–')],
    ...g.slots.map((s): Cell[] => [{ text: `Slot ${s.slot}` }, s.connected ? { text: 'connected' } : { text: s.status ?? 'not connected', tone: 'down' }, (s.connected ? s.detail : slotWords(s)) ? { text: s.connected ? s.detail! : slotWords(s) } : muted('–')]),
  ]
  return { ...base, rows }
}

/** The card (S): slots connected of all. */
function card(id: IbGatewayId, src: BriefSources, now: number): CardSummary {
  const r = IB_GATEWAY_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'TWS sessions by slot', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) return { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${plainReason(r.reason).text}`, state: 'unmeasured', exceptions: [] }
  const g = r.data
  const on = g.slots.filter(s => s.connected).length
  const part = (text: string, word: string | undefined): CardException[] => word && !up(word) ? [{ key: 'you', text, aside: word, href: HREF }] : []
  const exceptions: CardException[] = [
    ...part('gateway deployment', g.deployment?.reachability),
    ...part('its Redis', g.redis_reachability),
    ...g.slots.filter(s => !s.connected).map((s): CardException => ({ key: 'idle', text: `slot ${s.slot}`, aside: s.status ?? 'not connected', href: HREF })),
  ].slice(0, 3)
  const clear = up(g.reachability) && exceptions.length === 0
  // The gateway is at its goal with the host's slot alone (0-foundation-decouple, m_01M9F1V6V6).
  const host = g.slots.find(s => s.slot === 'host'), broken = exceptions.some(e => e.key === 'you') || host?.connected === false || on === 0
  const red = exceptions.some(e => e.key === 'you') || on === 0
  return {
    ...base, main: { value: `${on}/${g.slots.length}`, unit: 'slots connected', tone: clear ? 'done' : red ? 'you' : 'idle' }, ...(host ? { met: { good: host.connected ? 1 : 0, of: 1 } } : {}),
    say: clear ? 'the gateway is up and every slot holds a session' : !broken && host ? `the host slot holds its session; ${g.slots.filter(s => !s.connected).map(s => `${s.slot} is ${slotWords(s) || 'not connected'}`).join('; ')}` : `the platform reads the gateway as ${g.reachability}; ${g.slots.length - on} of ${g.slots.length} slots not connected${g.slots.filter(s => !s.connected && s.detail).map(s => `; ${s.slot}: ${s.detail}`).join('')}`,
    state: clear ? 'clear' : 'watch', ...(broken && !up(g.reachability) ? { fault: g.reachability } : {}), exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

export function ibGatewayBlock(id: IbGatewayId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** IB gateway (Brief spec 3b): its block, and the source it reads. */
export const IB_GATEWAY = blockModule({ ids: IB_GATEWAY_BLOCKS, readings: noReadings(IB_GATEWAY_BLOCKS), build: ibGatewayBlock, card: true, sources: [IB_GATEWAY_SOURCE] })
