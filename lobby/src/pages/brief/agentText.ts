import { ownTime } from '../../api/readAges'
import { askedIn } from './asked'
import { bookOf } from './askedBook'
import { awaySaid, backSaid, type Change, everyView, HOST, standsSaid, pageOf, pluginsText, type Plug, PLUG_BY_ID, PLUGS, type Scope, scopeOf, sysIn, pageText, type Stand, type WidgetForm, type Widgets, widgetsOf } from 'bifrost-sdk/agents'
import { UI_BLOCKS } from './blockRegistry'
import { addressOfRead } from './engineReads'
import type { Read } from './briefCells'
import { briefCards } from './briefCards'
import { buildBlocks } from './briefModel'
import { parseBriefHash } from './briefSpec'
import { CHECKS_READ, type CheckReport, agreementsOf, earlierOf, goesBadIn } from './check/checks'
import { type PlatformGet, readBriefSources, readFromPlatform } from './briefText'
import type { CardSummary } from './cards/cardTypes'
import { WIDGET_BLOCKS, blocksOf, plugIn } from './plugged'
import { domainOfSeat, peopleOf } from './scopeDomains'
import { DEBT_READ, LINES_READ, MAP_READ, NODES_READ, SOURCES_READ, VERDICTS_READ, cardRead, cardReads, datedCard, itemTitles, lineRead, linesGoing, nodeRowsOf, readTimes, roundDates, withUnread } from './scopeReads'
import { readoutOf } from './systemReadings'
import { CHANGES_READ, numbersRead, shownBy, sourced, standWith, takenOut } from './widgetChanges'
import { widgetSystem } from './widgetSystem'
import type { RoundDates, ScopeData, WidgetModule } from './widgets/widget'

/*
 * The lobby's pages as the words an agent reads (get_brief): the page's own reads, widgets and numbers, with the platform
 * read by its paths. get_brief alone loads this file, and says where the widgets' files are; the page has the same from
 * useScopeData and widgetModules.
 */

export { parseBriefHash } from './briefSpec'
export { briefJsonFromPlatform, briefTextFromPlatform } from './briefText'
export { engineAnswer } from './engineReads'
export { widgetSystem } from './widgetSystem'

let plugged: Promise<void> | undefined
/** The widgets' modules, from the addresses of their files (widgets/*.widget.ts). */
export const plug = (files: readonly string[]) => (plugged ??= Promise.all(files.map(async f => ((await import(/* @vite-ignore */ f)) as { default: WidgetModule }).default)).then(plugIn))

const dataOf = <T,>(r: Read<T>): T | undefined => (r.ok ? r.data : undefined)
/** Every widget of every domain. */
export const WIDE: Scope = { ...scopeOf('#lobby')!, every: true, dom: null }

/** The words of the page an address opens; null when it opens none of the lobby's. */
export async function scopeTextFromPlatform(address: string, get: PlatformGet, files: readonly string[], now = Date.now()): Promise<string | null> {
  if (!scopeOf(address)) return null
  // With the widgets put in by a call; a platform that keeps none has none. On the system the address names (sys=).
  const sys = sysIn(address), changes = dataOf(await readFromPlatform(CHANGES_READ, get)) ?? [], forms = standWith(changes, sys)
  const scope = scopeOf(address)!
  const q = new URLSearchParams(address.split('?')[1] ?? ''), named = q.get('at')
  if (named && !scope.dom && !q.get('preset')) return `No domain is called ${named}; there are ${HOST.domains.map(d => d.id).join(', ')}.`
  if (scope.only && !scope.only.some(id => PLUG_BY_ID.has(id))) return `No widget is called ${scope.only.join(' or ')}.`
  await plug(files)
  // Turned over: what it stands on, of every widget, as the page's back says it.
  // Its Goal side as well; and of every page, what the widgets stand on, for its head: the page's words (sdk-audit audit-1211 2a).
  const keep = { all: async () => changes, add: async () => { throw new Error('nothing is changed from here') } }
  const system = widgetSystem(get, keep, { asks: async () => (await readScope(WIDE, get, now, undefined, forms, undefined, changes)).data.asked })
  if (scope.side || scope.goal) return system.turned!(address)
  // Not one of the page's numbers, so its hour does not make the page an hour old.
  const [checks, away] = await Promise.all([readFromPlatform(CHECKS_READ, get), readFromPlatform(SOURCES_READ, get)])
  const [{ all, data, at }, stand] = await Promise.all([readScope(scope, get, now, dataOf(checks), forms, () => standWith(changes, sys), changes), system.standing!().then(x => x as Stand, () => null)])
  if (scope.plugs) return pluginsText(all, data, changes, scope)
  const act = (scope.only ?? []).flatMap(id => { const tools = PLUG_BY_ID.get(id)?.tools; return tools?.length ? [`To act on it: ${tools.join(', ')}.`] : [] })
  // What a widget leaves out of itself is on its block's own table (a first reader, sdk-audit 12-11, did not find it).
  const tables = scope.only?.length === 1 ? blocksOf(scope.only[0]!).filter(b => UI_BLOCKS.some(x => x.id === b)) : []
  const gone = dataOf(away) ?? []
  // One widget: what it is made of, as it was asked just now.
  // How it is counted and its goal, as its back says them (sdk-audit m_01M9J4H5D3, A).
  const one = scope.only?.length === 1 ? PLUG_BY_ID.get(scope.only[0]!) : undefined, made = one ? standsSaid(one, data) : null, back = one ? backSaid(one, data).join('\n') : ''
  return [...(gone.length ? [awaySaid(gone)] : []), pageText({ all, stand, scope, view: scope.every ? everyView(all, scope.dom, data, scope.only) : pageOf(all, scope, data), data, at, now }), ...(back ? [back] : []), ...(made ? [`Made of:\n${made}`] : []), ...(tables.length ? [`All its rows: get_brief b=${tables.join(',')}.`] : []), ...act].join('\n\n')
}

