import { type Host, type Keep, type Place, type System, systemOf } from 'bifrost-sdk/agents'
import { type PlatformGet, readFromPlatform } from './briefText'
import type { Evaluation } from './briefCells'
import { HOST_OF, domainLine } from './plugged'
import { peopleOf } from './scopeDomains'
import { MAP_READ } from './scopeReads'
import { READOUT_READ, answerIn, readingsIn } from './systemReadings'
import type { ScopeData } from './widgets/widget'
import { CHANGES_READ } from './widgetChanges'

/*
 * This platform, as its agents may change its widgets: what the Lobby's calls stand on (lobby/system.ts). The widgets of
 * its own code are read as their pages are (agentText.ts); here they are only known, so that a change is checked
 * against them.
 */

/** How long one reading of the whole readout serves; while one it is read from is away, only those that ask at once. */
const HOLD_MS = 60_000, HOLD_GONE_MS = 5_000
/** Nothing of the widgets in code is read here. */
const bare = (now: number): ScopeData => ({ now, cards: new Map(), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() })

/** What the calls are named on the platform's MCP server (mcp/platform src/registerWidgets.ts). */
const PLATFORM_CALLS: Place['calls'] = { find: 'find_widgets', widget: id => `get_brief w=${id}`, reading: id => `read_reading id=${id}`, try: 'try_widget_change', make: 'make_widget_change', undo: 'undo_widget_change' }

/** keep: where the changes are. calls: in the names of the platform's MCP tools, for who asks through them. */
export function widgetSystem(get: PlatformGet, keep: Keep, { tries, away, calls, host = HOST_OF, now = Date.now }: { tries?: Place['tries']; away?: Place['away']; calls?: 'platform'; host?: Host; now?: () => number } = {}): System {
  let held: { at: number; all: Promise<Evaluation> } | undefined
  const readout = async () => {
    const gone = (await away?.().catch(() => []))?.length
    if (held && now() - held.at < (gone ? HOLD_GONE_MS : HOLD_MS)) return held.all
    const all = readFromPlatform(READOUT_READ, get).then(r => { if (!r.ok) throw new Error(r.reason); return r.data })
    held = { at: now(), all }
    all.catch(() => { held = undefined })
    return all
  }
  const place: Place = {
    id: 'bifrost', name: 'Bifrost',
    about: `Its widgets stand in the Lobby, a page a class and a domain, at https://ops.bifrost.lan/lobby/#brief?lead=all for a person and by ${calls ? 'get_brief' : 'read_widget'} for you. One put in here is on every reader’s page, and in what is read here, within a minute, with no release.`,
    runs: 'on this platform, for everyone', repository: 'bifrost-platform (the widgets in code are lobby/src/pages/brief; the engine is the repository bifrost-sdk, taken as a package)',
    host, readings: async () => (host.unplugged ? [] : readingsIn(await readout())), ask: async id => answerIn(id, await readout()), data: async () => bare(now()),
    people: async () => { const r = await readFromPlatform(MAP_READ, get); return r.ok ? peopleOf(r.data) : undefined },
    // Who made one, as the map calls everyone.
    keep: { all: async () => CHANGES_READ.parse({ changes: await keep.all() }), add: c => keep.add(c) },
    ...(tries ? { tries } : {}), ...(away ? { away } : {}),
    goals: 'A goal is a standard of a line’s ledger that names the reading, its target and which way is better (put_ledger_entry, kind standard); the widget has it by itself then',
    keeper: dom => { const line = dom ? domainLine(dom) : null; return line ? `It is ${line}’s: write to roster:${line} (send_message), saying what it should be` : 'Write to roster:sdk-widget-shell (send_message), saying what it should be' },
    ...(calls ? { calls: PLATFORM_CALLS } : {}),
  }
  return systemOf(place)
}
