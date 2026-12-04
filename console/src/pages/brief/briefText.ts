import { type Block, type BriefSources, type Evaluation, type Read, briefDigest, buildBlocks, knownPipeline, readingNames, twoWindowNames } from './briefModel'
import { type BlockId, type BriefSpec, MAX_DAYS } from './briefSpec'
import { seriesNames } from './briefViews'

/*
 * What a recipe reads, and the agent's text face, kept free of React and of the Console's fetch helpers so the
 * platform MCP server's get_brief imports this very module (with briefSpec, briefModel, briefCells, servicesBlocks):
 * the page and the tool decide the same reads and draw the same blocks, so both faces carry the same numbers.
 */

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

const needs = (blocks: readonly BlockId[], ...ids: BlockId[]) => ids.some(id => blocks.includes(id))

/** Which sources a recipe's blocks read; the readout's span is 31 days, so the window before needs days × 2 ≤ 31. */
export type BriefPlan = {
  names: string[]
  twoNames: string[]
  /** days × 2, or null when it is past the readout's span (no window before for the services then). */
  twoDays: number | null
  tools: boolean
  actions: boolean
  hooks: boolean
  overview: boolean
  /** The readings to read per day (view=trend), else none. */
  series: string[]
}

export function briefPlan(spec: BriefSpec): BriefPlan {
  const b = spec.blocks
  const twoNames = twoWindowNames(b)
  const twoDays = spec.days * 2
  return {
    names: readingNames(b),
    twoNames,
    twoDays: twoNames.length > 0 && twoDays <= MAX_DAYS ? twoDays : null,
    tools: needs(b, 'services', 'services-tools'),
    actions: needs(b, 'services', 'services-actions', 'services-can'),
    hooks: needs(b, 'services', 'services-skills', 'services-hooks'),
    overview: needs(b, 'services', 'services-current'),
    series: spec.view === 'trend' ? seriesNames(b) : [],
  }
}

export function windowLine(spec: BriefSpec, from?: string, to?: string): string {
  const span = spec.days === 1 ? 'the last whole day' : `the last ${spec.days} whole days`
  // The window's end is the start of the day after its last day.
  const last = to ? CT_DAY.format(new Date(new Date(to).getTime() - 1)) : null
  const first = from ? CT_DAY.format(new Date(from)) : null
  const dates = first && last ? (first === last ? ` (${last})` : ` (${first} – ${last})`) : ''
  return `${span}${dates}, beside the ${spec.days === 1 ? 'day' : `${spec.days} days`} before`
}

/** The line under the title: when it was read, the window, and the pipeline as the readings name it (an address
 *  naming none the readings know shows no text of its own). */
export function headLine(spec: BriefSpec, ev: Evaluation | undefined, readAt: number | undefined): string {
  const pipeline = spec.pipeline ? (knownPipeline(ev, spec.pipeline) ? ` · pipeline ${knownPipeline(ev, spec.pipeline)}` : ' · unknown pipeline') : ''
  return (readAt ? `Read ${CT.format(new Date(readAt))} CT · ` : '') + windowLine(spec, ev?.window?.from, ev?.window?.to) + pipeline
}

/** The text face's first line, then the blocks. */
export function briefText(spec: BriefSpec, blocks: Block[], head: string, denied = false): string {
  const extra = (spec.ignored > 0 ? ` · ${spec.ignored} part(s) of the address left out` : '') + (denied ? ' · some reads refused: sign in on the Console' : '')
  return briefDigest(`Brief · ${head}${extra}`, blocks)
}

/** A platform GET (the MCP server's own client, with its token): the answer's body, or a throw. */
export type PlatformGet = (path: string) => Promise<unknown>

