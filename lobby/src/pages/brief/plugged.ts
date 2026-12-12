import { type AgentReads, type CodeLeft, type Data, HOST, type Host, type Plug, type Widget, start } from 'bifrost-sdk/agents'
import PROPOSAL from './categories.json'
import { type BandKind, CLASSES as BLOCK_CLASSES, UI_BLOCKS, UI_PRESETS, pageLine, presetAddress, type RegisteredBlock } from './blockRegistry'
import { buildAside, historyAside } from './asides'
import { BRIEF_KEYS, LOBBY_KEYS, isPlanCard, isSummaryWidget, parseBriefHash } from './briefSpec'
import { DOMAINS, DOMAIN_BY_ID, domainOfSeat, onMap } from './scopeDomains'
import { cardWidget } from './widgets/card'
import type { ScopeData, WidgetModule } from './widgets/widget'

/*
 * What this Console plugs into the engine (sdk/): its domains, its blocks that are widgets, and how its addresses are
 * read. Loading this file starts the engine; the page hands it the rest (lobby.tsx), get_brief needs no more.
 */

/** A block's home domain: the one it is counted in; null: none, so it counts in the lobby alone. */
export const homeOf = (b: RegisteredBlock): string | null => (b.home !== undefined ? b.home : domainOfSeat(b.line))
/** The domain a block counts in, by its id: its line's. */
export const blockHome = (id: string): string | null => { const b = UI_BLOCKS.find(x => x.id === id); return b ? homeOf(b) : null }
/** Every block that is a widget: of a class, not a scene nor a part of another block's page, and no reason given not to. */
export const WIDGET_BLOCKS: readonly RegisteredBlock[] = UI_BLOCKS.filter(b => b.class && b.kind === 'block' && b.product === 'brief' && !b.no_widget && (b.home !== undefined || !b.no_summary))
const COUNTED: ReadonlySet<string> = new Set(WIDGET_BLOCKS.map(b => b.id))
/** The other blocks a person may still find and put on a page: shown there, and counted nowhere. One that reads a line's
 *  plan (line) needs a page that has a line. */
export const SPARE_BLOCKS: readonly (RegisteredBlock & { class: BandKind; plan: boolean })[] = UI_BLOCKS.flatMap(b => (b.class && b.kind === 'block' && !COUNTED.has(b.id) && isSummaryWidget(b.id) ? [{ ...b, class: b.class, plan: isPlanCard(b.id) }] : []))
/** The line a domain's blocks are read for. */
export const domainLine = (dom: string): string | null => {
  // A system put in here is a domain of no line's (sdk-audit m_01M9J6PME5: its page stopped drawing on PROD).
  const d = DOMAIN_BY_ID.get(dom), p = d && UI_PRESETS.find(x => x.id === d.preset)
  return d ? ((p && pageLine(p)) ?? d.seats.find(s => !s.endsWith('*')) ?? null) : null
}
/** The pages that are no domain's (a Board, what is owed), for a domain. */
const boardsOf = (dom: string): { name: string; href: string }[] => {
  const line = domainLine(dom)
  return line ? UI_PRESETS.filter(p => !DOMAINS.some(d => d.preset === p.id)).map(p => ({ name: p.name, href: presetAddress(p, line) })) : []
}
/** What a domain's page's address begins with, when the registry has a page for it. */
const pageOf = (preset: string | undefined): string | undefined => {
  const p = preset ? UI_PRESETS.find(x => x.id === preset) : undefined, line = p && /[?&]line=([^&<]+)(?:&|$)/.exec(p.url)?.[1]
  return p && `preset=${p.id}${line ? `&line=${line}` : ''}`
}

const MODULES = new Map<string, WidgetModule>()
/** The widgets' own modules, put in by whoever can find their files: the page (widgetModules.ts) and get_brief (agentText.ts). */
export const plugIn = (modules: readonly WidgetModule[]): void => { for (const m of modules) MODULES.set(m.block, m) }

/** The blocks a widget is drawn from, its own first. */
export const blocksOf = (id: string): string[] => [id, ...(MODULES.get(id)?.with ?? [])]
/** The blocks whose cards a domain's widgets are drawn from. */
export const cardIdsOf = (dom: string | null): string[] => [...new Set(WIDGET_BLOCKS.filter(b => homeOf(b) === dom).flatMap(b => blocksOf(b.id)))]

/** Which of what every widget is handed a block's module looked at. */
const touched = new Map<string, Set<string>>()
export const touchedBy = (id: string): ReadonlySet<string> => touched.get(id) ?? new Set()
const watched = (d: ScopeData, id: string): ScopeData => { const s = touched.get(id) ?? new Set<string>(); touched.set(id, s); return new Proxy(d, { get: (t, k) => { if (typeof k === 'string') s.add(k); return t[k as keyof ScopeData] } }) }

