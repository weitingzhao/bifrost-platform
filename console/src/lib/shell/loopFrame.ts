import { HOME_ROUTE, LEGACY_HASH_REDIRECTS, locationId, resolveConsoleHash, resolveHashTab } from '@/lib/shell/consoleRoutes'
import { LINES_PLAN_HASH } from '@/lib/shell/linesPlan'

/*
 * The Loop frame: the menus follow the two loops
 * drawn as one figure eight. Loop is home; Laws, Plan and Audit are where the Owner takes part; Crew, Work, Payload
 * and Platform are where he watches. Each menu has one row of tabs. A tab opens a page that already exists (its
 * address is the old one, so links and bookmarks keep working) or a page of this frame (#loop…); what is not built
 * yet says so.
 *
 * The default frame. ?frame=classic switches this browser back to the classic frame, ?frame=loop returns to this one,
 * ?frame=live draws the live frame over the same pages.
 */

const FLAG = 'bifrost.console.frame'
/** The frame a browser that never chose one gets: Loop, unless the build says classic (the test config does). */
const DEFAULT_FRAME = import.meta.env.VITE_CONSOLE_DEFAULT_FRAME === 'classic' ? 'classic' : 'loop'

/** The frame this browser asked for: ?frame= sets it and it stays; else the build's default. */
function askedFrame(): 'loop' | 'classic' | 'live' {
  const asked = new URLSearchParams(window.location.search).get('frame')
  const known = (v: string | null): v is 'loop' | 'classic' | 'live' => v === 'loop' || v === 'classic' || v === 'live'
  try {
    if (known(asked)) localStorage.setItem(FLAG, asked)
    const kept = localStorage.getItem(FLAG)
    return known(asked) ? asked : known(kept) ? kept : DEFAULT_FRAME
  } catch {
    return known(asked) ? asked : DEFAULT_FRAME
  }
}

/** The Loop frame's pages and addresses: the Loop frame itself, and the live frame drawn over the same pages. */
export function loopFrameOn(): boolean {
  if (typeof window === 'undefined') return false
  return askedFrame() !== 'classic'
}

/**
 * The live frame (?frame=live, LANE-UIDESIGN shell v5): no fixed menu and no tab row; a sidebar of live things
 * whose scope button holds the menus, the page in a pane, a dock on the phone. Same pages and addresses as Loop.
 */
export function liveFrameOn(): boolean {
  if (typeof window === 'undefined') return false
  return askedFrame() === 'live'
}

/**
 * A page opened beside another in the live frame (?pane=1, inside the frame's own iframe): the same page with no
 * frame around it. Read from this address only; it never changes the frame the browser keeps.
 */
export function paneFrameOn(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('pane') === '1'
}

/** The address a beside pane loads: this Console, frameless, at `href`. */
export const paneSrc = (href: string, path = typeof window === 'undefined' ? '/' : window.location.pathname): string => `${path}?pane=1${href.startsWith('#') ? href : `#${href}`}`

export type LoopGroup = 'home' | 'take-part' | 'watch'
/** aliases: other addresses that open this tab (old links, notifications). */
export type LoopTab = { label: string; href: string; aliases?: string[] }
export type LoopMenu = { id: string; label: string; group: LoopGroup; segment: string; question: string; tabs: LoopTab[] }