async function readOne<T>(what: string, run: () => Promise<unknown>, check: (body: unknown) => T): Promise<Read<T>> {
  try {
    return { ok: true, data: check(await run()) }
  } catch (e) {
    return { ok: false, reason: `${what}: ${e instanceof Error ? e.message : String(e)}` }
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const fail = (what: string): never => {
  throw new Error(`${what}: unexpected answer`)
}

function evaluationOf(body: unknown): Evaluation {
  return isObj(body) && Array.isArray(body.readings) ? (body as Evaluation) : fail('evaluation readings')
}

/**
 * The recipe's sources from the platform API directly (the routes the engine reads stand in front of for the page):
 * GET /api/v1/readings/evaluation, /api/v1/mcp/tools, /api/v1/actions, /api/v1/agent/hosts/hooks,
 * /api/v1/mcp/overview and /health. A read that fails is that source's reason, never a 0.
 */
export async function readBriefSources(spec: BriefSpec, get: PlatformGet): Promise<{ sources: BriefSources; evaluation?: Evaluation }> {
  const plan = briefPlan(spec)
  const evalPath = (days: number, names: string[], compare: boolean) =>
    `/api/v1/readings/evaluation?${new URLSearchParams({ days: String(days), name: names.join(','), ...(compare ? { compare: '1' } : {}) })}`
  const [evaluation, two, tools, actions, hooks, overview, health, series] = await Promise.all([
    plan.names.length === 0 ? Promise.resolve<Read<Evaluation>>({ ok: true, data: { readings: [] } }) : readOne('evaluation readings', () => get(evalPath(spec.days, plan.names, true)), evaluationOf),
    plan.twoDays == null ? Promise.resolve(undefined) : readOne('evaluation readings', () => get(evalPath(plan.twoDays as number, plan.twoNames, false)), evaluationOf),
    plan.tools
      ? readOne('MCP tools', () => get('/api/v1/mcp/tools'), b => {
          if (!isObj(b) || !Array.isArray(b.tools)) fail('MCP tools')
          const o = b as { tools: { name: string; description: string; implemented?: boolean }[]; implemented_count?: number }
          return { tools: o.tools.filter(t => typeof t?.name === 'string'), implemented_count: Number(o.implemented_count ?? 0) }
        })
      : Promise.resolve(undefined),
    plan.actions
      ? readOne('actions', () => get('/api/v1/actions'), b =>
          Array.isArray(b) ? b.filter((a): a is { id: string; tier: string; domain?: string; description: string } => isObj(a) && typeof a.id === 'string' && typeof a.tier === 'string') : fail('actions'),
        )
      : Promise.resolve(undefined),
    plan.hooks ? readOne('host hooks', () => get('/api/v1/agent/hosts/hooks'), b => (isObj(b) && Array.isArray(b.hosts) ? b : fail('host hooks'))) : Promise.resolve(undefined),
    plan.overview ? readOne('MCP overview', () => get('/api/v1/mcp/overview'), b => (isObj(b) ? b : fail('MCP overview'))) : Promise.resolve(undefined),
    readOne('health', () => get('/health'), b => (isObj(b) && typeof b.namespace === 'string' ? b.namespace : null)),
    plan.series.length === 0
      ? Promise.resolve(undefined)
      : readOne('per-day readings', () => get(`/api/v1/readings/evaluation?${new URLSearchParams({ series: 'day', days: String(spec.days), name: plan.series.join(',') })}`), evaluationOf),
  ])
  const ns = health.ok ? health.data : null
  const sources: BriefSources = {
    evaluation,
    ...(two ? { servicesTwoWindows: two } : {}),
    ...(tools ? { mcpTools: tools } : {}),
    ...(actions ? { actions } : {}),
    ...(hooks ? { hooks } : {}),
    ...(overview ? { mcpOverview: overview } : {}),
    ...(series ? { series } : {}),
    prodRecords: ns == null ? null : ns === 'bifrost-platform-prod',
  }
  return { sources, ...(evaluation.ok ? { evaluation: evaluation.data } : {}) }
}

/** get_brief's whole answer: the recipe's blocks as the text face, read now from the platform. */
export async function briefTextFromPlatform(spec: BriefSpec, get: PlatformGet, now = Date.now()): Promise<string> {
  const { sources, evaluation } = await readBriefSources(spec, get)
  return briefText(spec, buildBlocks(spec, sources), headLine(spec, evaluation, now))
}