const formOf = (b: RegisteredBlock) => ({ id: b.id, was: b.was, name: b.name, tab: b.tab, class: b.class!, home: homeOf(b), ask: b.ask, answers: b.answers, goal: b.summary?.goal, goal_by: b.summary?.goal_by, counts: b.summary?.main, keeper: b.line, reads: b.reads, fresh_min: b.fresh_min, goes_with: b.goes_with, sum_of: b.sum_of, not_counted: b.not_counted })
/** A block as the engine takes a widget: by its module where it has one, else by its card. */
export const plugOf = (b: RegisteredBlock, modules: ReadonlyMap<string, WidgetModule> = MODULES): Plug => ({
  ...formOf(b),
  get split() { const m = modules.get(b.id); return !!m && 'of' in m },
  get asks() { const m = modules.get(b.id); return !!m && 'asks' in m },
  parts: () => [b.id, ...(modules.get(b.id)?.with ?? [])].map(id => ({ id, name: UI_BLOCKS.find(x => x.id === id)?.name ?? id })),
  make(of: Data) {
    const d = of as ScopeData, m = modules.get(b.id), card = d.cards.get(b.id), w = watched(d, b.id)
    const made = !m ? (card ? cardWidget(card, b.class!, homeOf(b)) : undefined) : 'make' in m ? m.make(w, card) : m.rows(w, card)
    if (made === undefined) return d.dark.get(b.id)
    // Up to when it is and what of it was not read are its cards' to say, its own block's first.
    const unread = [card, ...(m?.with ?? []).map(id => d.cards.get(id))].flatMap(c => c?.unread ?? [])
    // One name wherever it is shown: the registry's, which the lists and its back say too.
    const timed = <W extends Omit<Widget, 'id' | 'domain'>>(w: W): W => (w.dark ? { ...w, name: b.name } : { ...(card?.upTo === undefined ? {} : { upTo: card.upTo }), ...(unread.length ? { unread } : {}), ...w, name: b.name })
    if (Array.isArray(made)) return m && 'of' in m ? { rows: made as { domain: string | null }[], of: (rows, domain) => timed(m.of(rows, w, domain)) } : undefined
    return typeof made === 'string' ? made : timed(made as Widget)
  },
})
const spareOf = (b: (typeof SPARE_BLOCKS)[number]): Plug => ({ ...plugOf(b, new Map()), spare: true, of_domain: b.plan })

const KEYS: ReadonlySet<string> = new Set([...LOBBY_KEYS, 'preset', 'days'])
/** The domain an address opens the lobby at; undefined: it opens a page with its own blocks named, or a Board. */
function opens(hash: string, q: URLSearchParams): string | null | undefined {
  const preset = q.get('preset') === 'lobby' ? null : q.get('preset')
  // A key the pages of blocks know opens one of them; one that nobody knows is left out, and the lobby opens (sdk-audit m_01M9KGK7XM, 5).
  if ([...q.keys()].some(k => !KEYS.has(k) && BRIEF_KEYS.has(k))) return undefined
  // A system put in here is a domain the engine stands on, not one of the map's (sdk-audit m_01M9J4H5D3, 1).
  const at = q.get('at'), dom = preset ? DOMAINS.find(d => d.preset === preset)?.id : DOMAINS.find(d => d.id === at)?.id ?? HOST.domains.find(d => d.id === at)?.id ?? null
  return !preset && !parseBriefHash(hash).lobby ? undefined : dom
}

/** The seat that keeps the map, where this system's domains are added: the line of the map's page, as the registry
 *  says it (ui-blocks.json presets map), never written here (scan.py hardcoded_ids); its page is its domain's. */
const MAP_PAGE = UI_PRESETS.find(p => p.id === 'map'), MAP_KEEPER = (MAP_PAGE && pageLine(MAP_PAGE)) ?? 'the map'
/** What the platform's MCP calls the three changes. */
export const CHANGE_CALLS = { try: 'try_widget_change', make: 'make_widget_change', undo: 'undo_widget_change' } as const
/** Where Bifrost still needs code of its own to plug in, each a list (forms-acceptance 11): read when Plug in is drawn. */
const codeLeft = (): CodeLeft[] => [
  { kind: 'goals', name: 'Goals', why: "none in code: a domain's goal is put in by the Goal form and kept", items: HOST_OF.domains.filter(d => d.goal).map(d => ({ id: d.id, name: d.name })) },
  { kind: 'drawn', name: 'Drawn widgets', why: 'each draws its own picture from a module of its own, not from a form', items: WIDGET_BLOCKS.filter(b => MODULES.has(b.id)).map(b => ({ id: b.id, name: b.name ?? b.id, at: `#brief?w=${b.id}` })) },
  { kind: 'goes bad', name: 'Can go bad', why: "none in code: whether each widget can go bad is the hourly check's, kept with its report", items: [] },
  { kind: 'domains', name: "A source's domain", why: 'what each thing the platform gives is of, written in categories.json until the map says it', items: Object.entries((PROPOSAL as { things: Record<string, string> }).things).map(([id, of]) => ({ id, name: `${id}: ${of.replace('|', ', ')}` })) },
]

