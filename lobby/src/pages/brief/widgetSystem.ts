import { engineReadAt } from './engineReads'
import { type Given, type Host, type Keep, type Place, type System, heldIn, systemOf } from 'bifrost-sdk/agents'
import { type PlatformGet, readFromPlatform } from './briefText'
import type { Evaluation } from './briefCells'
import { givenFrom } from './gives'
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
/** How long one look at what the platform gives serves; how long one thing asked now is waited for. */
const GIVES_MS = 60_000, LOOK_MS = 15_000
/** One thing asked now, with the caller's own sign-in: only an address of the platform's, and only to read it. */
async function lookAt(get: PlatformGet, as: string): Promise<{ ok: boolean; said?: string; body?: unknown; why?: string }> {
  const path = as.replace(/^GET /, '')
  if (!path.startsWith('/api/')) return { ok: false, why: 'only the platform’s own addresses are asked from here' }
  let late: ReturnType<typeof setTimeout> | undefined
  try {
    // As a widget asks it: through the engine, with what the read sends of its own, where the engine has a read of it.
    const read = engineReadAt(path)
    const body = await Promise.race([read ? get(path, read) : get(path), new Promise<never>((_, no) => { late = setTimeout(() => no(new Error(`it did not answer within ${LOOK_MS / 1000} s`)), LOOK_MS) })])
    return { ok: true, said: heldIn(body), body }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    return { ok: false, why: /HTTP 40[13]/.test(why) ? 'your sign-in may not read it' : why }
  } finally { clearTimeout(late) }
}

/** Nothing of the widgets in code is read here. */
const bare = (now: number): ScopeData => ({ now, cards: new Map(), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() })

/** What the calls are named on the platform's MCP server (mcp/platform src/registerWidgets.ts). */
const PLATFORM_CALLS: Place['calls'] = { find: 'find_widgets', widget: id => `get_brief w=${id}`, page: s => `get_brief lead=${s.kind}${s.dom ? ` at=${s.dom}` : ''}`, reading: id => `read_reading id=${id}`, try: 'try_widget_change', make: 'make_widget_change', undo: 'undo_widget_change' }

/** The hosts another system may be read from, put in as a source. */
export const REACH = ['gitea.cicd.svc.cluster.local:3000', '192.168.10.73:30300'] as const

/** What the Lobby's server remembers of the systems put in, whoever asked: each reader has a system made for them. */
const RECALL: NonNullable<Place['recall']> = { heard: new Map(), lists: new Map() }

/** keep: where the changes are. calls: in the names of the platform's MCP tools, for who asks through them. */
export function widgetSystem(get: PlatformGet, keep: Keep, { tries, away, asks, scored, calls, host = HOST_OF, now = Date.now }: { tries?: Place['tries']; scored?: Place['scored']; away?: Place['away']; asks?: Place['asks']; calls?: 'platform'; host?: Host; now?: () => number } = {}): System {
  let held: { at: number; all: Promise<Evaluation> } | undefined
  const readout = async () => {
    const gone = (await away?.().catch(() => []))?.length
    if (held && now() - held.at < (gone ? HOLD_GONE_MS : HOLD_MS)) return held.all
    const all = readFromPlatform(READOUT_READ, get).then(r => { if (!r.ok) throw new Error(r.reason); return r.data })
    held = { at: now(), all }
    all.catch(() => { held = undefined })
    return all
  }
  let gave: { at: number; is: Promise<Given> } | undefined
  const gives = () => {
    if (gave && now() - gave.at < GIVES_MS) return gave.is
    const is = givenFrom(get)
    gave = { at: now(), is }
    is.catch(() => { gave = undefined })
    return is
  }
  const place: Place = {
    id: 'bifrost', name: 'Bifrost',
    about: `Its widgets stand in the Lobby, a page a class and a domain, at https://ops.bifrost.lan/lobby/#brief?lead=all for a person and by ${calls ? 'get_brief' : 'read_widget'} for you. One put in here is on every reader’s page, and in what is read here, within a minute, with no release.`,
    runs: 'on this platform, for everyone', repository: 'bifrost-platform (the widgets in code are lobby/src/pages/brief; the engine is the repository bifrost-sdk, taken as a package)',
    host, readings: async () => (host.unplugged ? [] : readingsIn(await readout())), ask: async id => answerIn(id, await readout()), data: async () => bare(now()),
    people: async () => { const r = await readFromPlatform(MAP_READ, get); return r.ok ? peopleOf(r.data) : undefined },
    // Who made one, as the map calls everyone.
    keep: { all: async () => CHANGES_READ.parse({ changes: await keep.all() }), add: c => keep.add(c) },
    ...(tries ? { tries } : {}), ...(away ? { away } : {}), ...(asks ? { asks } : {}), ...(scored ? { scored } : {}),
    ...(host.unplugged ? {} : { gives, look: (_t, as) => lookAt(get, as) }),
    goals: 'A goal is a standard of a line’s ledger that names the reading, its target and which way is better (put_ledger_entry, kind standard); the widget has it by itself then',
    keeper: dom => { const line = dom ? domainLine(dom) : null; return line ? `It is ${line}’s: write to roster:${line} (send_message), saying what it should be` : 'Write to roster:sdk-widget-shell (send_message), saying what it should be' },
    ...(calls ? { calls: PLATFORM_CALLS } : {}),
    // Another system is read, put in as a source, only at Bifrost's own Gitea: in the cluster, and at its node address
    // for a Lobby run on a desk. Nothing is written into it (bifrost-sdk sourceForm.ts).
    reach: REACH, recall: RECALL,
  }
  return systemOf(place)
}
