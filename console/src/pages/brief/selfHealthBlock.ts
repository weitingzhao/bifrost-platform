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

import { defineBlocks } from './blockRegistry'
import { type Block, type Cell, muted } from './briefCells'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { clip, isObj } from './briefKit'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const SELF_HEALTH_BLOCKS = defineBlocks('self-health')

export type SelfProbe = { id: string; category: string; env?: string; url?: string; status: string; detail?: string; latency_ms?: number }
export type SelfHealthAnswer = { generated_at?: string; probes: SelfProbe[]; overall: string; viewer_env?: string }

/** The answer checked: probes is a list of objects with an id and a status, and overall is a word, or it throws. */
export function selfHealthOf(body: unknown): SelfHealthAnswer {
  answerObject(body, 'platform self-check')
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

const HREF = '#brief?b=self-health'
const ok = (p: SelfProbe): boolean => p.status === 'ok'

/** The full form (XL, as=page, as=text): one row per probe. */
function table(answer: SelfHealthAnswer): Face {
  const rows: Cell[][] = answer.probes.map(p => [
    { text: p.id },
    { text: p.category ?? '–' },
    p.env ? { text: p.env } : muted('–'),
    { text: p.status, ...(ok(p) ? {} : { tone: 'down' as const }) },
    p.detail ? { text: clip(p.detail, 120) } : muted('–'),
    p.latency_ms == null ? muted('–') : { text: `${p.latency_ms} ms` },
  ])
  return { rows, empty: 'the platform lists no probe' }
}

/** The probes that are not ok, as the route said them. At most 3. */
function exceptionsOf(probes: SelfProbe[]): CardException[] {
  return probes.filter(p => !ok(p)).slice(0, 3).map(p => ({ key: 'you' as const, text: p.id, aside: `${p.status}${p.detail ? ` · ${clip(p.detail, 40)}` : ''}`, href: HREF }))
}

/** The card (S): how many probes are ok, and the platform's own verdict. */
function card(answer: SelfHealthAnswer): CardFace {
  const s = answer
  const good = s.probes.filter(ok).length
  const exceptions = exceptionsOf(s.probes)
  const clear = s.overall === 'ok'
  return {
    at: s.generated_at,
    main: { value: `${good}/${s.probes.length}`, unit: 'probes ok', tone: clear ? 'done' : 'you' }, met: { good, of: s.probes.length },
    say: clear ? `all ${s.probes.length} probes answer ok` : `overall ${s.overall}: ${s.probes.length - good} of ${s.probes.length} probes not ok`,
    state: clear ? 'clear' : 'watch', ...(clear ? {} : { fault: s.overall }), exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

/** Platform self-check (Brief spec 3b): its block, and the source it reads. */
export const SELF_HEALTH = sourceBlock({
  ids: SELF_HEALTH_BLOCKS, source: SELF_HEALTH_SOURCE, scope: 'platform API, Console, GitOps · STG and PROD',
  frame: { columns: ['Probe', 'Category', 'Env', 'Status', 'Detail', 'Latency'], cols: [{ role: 'text', wrap: 'word' }, {}, {}, {}, { role: 'text', wrap: 'word' }, {}] as Block['cols'] },
  table, card,
})
export const selfHealthBlock = SELF_HEALTH.build