export const LOOP_MENU: readonly LoopMenu[] = [
  { id: 'loop', label: 'Loop', group: 'home', segment: 'The whole loop', question: 'Is the loop moving, where is it stuck, and what waits for me?', tabs: [
    // The whole loop and everything waiting on the Owner, on one page.
    { label: 'Overview', href: '#command', aliases: ['#command?section=waiting', '#loop'] },
    { label: 'For your info', href: '#command?section=for-your-info' },
    // The switches the Owner works himself: stop and resume all agent work, the GPU machine's power.
    { label: 'Controls', href: '#command?section=controls', aliases: ['#command?section=gpu-power', '#command?section=work-control'] },
    { label: 'Decided', href: '#records?tab=closed' },
    // The map of everything, reachable before only from search.
    { label: 'Map', href: '#loop-map' },
  ] },
  { id: 'laws', label: 'Laws', group: 'take-part', segment: 'Legislation', question: 'Which laws hold, which issues are open, what changes are proposed?', tabs: [
    { label: 'In force', href: '#command?section=laws' },
    { label: 'Issues', href: '#command?section=issues' },
    { label: 'Amendments', href: '#command?section=amendments' },
    { label: 'Framework', href: '#command?section=law-framework' },
  ] },
  { id: 'plan', label: 'Plan', group: 'take-part', segment: 'Administration', question: 'What is in the plan, who has it, how far along, what got through?', tabs: [
    { label: 'Plan', href: LINES_PLAN_HASH },
    { label: 'Tickets', href: '#command?section=tickets' },
    { label: 'Ledgers', href: '#command?section=ledgers' },
    { label: 'Dispatch', href: '#loop-soon?id=dispatch' },
    { label: 'Enforcement', href: '#command?section=law-walls' },
    { label: 'Done for you', href: '#command?section=done-for-you' },
    { label: 'History', href: '#records?tab=work' },
  ] },
  { id: 'audit', label: 'Audit', group: 'take-part', segment: 'Audit', question: 'Do the results match the plan and the laws, and where does each finding go?', tabs: [
    { label: 'Readings', href: '#command?section=law-effect' },
    { label: 'Conclusions', href: '#command?section=audit' },
    { label: 'Pains', href: '#loop-soon?id=pains' },
    { label: 'Log', href: '#records?tab=audit' },
    { label: 'Patrol', href: '#records?tab=patrol' },
  ] },
  { id: 'crew', label: 'Crew', group: 'watch', segment: 'Lines take the work', question: 'Who is working, and what can they do?', tabs: [
    { label: 'People', href: '#crew?section=people' },
    { label: 'Activity', href: '#work?section=activity' },
    { label: 'Lines', href: '#collaboration?look=console' },
    { label: 'Capability', href: '#crew?section=capability-evidence' },
    { label: 'Skills & tools', href: '#brief?b=services-skills,services-tools' },
    { label: 'References', href: '#crew?section=references' },
  ] },
  { id: 'work', label: 'Work', group: 'watch', segment: 'Build and release', question: 'Is the work getting built and released?', tabs: [
    { label: 'Report', href: '#work?section=report' },
    { label: 'CI', href: '#work?section=ci' },
    { label: 'Delivery', href: '#work?section=delivery' },
    { label: 'Boundaries', href: '#work?section=delivery-boundaries' },
    { label: 'Releases', href: '#releases' },
    { label: 'Lineage', href: '#work?section=commit-lineage' },
  ] },
  // One tab per payload. Fixed for now; to come from the tenant registry so a new payload adds itself.
  { id: 'payload', label: 'Payload', group: 'watch', segment: 'Results: the business', question: 'How is what we deliver doing?', tabs: [
    { label: 'Overview', href: '#services' },
    { label: 'Trade', href: '#services?section=applications' },
    { label: 'IB', href: '#ib' },
    { label: 'Market data', href: '#data?section=market-data' },
    { label: 'Flex', href: '#data?section=flex' },
    { label: 'Research', href: '#data?section=research' },
    { label: 'Plugins', href: '#data?section=plugins' },
    { label: 'Versions', href: '#services?section=versions' },
  ] },
  { id: 'platform', label: 'Platform', group: 'watch', segment: 'Results: the rocket', question: 'Is the machine that carries the payload fine?', tabs: [
    { label: 'Health', href: '#status' },
    { label: 'Overview', href: '#system' },
    { label: 'Cluster', href: '#infrastructure?section=cluster' },
    { label: 'Network', href: '#infrastructure?section=network' },
    { label: 'Hosts', href: '#infrastructure?section=hosts' },
    { label: 'Storage & backup', href: '#infrastructure?section=backup' },
    { label: 'Bus', href: '#observation?layer=flows' },
  ] },
]

/** The frame's own pages: not in the classic routes, so the shell must not send them home. */
/** The four ways to look at the system; the Console is the one these menus belong to. */
export const WORLD_VIEWS = [
  { id: 'console', label: 'Console', href: '#command', note: 'You, on the loop' },
  { id: 'city', label: 'City', href: '#city?look=city', note: 'The system as a city' },
  { id: 'signals', label: 'Signals', href: '#observation', note: 'Readings as they come' },
  { id: 'agents', label: 'Agents', href: '#collaboration', note: 'Who is talking' },
] as const

export const LOOP_ONLY_ROUTES = ['loop', 'loop-issues', 'loop-soon', 'loop-search', 'loop-map'] as const
export type LoopOnlyRoute = (typeof LOOP_ONLY_ROUTES)[number]

