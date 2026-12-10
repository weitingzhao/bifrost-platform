/*
 * Bifrost as the engine's agents' half takes a system (bifrost-sdk, sdk/agents/carry.ts, System): its widgets, as its Lobby says
 * them now. The numbers are the platform's own tool's, get_brief. WIDGETS_SYSTEM names this file for hint.mjs and
 * catalog.mjs, which a session on this network runs from a checkout; the list is never the checkout's.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const FROM = process.env.BIFROST_LOBBY ?? 'http://192.168.10.73:30884/lobby', PAGE = 'https://ops.bifrost.lan/lobby/'
const KEPT = join(homedir(), '.bifrost', 'widgets.json')
async function read() {
  try {
    const r = await fetch(`${FROM}/widgets.json`, { signal: AbortSignal.timeout(1500) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const all = await r.json()
    try { writeFileSync(KEPT, JSON.stringify(all)) } catch { /* the next one asks again */ }
    return all
  } catch (e) { try { return JSON.parse(readFileSync(KEPT, 'utf8')) } catch { throw e } }
}
export default { id: 'bifrost', name: 'Bifrost', list: async () => (await read()).map(w => ({ ...w, open: `${PAGE}${w.open}` })) }