/** A page's widgets, read from the platform by its paths; at: when the oldest of its answers is of. checks: the hourly
 *  check's answers, for the widgets' trust. forms: the widgets put in by a call. stand: what the engine stands on, again:
 *  while this read, another call may have stood it elsewhere. */
export async function readScope(scope: Scope, get: PlatformGet, now: number, checks?: CheckReport, forms: readonly WidgetForm[] = [], stand?: () => void, changes: readonly Change[] = []): Promise<{ all: Widgets; data: ScopeData; at: number }> {
  const asked = new Map<string, Promise<unknown>>(), book = bookOf()
  // As the page: the oldest of the answers' own times, where an answer says none, now.
  let at = now
  const times = new Map<string, number>()
  const once: PlatformGet = (path, read) => { const was = asked.get(path); if (was) return was; const r = get(path, read); asked.set(path, r); return r }
  const came = (address: string, body: unknown) => { const t = Math.min(now, ownTime(body) ?? now); times.set(address, t); at = Math.min(at, t) }
  // One class: its own widgets, of every domain, as its number is set beside the whole's. All of them: the domain's.
  // Widgets named: they alone, so that one is read as fast as it answers.
  const named = scope.only ? WIDGET_BLOCKS.filter(b => scope.only!.includes(b.id)) : []
  const put = forms.filter(f => (scope.only ? scope.only.includes(f.id) : scope.every ? scope.dom == null || f.domain === scope.dom : f.class === scope.kind))
  const held = named.length || (scope.only && put.length) ? named : WIDGET_BLOCKS.filter(b => scope.every || b.class === scope.kind)
  const wanted = new Set(held.flatMap(b => blocksOf(b.id)))
  const reads = cardReads().filter(r => !scope.every || scope.dom == null || r.dom == null || r.dom === scope.dom).flatMap(r => { const ids = r.ids.filter(id => wanted.has(id)); return ids.length ? [cardRead(r.dom, ids, null)] : [] })
  const cards = new Map<string, CardSummary>(), dark = new Map<string, string>()
  const readCards = async (r: (typeof reads)[number]) => {
    const spec = parseBriefHash(r.address)
    let why = 'it draws no card'
    try {
      const { sources } = await readBriefSources(spec, once, came, book)
      for (const c of withUnread(briefCards(spec, buildBlocks(spec, sources), now)?.cards ?? [], sources)) cards.set(c.id, datedCard(c, sources.evaluation.ok ? sources.evaluation.data.window?.to : undefined))
    } catch (e) { why = e instanceof Error ? e.message : String(e) }
    for (const id of r.ids) if (!cards.has(id)) dark.set(id, why)
  }
  const has = (...kinds: string[]) => held.some(b => kinds.includes(b.class!))
  const [lines, debt, map, verdicts, nodes, readout] = await Promise.all([
    readFromPlatform(LINES_READ, once, came, book), readFromPlatform(DEBT_READ, once, came, book), readFromPlatform(MAP_READ, once, came, book), readFromPlatform(VERDICTS_READ, once, came, book), readFromPlatform(NODES_READ, once, came, book), put.length ? readFromPlatform(readoutOf(put.map(f => f.reading)), once, came, book) : undefined,
    ...reads.map(readCards),
  ])
  const rounds = new Map<string, RoundDates>(), titles = new Map<string, string>()
  const going = linesGoing(dataOf(lines)).filter(id => scope.dom == null || domainOfSeat(id) === scope.dom)
  if (has('build')) await Promise.all(going.map(async id => {
    const d = dataOf(await readFromPlatform(lineRead(id), once, came, book))
    if (!d) return
    rounds.set(id, roundDates(d))
    for (const [i, t] of itemTitles(d)) titles.set(i, t)
  }))
  const m = dataOf(map)
  const stamped = put.length ? times.get(addressOfRead(readoutOf(put.map(f => f.reading)))) : undefined
  // What a source put in here brings, the Lobby's server reads; the platform does not keep it.
  const mine = sourced(changes, put), numbers = { ...takenOut(changes, put), ...(mine.length ? dataOf(await readFromPlatform(numbersRead(mine), once, came, book)) : undefined) }
  const data: ScopeData = { now, readings: shownBy(put, readout, numbers), ...(checks ? { agrees: agreementsOf(checks, now), earlier: earlierOf(checks, now), ...(goesBadIn(checks) ? { goesBad: goesBadIn(checks)! } : {}) } : {}), readAt: new Map([...reads.flatMap(r => readTimes(r, p => times.get(p) ?? null)), ...(stamped != null ? put.map(f => [f.id, stamped] as [string, number]) : [])]), cards, dark, people: m ? peopleOf(m) : new Map(), map, rounds, titles, lines, debt, verdicts, nodes: nodes.ok ? { ok: true, data: nodeRowsOf(nodes.data) } : nodes, asked: askedIn(book, { cards: reads, going, formed: put, ...(put.length ? { readout: readoutOf(put.map(f => f.reading)) } : {}), ...(Object.keys(numbers).length ? { sourced: { path: numbersRead(Object.keys(numbers)).path!, read: numbers } } : {}) }) }
  stand?.()
  const own = new Set(held.map(b => b.id)), plugs = PLUGS.filter((b: Plug) => b.formed ? put.some(f => f.id === b.id) : own.has(b.id) && (!scope.every || scope.dom == null || reads.some(r => r.ids.includes(b.id))))
  return { all: widgetsOf(data, plugs), data, at }
}
