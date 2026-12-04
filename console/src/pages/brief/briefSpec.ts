/*
 * The brief's recipe, read from the address (#brief?b=…&pipeline=…&days=…). An agent answers a question about its
 * line by handing over this address; the page reads every number from the system when it opens. The address chooses
 * blocks and a scope only: it carries no number and no text, and anything else in it is ignored (counted, never
 * echoed back, so an address cannot make the page say something).
 */

import { SERVICE_BLOCKS } from './servicesBlocks'

export const CI_BLOCKS = ['ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures'] as const
export type CiBlockId = (typeof CI_BLOCKS)[number]
/** The blocks there are, in the order the page shows them when the address does not say. */
export const BLOCKS = [...SERVICE_BLOCKS, ...CI_BLOCKS] as const
export type BlockId = (typeof BLOCKS)[number]

export const BRIEF_HASH = 'brief'
export const DEFAULT_DAYS = 7
export const MAX_DAYS = 31
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const KEYS = new Set(['b', 'pipeline', 'domain', 'days', 'as', 'view'])
/** How a block is drawn: its table, one bar per day (trend) or each row's part of the whole (share). The same few for every block. */
export const VIEWS = ['table', 'trend', 'share'] as const
export type BriefView = (typeof VIEWS)[number]

export type BriefSpec = {
  blocks: BlockId[]
  /** One CI pipeline by its short name (platform, infra, frontend…), or every pipeline. */
  pipeline: string | null
  /** One domain by its id (the action catalog's domains), or every domain. */
  domain: string | null
  days: number
  /** The face: the page for people, or 'text', the same blocks as compact text for an agent to judge from. */
  as: 'page' | 'text'
  /** How the blocks are drawn (VIEWS); a block that cannot be drawn so keeps its table and says so. */
  view: BriefView
  /** Agents' notes (note-<id> in b), each with how many blocks come before it. */
  notes: { id: string; at: number }[]
  /** How many parts of the address were not understood (an unknown block, parameter or value). */
  ignored: number
}

/** Whether a location hash opens the brief (#brief or #brief?…). */
export function isBriefHash(hash: string): boolean {
  const h = hash.replace(/^#/, '')
  return h === BRIEF_HASH || h.startsWith(`${BRIEF_HASH}?`)
}

export function parseBriefHash(hash: string): BriefSpec {
  const h = hash.replace(/^#/, '')
  const q = new URLSearchParams(h.includes('?') ? h.slice(h.indexOf('?') + 1) : '')
  let ignored = 0
  for (const k of new Set(q.keys())) if (!KEYS.has(k)) ignored++
  const blocks: BlockId[] = []
  const notes: BriefSpec['notes'] = []
  const raw = q.get('b')
  if (raw == null || raw.trim() === '') blocks.push(...BLOCKS)
  else
    for (const part of raw.split(',')) {
      const id = part.trim()
      const note = /^note-([0-9a-f]{12})$/.exec(id)
      if (note) {
        if (!notes.some(n => n.id === note[1])) notes.push({ id: note[1], at: blocks.length })
      } else if ((BLOCKS as readonly string[]).includes(id)) {
        if (!blocks.includes(id as BlockId)) blocks.push(id as BlockId)
      } else if (id !== '') ignored++
    }
  const named = (key: string): string | null => {
    const v = q.get(key)
    if (v == null || v === '') return null
    if (NAME.test(v)) return v
    ignored++
    return null
  }
  const pipeline = named('pipeline')
  const domain = named('domain')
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
  return { blocks, pipeline, domain, days, as, view, notes, ignored }
}

/** The address for a recipe (what the skill teaches an agent to write). */
export function briefHash(spec: Pick<BriefSpec, 'blocks' | 'pipeline' | 'days'> & { domain?: string | null; as?: BriefSpec['as']; view?: BriefView; notes?: BriefSpec['notes'] }): string {
  const q = new URLSearchParams()
  const items: string[] = []
  spec.blocks.forEach((b, i) => {
    for (const n of spec.notes ?? []) if (n.at === i) items.push(`note-${n.id}`)
    items.push(b)
  })
  for (const n of spec.notes ?? []) if (n.at >= spec.blocks.length) items.push(`note-${n.id}`)
  q.set('b', items.join(','))
  if (spec.pipeline) q.set('pipeline', spec.pipeline)
  if (spec.domain) q.set('domain', spec.domain)
  if (spec.days !== DEFAULT_DAYS) q.set('days', String(spec.days))
  if (spec.view && spec.view !== 'table') q.set('view', spec.view)
  if (spec.as === 'text') q.set('as', 'text')
  return `#${BRIEF_HASH}?${q.toString().replace(/%2C/g, ',')}`
}
