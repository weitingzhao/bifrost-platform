/*
 * The brief's recipe, read from the address (#brief?b=…&pipeline=…&days=…). An agent answers a question about its
 * line by handing over this address; the page reads every number from the system when it opens. The address chooses
 * blocks and a scope only: it carries no number and no text, and anything else in it is ignored (counted, never
 * echoed back, so an address cannot make the page say something).
 */

import { SERVICE_BLOCKS } from './servicesBlocks'
import { LINE_BLOCKS } from './lineBlocks'
import { PLAN_SECTIONS, type PlanSectionId } from './planView'

export const CI_BLOCKS = ['ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures'] as const
export type CiBlockId = (typeof CI_BLOCKS)[number]
/** The CI page's sections, in its order, when the address names all five CI blocks: part= may keep some of them. */
export const CI_SECTIONS = ['glance', 'worse', 'pipelines', 'trend', 'flow', 'failures'] as const
export type CiSectionId = (typeof CI_SECTIONS)[number]
/** Blocks about the brief itself, only when named. */
export const BRIEF_BLOCKS = ['brief-use'] as const
/** The blocks there are, in the order the page shows them when the address does not say. */
export const BLOCKS = [...SERVICE_BLOCKS, ...CI_BLOCKS, ...LINE_BLOCKS, ...BRIEF_BLOCKS] as const
/** The blocks an address with no b shows: a line's blocks need line=, so they come only when named. */
export const DEFAULT_BLOCKS: readonly BlockId[] = [...SERVICE_BLOCKS, ...CI_BLOCKS]
export type BlockId = (typeof BLOCKS)[number]

export const BRIEF_HASH = 'brief'
export const DEFAULT_DAYS = 7
export const MAX_DAYS = 31
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const GOAL = /^[A-Za-z][A-Za-z0-9-]{0,15}$/
/** A round of a line (R2) or the next round's candidates (next). */
const ROUND = /^(R[1-9][0-9]{0,4}|next)$/
const KEYS = new Set(['b', 'pipeline', 'domain', 'line', 'goal', 'round', 'part', 'words', 'days', 'as', 'view'])
/** How a block is drawn: its table, one bar per day (trend) or each row's part of the whole (share). The same few for every block. */
export const VIEWS = ['table', 'trend', 'share'] as const
export type BriefView = (typeof VIEWS)[number]

export type BriefSpec = {
  blocks: BlockId[]
  /** One CI pipeline by its short name (platform, infra, frontend…), or every pipeline. */
  pipeline: string | null
  /** One domain by its id (the action catalog's domains), or every domain. */
  domain: string | null
  /** One line by its seat id (3-4-verify-release-ci), for the line blocks. */
  line: string | null
  /** One goal of that line by its id in the ledger (G2), for line-plan: only the items under it. */
  goal: string | null
  /** One round of that line (R1) or next, for line-plan's rounds: the one shown; null is the round going on. */
  round: string | null
  /** line-plan sections to keep, in standard order; null means all. */
  part: PlanSectionId[] | null
  /** CI page sections to keep, in the page's order; null means all. A part= id is a plan section or a CI section. */
  ciPart: CiSectionId[] | null
  /** words=1: the line blocks carry the line's own words (an item's text) under the table, marked as its own. */
  words: boolean
  days: number
  /** The face: the page for people, or 'text', the same blocks as compact text for an agent to judge from. */
  as: 'page' | 'text'
  /** How the blocks are drawn (VIEWS); a block that cannot be drawn so keeps its table and says so. */
  view: BriefView
  /** Agents' notes: at is the number of preceding blocks; section targets the preceding line-plan. */
  notes: { id: string; at: number; section?: PlanSectionId }[]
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
  if (raw == null || raw.trim() === '') blocks.push(...DEFAULT_BLOCKS)
  else
    for (const part of raw.split(',')) {
      const id = part.trim()
      const note = /^note-([0-9a-f]{12})(?:@([a-z-]+))?$/.exec(id)
      if (note) {
        const section = note[2]
        if (section && (blocks.at(-1) !== 'line-plan' || !(PLAN_SECTIONS as readonly string[]).includes(section))) ignored++
        else if (!notes.some(n => n.id === note[1])) notes.push({ id: note[1], at: blocks.length, ...(section ? { section: section as PlanSectionId } : {}) })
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
  const line = named('line')
  const p = q.get('part')
  const requested = p == null ? null : p.split(',').map(id => id.trim()).filter(Boolean)
  const isPlan = (id: string) => (PLAN_SECTIONS as readonly string[]).includes(id)
  const isCi = (id: string) => (CI_SECTIONS as readonly string[]).includes(id)
  if (requested) for (const id of requested) if (!isPlan(id) && !isCi(id)) ignored++
  // A part= naming only CI sections leaves the plan's sections alone, and the other way round.
  const part = requested == null || (!requested.some(isPlan) && requested.some(isCi)) ? null : PLAN_SECTIONS.filter(id => requested.includes(id))
  const ciPart = requested == null || !requested.some(isCi) ? null : CI_SECTIONS.filter(id => requested.includes(id))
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
  return { blocks, pipeline, domain, line, goal, round, part, ciPart, words, days, as, view, notes, ignored }
}

/** The address for a recipe (what the skill teaches an agent to write). */
export function briefHash(spec: Pick<BriefSpec, 'blocks' | 'pipeline' | 'days'> & { domain?: string | null; line?: string | null; goal?: string | null; round?: string | null; part?: BriefSpec['part']; ciPart?: BriefSpec['ciPart']; words?: boolean; as?: BriefSpec['as']; view?: BriefView; notes?: BriefSpec['notes'] }): string {
  const q = new URLSearchParams()
  const items: string[] = []
  const token = (n: BriefSpec['notes'][number]) => `note-${n.id}${n.section ? `@${n.section}` : ''}`
  spec.blocks.forEach((b, i) => {
    for (const n of spec.notes ?? []) if (n.at === i) items.push(token(n))
    items.push(b)
  })
  for (const n of spec.notes ?? []) if (n.at >= spec.blocks.length) items.push(token(n))
  q.set('b', items.join(','))
  if (spec.pipeline) q.set('pipeline', spec.pipeline)
  if (spec.domain) q.set('domain', spec.domain)
  if (spec.line) q.set('line', spec.line)
  if (spec.goal) q.set('goal', spec.goal)
  if (spec.round) q.set('round', spec.round)
  if (spec.part != null || spec.ciPart != null) q.set('part', [...(spec.part ?? []), ...(spec.ciPart ?? [])].join(','))
  if (spec.words) q.set('words', '1')
  if (spec.days !== DEFAULT_DAYS) q.set('days', String(spec.days))
  if (spec.view && spec.view !== 'table') q.set('view', spec.view)
  if (spec.as === 'text') q.set('as', 'text')
  return `#${BRIEF_HASH}?${q.toString().replace(/%2C/g, ',').replace(/%40/g, '@')}`
}

/** The X-Bifrost-View header one opening of the brief sends (brief-use): the face and the blocks, at most 20, so the
 *  platform counts console_page_views_total{page,format} and brief_block_reads_total{block}. get_brief sends the same
 *  form from the MCP (mcp/platform/src/briefTool.ts briefView). */
export function briefViewHeader(spec: Pick<BriefSpec, 'blocks' | 'as'>): string {
  const names = [...new Set(spec.blocks)].slice(0, 20)
  return `page=brief; format=${spec.as === 'text' ? 'text' : 'page'}${names.length ? `; blocks=${names.join(',')}` : ''}`
}
