import type { Given, Thing } from 'bifrost-sdk/agents'
import type { PlatformGet } from './briefText'
import PROPOSAL from './categories.json'
import CONNECTION from './engineReads.json'
import { DOMAINS, domainOfSeat } from './scopeDomains'

/*
 * What the platform has to give, as the platform itself says it: its interfaces, services and events are the map's
 * (GET /api/v1/catalog/capabilities), what a service is for is its MCP server's, what else the bus carries its
 * contract's, what an interface is asked with the engine's, and which of them answered lately is counted by Prometheus.
 * Nothing is listed here; what the platform does not say of a thing, the thing lacks (bifrost-sdk sources.ts). Its
 * numbers are its readout's (systemReadings.ts). Where a thing's category is not the map's, categories.json proposes one,
 * and its domain with it; the page says that it is a proposal.
 */

type Of = { domain?: string; category?: string }
type Line = { seat: string; routes?: (Of & { method: string; path: string })[]; tools?: (Of & { name: string; servers?: string[]; routes?: string[] })[]; events?: (Of & { type: string })[] }
type Tool = { name: string; description?: string; level?: string; method?: string; route?: string }
type Topic = { type: string; domain?: string; publisher?: string }
type Heard = { type: string; published?: number; last_event?: { at?: string } }
type Point = { labels?: Record<string, string>; value?: number | null }

/** Where the engine says what each of its reads takes. */
export const LIVE_PATH = '/engine/v1/live'
const DAY = 24, WEEK = 168
/** The label's values, counted by status class over the last hours: as the map counts requests (api/internal/catalog
 *  routecalls.go), what stood at its end less what stood at its start. */
async function counted(get: PlatformGet, metric: string, ns: string, by: string, hours: number): Promise<(key: string) => { good: number; refused: number; failed: number }> {
  const sel = `${metric}{namespace="${ns}"}`, n = new Map<string, number>()
  const ask = async (expr: string) => ((await get(`/api/v1/telemetry/promql?q=${encodeURIComponent(expr)}`)) as { points?: Point[] } | null)?.points ?? []
  const [end, start] = await Promise.all([ask(`sum by (${by}, status) (last_over_time(${sel}[${hours * 60 + 5}m]))`), ask(`sum by (${by}, status) (last_over_time(${sel}[5m] offset ${hours}h))`)])
  for (const [ps, sign] of [[end, 1], [start, -1]] as const) for (const p of ps) { const k = `${by.split(', ').map(l => p.labels?.[l] ?? '').join(' ')} ${p.labels?.status ?? ''}`; n.set(k, (n.get(k) ?? 0) + sign * (p.value ?? 0)) }
  return key => { const of = (...xs: string[]) => xs.reduce((t, x) => t + Math.max(0, n.get(`${key} ${x}`) ?? 0), 0); return { good: of('2xx', '3xx'), refused: of('4xx'), failed: of('5xx') } }
}
type Counts = Awaited<ReturnType<typeof counted>>
const answerOf = ({ good, refused, failed }: ReturnType<Counts>, when: string): Pick<Thing, 'answer' | 'untried'> =>
  good ? { answer: { ok: true, when } } : failed ? { answer: { ok: false, when, why: 'it failed each time it was asked (HTTP 5xx)' } } : refused ? { untried: `each time it was asked ${when} it refused (HTTP 4xx)` } : {}

const shape = (path: string) => path.split('?')[0]!.replace(/\{[^}]*\}/g, '{}').replace(/\/$/, '')
/** What each address is asked with, as the engine's reads say it. */
function takenBy(live: unknown): Map<string, { name: string; must?: boolean }[]> {
  const params = (live as { reads?: { params?: Record<string, Record<string, Record<string, { required?: boolean }>>> } } | null)?.reads?.params ?? {}, out = new Map<string, { name: string; must?: boolean }[]>()
  for (const [group, reads] of Object.entries(params)) for (const [name, takes] of Object.entries(reads)) {
    const path = (CONNECTION.reads as Record<string, string>)[`${group}:${name}`]
    if (!path) continue
    const had = out.get(shape(path)) ?? []
    // Of several reads of one address, what one can leave out may be left out.
    for (const [k, v] of Object.entries(takes)) { const x = had.find(y => y.name === k); if (!x) had.push({ name: k, ...(v.required && !out.has(shape(path)) ? { must: true } : {}) }); else if (!v.required && !path.includes(`{${k}}`)) delete x.must }
    out.set(shape(path), had)
  }
  return out
}