export function loopOnlyRoute(hash: string): LoopOnlyRoute | null {
  const route = hash.replace(/^#/, '').split('?')[0]
  return (LOOP_ONLY_ROUTES as readonly string[]).includes(route) ? route as LoopOnlyRoute : null
}

const canonicalOf = (hash: string): string => loopOnlyRoute(hash) ? (hash.startsWith('#') ? hash : `#${hash}`) : resolveConsoleHash(hash.replace(/^#/, '')).canonical

/** Whether a tab's address is the one open: same route, and every parameter the tab names is there with its value. */
function tabMatches(tab: string, here: string): boolean {
  if (tab === here) return true
  const [path, query] = tab.split('?')
  const [herePath, hereQuery = ''] = here.split('?')
  if (path !== herePath) return false
  const params = new URLSearchParams(hereQuery)
  if (!query) return ![...params.keys()].some(k => k === 'section' || k === 'tab' || k === 'id')
  return [...new URLSearchParams(query)].every(([k, v]) => params.get(k) === v)
}

/** The menu and tab an address belongs to. An address no tab names falls under the menu of its route, without a tab. */
export function loopPlaceOf(hash: string): { menu: LoopMenu; tab: LoopTab | null } {
  const here = canonicalOf(hash)
  for (const menu of LOOP_MENU) for (const tab of menu.tabs) if ([tab.href, ...(tab.aliases ?? [])].some(h => tabMatches(h, here))) return { menu, tab }
  const route = here.replace(/^#/, '').split('?')[0]
  const menu = LOOP_MENU.find(m => m.tabs.some(t => t.href.replace(/^#/, '').split('?')[0] === route)) ?? LOOP_MENU[0]
  return { menu, tab: null }
}

/** Whether the Loop frame is drawn now (its tabs are pages, not places to scroll to). */
export const loopFrameDrawn = (): boolean => typeof document !== 'undefined' && document.querySelector('[data-frame="loop"]') != null

export const loopMenu = (id: string): LoopMenu => LOOP_MENU.find(m => m.id === id) ?? LOOP_MENU[0]

// --- recent: the places opened on this device, newest first ---------------------------------------------------

const RECENT = 'bifrost.console.recent'
const RECENT_MAX = 8

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function noteRecent(hash: string): void {
  if (!hash || hash === '#' || loopOnlyRoute(hash) === 'loop-search') return
  const here = canonicalOf(hash)
  const next = [here, ...readRecent().filter(h => h !== here)].slice(0, RECENT_MAX)
  try { localStorage.setItem(RECENT, JSON.stringify(next)) } catch { /* not kept: fine */ }
}

// The frame's own pages that no menu tab names.
const LOOP_PAGE_NAME: Partial<Record<LoopOnlyRoute, string>> = { 'loop-map': 'Map', 'loop-issues': 'Laws · Issues' }
const NOT_AN_ITEM = new Set(['section', 'tab', 'look'])
// The item names a person reads as they are (ISSUE-114, LAW-5); any other value (a message id, a ledger line's
// key) is a machine id, and the place is named by its page alone.
const READABLE_ITEM = /^(ISSUE|LAW|RULE)-\d+(\.\d+)?$/

/** How a place reads in a list: "Work · CI", plus the item when the address names one ("Laws · Issues · ISSUE-114").
 *  Null when no page claims the address: a list leaves it out rather than calling it by its menu. */
export function placeName(hash: string): string | null {
  const own = loopOnlyRoute(hash)
  if (own && LOOP_PAGE_NAME[own]) return LOOP_PAGE_NAME[own]!
  // An address no route knows is sent home; it is not the home page.
  const route = hash.replace(/^#/, '').split('?')[0]
  if (!own && route !== HOME_ROUTE && !Object.hasOwn(LEGACY_HASH_REDIRECTS, route) && locationId(resolveHashTab(route).location) === HOME_ROUTE) return null
  const { menu, tab } = loopPlaceOf(hash)
  if (!tab) return null
  const named = new URLSearchParams(tab.href.split('?')[1] ?? '')
  const item = [...new URLSearchParams(canonicalOf(hash).split('?')[1] ?? '')].find(([k, v]) => v && !NOT_AN_ITEM.has(k) && !named.has(k))?.[1]
  return [menu.label, tab.label, item && READABLE_ITEM.test(item) ? item : null].filter(Boolean).join(' · ')
}

/** The recent places with their names, newest first: one entry per name, unnamed addresses left out. */
export function recentPlaces(): { href: string; name: string }[] {
  const seen = new Set<string>()
  return readRecent().flatMap(href => {
    const name = placeName(href)
    if (!name || seen.has(name)) return []
    seen.add(name)
    return [{ href, name }]
  })
}

/** Every tab, for the search box: what can be found now is the menus themselves; the map comes later. */
export function searchTabs(text: string): { menu: LoopMenu; tab: LoopTab }[] {
  const q = text.trim().toLowerCase()
  if (!q) return []
  const out: { menu: LoopMenu; tab: LoopTab }[] = []
  for (const menu of LOOP_MENU) for (const tab of menu.tabs) {
    if (`${menu.label} ${tab.label} ${menu.segment}`.toLowerCase().includes(q)) out.push({ menu, tab })
  }
  return out
}

/**
 * Whether the City's own screen (its world frame: here City, the City's crumbs, the four places) holds this address.
 * The Map look always; the Table look (#city?look=ledger) too in the Loop frame, whose menu has no City: there the
 * Table is the same City place, not a page of the first menu. The classic frame keeps the Table under its own header.
 */
export function cityScreenHolds(route: string | null, look: 'city' | 'ledger' | null, loop: boolean): boolean {
  if (route !== 'city' || look == null) return false
  return look === 'city' || loop
}
