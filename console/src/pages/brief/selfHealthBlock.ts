/*
 * Platform self-check (#brief?b=self-health; line 0-foundation-decouple): do the platform's own probes (API, Console,
 * GitOps) answer on STG and PROD. Asked 「平台自己通不通」「控制面探针都过了吗」.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (infra ·
 * self-health, ZONE-2), get_brief from the platform (/api/v1/self-health). The route answers one object: a list of
 * probes, each with its category (api, console, gitops), environment, status and detail, and `overall`, the platform's
 * own verdict over them. The card follows `overall` (ok is clear, anything else is watch); this file only picks the
 * probes that are not ok and lays the rest out.
 *
 * A failed read, or an answer with `error`, is unmeasured, never "all ok" (LAW-8).
 * Made by scripts/ui-blocks/new_block.py --shape object, then filled in by hand.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { clip } from './briefKit'

export const SELF_HEALTH_BLOCKS = defineBlocks('self-health')
export type SelfHealthId = (typeof SELF_HEALTH_BLOCKS)[number]

export type SelfProbe = { id: string; category: string; env?: string; url?: string; status: string; detail?: string; latency_ms?: number }
export type SelfHealthAnswer = { generated_at?: string; probes: SelfProbe[]; overall: string; viewer_env?: string }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: probes is a list of objects with an id and a status, and overall is a word, or it throws. */
export function selfHealthOf(body: unknown): SelfHealthAnswer {
  if (!isObj(body)) throw new Error('platform self-check: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.overall !== 'string' || !Array.isArray(body.probes)) throw new Error('platform self-check: unexpected answer: no overall or probes')
  for (const p of body.probes) {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.status !== 'string') throw new Error('platform self-check: unexpected answer: a probe without id or status')
  }
  return body as unknown as SelfHealthAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const SELF_HEALTH_SOURCE = blockSource<SelfHealthAnswer>({
  name: 'self-health', label: 'platform self-check', path: '/api/v1/self-health', engine: { group: 'infra', name: 'self-health', params: {} },
  parse: selfHealthOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=self-health'
const SOURCE = '/api/v1/self-health (engine infra · self-health)'
const ok = (p: SelfProbe): boolean => p.status === 'ok'

/** The full form (XL, as=page, as=text): one row per probe. */
function table(id: SelfHealthId, src: BriefSources): Block {
  const r = SELF_HEALTH_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, source: SOURCE, columns: ['Probe', 'Category', 'Env', 'Status', 'Detail', 'Latency'], cols: [{ role: 'text', wrap: 'word' }, {}, {}, {}, { role: 'text', wrap: 'word' }, {}] as Block['cols'] }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `platform self-check not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows: Cell[][] = r.data.probes.map(p => [
    { text: p.id },
    { text: p.category ?? '–' },
    p.env ? { text: p.env } : muted('–'),
    { text: p.status, ...(ok(p) ? {} : { tone: 'down' as const }) },
    p.detail ? { text: clip(p.detail, 120) } : muted('–'),
    p.latency_ms == null ? muted('–') : { text: `${p.latency_ms} ms` },
  ])
  return { ...base, rows, empty: 'the platform lists no probe' }
}

/** The probes that are not ok, as the route said them. At most 3. */
function exceptionsOf(probes: SelfProbe[]): CardException[] {
  return probes.filter(p => !ok(p)).slice(0, 3).map(p => ({ key: 'you' as const, text: p.id, aside: `${p.status}${p.detail ? ` · ${clip(p.detail, 40)}` : ''}`, href: HREF }))
}

/** The card (S): how many probes are ok, and the platform's own verdict. */
function card(id: SelfHealthId, src: BriefSources, now: number): CardSummary {
  const r = SELF_HEALTH_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'platform API, Console, GitOps · STG and PROD', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  const s = r.data
  const good = s.probes.filter(ok).length
  const exceptions = exceptionsOf(s.probes)
  const clear = s.overall === 'ok'
  return {
    ...base, at: s.generated_at || base.at,
    main: { value: `${good}/${s.probes.length}`, unit: 'probes ok', tone: clear ? 'done' : 'you' },
    say: clear ? `all ${s.probes.length} probes answer ok` : `overall ${s.overall}: ${s.probes.length - good} of ${s.probes.length} probes not ok`,
    state: clear ? 'clear' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

export function selfHealthBlock(id: SelfHealthId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Platform self-check (Brief spec 3b): its block, and the source it reads. */
export const SELF_HEALTH = blockModule({ ids: SELF_HEALTH_BLOCKS, readings: noReadings(SELF_HEALTH_BLOCKS), build: selfHealthBlock, card: true, sources: [SELF_HEALTH_SOURCE] })