const first = (t: string | undefined) => t?.replace(/\s+/g, ' ').match(/^.*?[.。](?=\s|$)/)?.[0] ?? t
/** Until the map keeps a thing's category: the proposal's domain and category for it, or nothing it does not name. */
export function proposedFor(kind: Thing['kind'], id: string): { domain: string | null; category?: string; proposed: true } | null {
  const said = (PROPOSAL.things as Record<string, string>)[`${kind} ${id}`]
  if (said === undefined) return null
  const [domain, category] = said.split('|') as [string, string]
  return { domain: domain || null, ...(category ? { category } : {}), proposed: true }
}
/** The map's category when it keeps one; else the proposal's, with its domain. */
function placedIn(kind: Thing['kind'], id: string, x: Of, domain: string | null): Pick<Thing, 'domain' | 'category' | 'proposed'> {
  if (x.category) return { domain, category: x.category }
  const p = proposedFor(kind, id)
  return p ? (p.category ? p : { domain: p.domain }) : { domain }
}

export async function givenFrom(get: PlatformGet): Promise<Given> {
  const gone: string[] = []
  const of = async <T,>(what: string, ask: Promise<T>): Promise<T | null> => { try { return await ask } catch (e) { gone.push(`${what} (${e instanceof Error ? e.message : String(e)})`); return null } }
  const counts = async () => { const ns = ((await get('/health')) as { namespace?: string } | null)?.namespace ?? ''; return Promise.all([counted(get, 'http_requests_total', ns, 'handler, method', DAY), counted(get, 'mcp_tool_calls_total', ns, 'tool', WEEK)]) }
  const [map, mcp, bus, heard, live, calls] = await Promise.all([
    of('the map', get('/api/v1/catalog/capabilities')), of('what its tools say of themselves', get('/api/v1/mcp/tools')), of('what the bus carries', get('/api/v1/bus/contract')),
    of('when each event was last said', get('/api/v1/bus/observe?hours=168')), of('what each is asked with', get(LIVE_PATH)), of('which of them answered lately', counts()),
  ])
  const lines = (map as { lines?: Line[] } | null)?.lines ?? [], tools = new Map(((mcp as { tools?: Tool[] } | null)?.tools ?? []).map(t => [t.name, t]))
  const taken = takenBy(live), asks = [...tools.values()].filter(t => t.level === 'read' && t.route), topics = (bus as { topics?: Topic[] } | null)?.topics ?? []
  const said = new Map(((heard as { listening?: { topics?: Heard[] } } | null)?.listening?.topics ?? []).map(t => [t.type, t]))
  const home = (seat: string, x: Of) => domainOfSeat(seat) ?? ofMap(x.domain)
  const things: Thing[] = []
  const listed = new Set<string>()
  const event = (t: { type: string } & Of, domain: string | null, keeper?: string) => {
    if (listed.has(t.type)) return
    listed.add(t.type)
    const at = Date.parse(said.get(t.type)?.last_event?.at ?? '')
    things.push({ kind: 'event', id: t.type, ...placedIn('event', t.type, t, domain), ...(keeper ? { keeper } : {}), ...(Number.isNaN(at) ? {} : { answer: { ok: true, at } }) })
  }
  for (const l of lines) {
    for (const r of l.routes ?? []) {
      const path = r.path.replace(/(.)\/$/, '$1'), tool = asks.find(t => t.method === r.method && shape(t.route!) === shape(path)), words = first(tool?.description)
      const must = [...path.matchAll(/\{([^}:]*)[^}]*\}|\*/g)].map(m => ({ name: m[1] ?? 'the rest of its address', must: true })), takes = [...must, ...(taken.get(shape(path)) ?? []).filter(x => !must.some(m => m.name === x.name))]
      const id = `${r.method} ${path}`
      things.push({ kind: 'interface', id, ...placedIn('interface', r.path === path ? id : `${r.method} ${r.path}`, r, home(l.seat, r)), keeper: l.seat, ...(words ? { means: words } : {}), ...(takes.length || taken.has(shape(path)) ? { takes } : {}), writes: !(r.method === 'GET' || tool), ...(calls ? answerOf(calls[0](`${path} ${r.method}`), 'in the last day') : {}) })
    }
    for (const t of l.tools ?? []) {
      const is = tools.get(t.name), words = first(is?.description)
      things.push({ kind: 'service', id: t.name, ...placedIn('service', t.name, t, home(l.seat, t)), keeper: l.seat, ...(words ? { means: words } : {}), ...(is?.level ? { writes: is.level !== 'read' } : {}), ...(t.routes?.length ? { from: t.routes.map(r => `${is?.method ?? 'GET'} ${r}`) } : {}), ...(calls ? answerOf(calls[1](t.name), 'in the last week') : {}) })
    }
    for (const e of l.events ?? []) event(e, home(l.seat, e), l.seat)
  }
  // The bus carries more than the map has.
  for (const t of topics) event(t, ofMap(t.domain))
  const once = [...new Map(things.map(t => [`${t.kind} ${t.id}`, t])).values()]
  return { things: once, whole: !!map, ...(gone.length ? { why: `${gone.join('; ')}` } : {}) }
}
const ofMap = (id: string | undefined) => DOMAINS.find(d => (d.map ?? [d.id]).includes(id ?? ''))?.id ?? null
