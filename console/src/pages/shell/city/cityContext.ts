import type { ContextAdapter, WorldContext } from '@/lib/shell/sharedContext'
import { COMPUTE } from '@/domains/owner/city/gen2/content/domainPlaces'
import { cityHref, readCityQuery } from '@/domains/owner/city/gen2/content/looks'

/*
 * City's adapter for the shared context (cockpit/ui-console/shared-context-design.md; the Table look is the same
 * place, so it reads the same way):
 * - the district entered (at=<domain>/…) is the scope; the districts are the domains;
 * - a building inside it (at=<domain>/<building>) is the focus building:<id>; in the hardware district a building is
 *   a device, the focus node:<device> Signals uses;
 * - a line picked on the Lines card (sel=<session>) is the focus line:<session>.
 * Back the other way:
 * - a line opens the city with that line picked on its Lines card;
 * - a lane opens its line, when the lineage City read says whose it is (lanesOfLines); else the delivery district,
 *   and the lane travels as from=;
 * - a node opens that device's building in the hardware district, when City has read that device; else the district;
 * - a building opens it in its scope's district;
 * - a scope alone opens that district; a letter or a plan step is not shown here and travels as from=.
 * Nothing is guessed: a lane or a device City has not read is said so (from=), not drawn somewhere else.
 */

/** What City has read that the adapter needs: each lane's (Change-Id's) line, and the devices it shows. */
const laneLine = new Map<string, string>()
const devices = new Set<string>()

/** From City's lineage read: every change with a Change-Id, to its line (session). */
export function noteLaneLines(threads: readonly { session: string; repos: { commits: { change_id?: string }[] }[] }[]): void {
  for (const t of threads) if (t.session) for (const r of t.repos) for (const c of r.commits) if (c.change_id) laneLine.set(c.change_id, t.session)
}
/** From City's hardware read: the devices that stand as buildings. */
export function noteDevices(ids: readonly string[]): void {
  for (const id of ids) devices.add(id)
}
/** For tests. */
export function forgetCityReads(): void {
  laneLine.clear()
  devices.clear()
}

/** A sel that names a line (a Claude Code thread id), not a room. */
const isSession = (sel: string) => /^local_[0-9a-f-]+$/.test(sel)
const HARDWARE = new Set([COMPUTE, 'utilities'])

export const cityContext: ContextAdapter = {
  toContext(hash: string): WorldContext {
    const [route, query = ''] = hash.replace(/^#/, '').split('?')
    if (route !== 'city') return {}
    const { path, sel } = readCityQuery(query)
    const scope = path[0]
    const focus = sel && isSession(sel)
      ? { kind: 'line' as const, id: sel }
      : path.length >= 2 ? { kind: HARDWARE.has(path[0]) ? 'node' as const : 'building' as const, id: path[1] } : undefined
    return { ...(scope ? { scope } : {}), ...(focus ? { focus } : {}) }
  },
  hrefFor(ctx: WorldContext) {
    const f = ctx.focus
    if (f?.kind === 'line') return { href: cityHref([], f.id), shown: true }
    if (f?.kind === 'lane') {
      const line = laneLine.get(f.id)
      return line ? { href: cityHref([], line), shown: true } : { href: cityHref(['delivery']), shown: false }
    }
    if (f?.kind === 'node') return devices.has(f.id) ? { href: cityHref([COMPUTE, f.id]), shown: true } : { href: cityHref([COMPUTE]), shown: false }
    if (f?.kind === 'building' && ctx.scope) return { href: cityHref([ctx.scope, f.id]), shown: true }
    if (ctx.scope) return { href: cityHref([ctx.scope]), shown: f == null }
    if (f) return { href: cityHref([]), shown: false }
    return null
  },
}
