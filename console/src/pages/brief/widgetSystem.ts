import { type Change, type Place, type System, systemOf } from 'bifrost-sdk/agents'
import { type PlatformGet, readFromPlatform } from './briefText'
import type { Evaluation } from './briefCells'
import { HOST_OF, domainLine } from './plugged'
import { peopleOf } from './scopeDomains'
import { MAP_READ } from './scopeReads'
import { READOUT_READ, answerIn, readingsIn } from './systemReadings'
import type { ScopeData } from './widgets/widget'
import { CHANGES_PATH, CHANGES_READ } from './widgetChanges'

/*
 * This platform, as its agents may change its widgets: what the calls on its MCP server stand on (mcp/platform
 * src/widgetTools.ts). The widgets of its own code are read by get_brief; here they are only known, so that a change is
 * checked against them.
 */

/** How long one reading of the whole readout serves. */
const HOLD_MS = 60_000
/** Nothing of the widgets in code is read here. */
const bare = (now: number): ScopeData => ({ now, cards: new Map(), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() })

export function widgetSystem(get: PlatformGet, post: (path: string, body: unknown) => Promise<unknown>, now: () => number = Date.now): System {
  let held: { at: number; all: Promise<Evaluation> } | undefined
  const readout = () => {
    if (held && now() - held.at < HOLD_MS) return held.all
    const all = readFromPlatform(READOUT_READ, get).then(r => { if (!r.ok) throw new Error(r.reason); return r.data })
    held = { at: now(), all }
    all.catch(() => { held = undefined })
    return all
  }
  const place: Place = {
    id: 'bifrost', name: 'Bifrost',
    about: 'Its widgets are its Console’s: the Lobby, a page a class and a domain, at https://ops.bifrost.lan/#brief?lead=all for a person and by get_brief for you. One put in here is on every reader’s page, and in get_brief, within a minute, with no release.',
    runs: 'on this platform, for everyone', repository: 'bifrost-platform (the widgets in code are console/src/pages/brief; the engine is the repository bifrost-sdk, taken as a package)',
    host: HOST_OF, readings: async () => readingsIn(await readout()), ask: async id => answerIn(id, await readout()), data: async () => bare(now()),
    people: async () => { const r = await readFromPlatform(MAP_READ, get); return r.ok ? peopleOf(r.data) : undefined },
    keep: {
      // Of the platform itself: the engine gives an answer again for five seconds, and a change that was just made has to be in this one.
      all: async () => { const r = await readFromPlatform({ ...CHANGES_READ, engine: undefined, path: CHANGES_PATH }, get); if (!r.ok) throw new Error(r.reason); return r.data },
      // The platform writes who and when.
      add: async ({ n, words, did, id, before, after, checks, of }: Change) => { await post(CHANGES_PATH, { n, words, did, id, before, after, checks, ...(of ? { of } : {}) }) },
    },
    goals: 'A goal is a standard of a line’s ledger that names the reading, its target and which way is better (put_ledger_entry, kind standard); the widget has it by itself then',
    keeper: dom => { const line = dom ? domainLine(dom) : null; return line ? `It is ${line}’s: write to roster:${line} (send_message), saying what it should be` : 'Write to roster:sdk-widget-shell (send_message), saying what it should be' },
    calls: { find: 'find_widgets', widget: id => `get_brief w=${id}`, reading: id => `read_reading id=${id}`, try: 'try_widget_change', make: 'make_widget_change', undo: 'undo_widget_change' },
  }
  return systemOf(place)
}