/** What agents read of its pages: the platform's count of #brief blocks read, by harness, over the last 7 whole days,
 *  the Console's left out (api/internal/evalreadings/viewreads.go; the SDK's own Agent reads, sdk-audit 1.0 F). */
export type ViewReads = { window: { from: string; to: string; days: number }; readings: { name: string; labels?: Record<string, string>; value: number | null }[] }
export function agentReadsOf(j: ViewReads): AgentReads {
  const by: Record<string, number> = {}
  for (const r of j.readings) { const h = r.labels?.harness; if (r.name === 'brief_block_reads' && h && h !== 'console' && r.value) by[h] = (by[h] ?? 0) + r.value }
  return { by, days: j.window.days, from: j.window.from, to: j.window.to }
}
/** How the record is read: handed in by the page (usePlugs.ts), which signs in; what get_brief loads imports nothing of
 *  the Console's (agentImports.test). */
type Reader = () => Promise<ViewReads>
let viewReads: Reader | null = null
const awaiting = new Set<(f: Reader) => void>()
export const readViewReadsBy = (f: Reader): void => { viewReads = f; for (const g of [...awaiting]) g(f); awaiting.clear() }
/** In a browser the page hands the reader in as it loads, maybe after the SDK's page asks (opened at its address): it is
 *  waited for, READER_WAIT_MS at most, never taken for no record (sdk-audit, check of 1.0.0). Elsewhere none comes. */
export const READER_WAIT_MS = 10_000
export const readerOf = (wait: boolean, ms = READER_WAIT_MS): Promise<Reader | null> => viewReads || !wait ? Promise.resolve(viewReads)
  : new Promise(done => { const f = (r: Reader) => { clearTimeout(t); done(r) }, t = setTimeout(() => { awaiting.delete(f); done(null) }, ms); awaiting.add(f) })
const agentReads = async (): Promise<AgentReads> => {
  const read = await readerOf(typeof window !== 'undefined')
  if (!read) throw new Error('it is read where the Lobby runs, signed in')
  return agentReadsOf(await read())
}

export const HOST_OF: Host = {
  // The system a source says it is plugged into, when it is this one (sdk-audit m_01M9KRBP5S).
  root: '#brief', id: 'bifrost.lobby', systemId: 'bifrost', name: 'Bifrost', zone: 'America/Chicago',
  // Its keeper: the seats that work on it; none, and the page says it has no keeper (onboarding.md, first answer).
  domains: DOMAINS.map(d => ({ id: d.id, name: d.name, page: pageOf(d.preset), about: onMap(d.id), boards: boardsOf(d.id), ...(d.heard ? { heard: d.heard } : {}), ...(d.seats.length ? { keeper: d.seats.join(', ') } : {}) })),
  plugs: [...WIDGET_BLOCKS.map(b => plugOf(b)), ...SPARE_BLOCKS.map(spareOf)],
  heard: Object.fromEntries(BLOCK_CLASSES.map(c => [c.id, c.heard])),
  classes: BLOCK_CLASSES.map(({ id, name, asks }) => ({ id, name, asks })),
  // Another application is connected at a host of Bifrost's alone.
  connects: ['*.bifrost.lan'],
  // One domain's Sources as cards first, whole; the rest once the Owner has seen it (row 10, sdk-audit m_01M9JXNK0B).
  cards: DOMAINS.filter(d => d.cards).map(d => d.id),
  // The platform's MCP tools that change what is plugged in (mcp/platform src/registerWidgets.ts): the page names them (sdk-audit 12-11, 1).
  calls: CHANGE_CALLS,
  // Its domains are the map's, kept by the catalog line; the Domain form takes none here (sdk-audit 12-11, 2).
  domainsFrom: { name: 'map', by: MAP_KEEPER, at: `#brief?${pageOf(DOMAIN_BY_ID.get(domainOfSeat(MAP_KEEPER) ?? '')?.preset) ?? ''}` },
  // Whether each widget can go bad is the hourly check's, kept with its report (check/goesBad.ts): nothing of it is in code.
  codeLeft,
  agentReads,
  opens, aside: { build: buildAside, history: historyAside },
}
start(HOST_OF)
