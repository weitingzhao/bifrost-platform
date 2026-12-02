import type { Place, State } from '@bifrost/ui/city/places'
import type { Shape } from '@bifrost/ui/city/grid'
import type { BuildingRole } from '@bifrost/ui/city/library/buildings'
import type { DomainHoldings } from './domainOwns'

/**
 * A domain's buildings (ISSUE-9: the DAG must show at every level; the map line, f2c674e8): the map
 * groups each domain's Go packages into buildings by the first directory under a Go root, and GET
 * /api/v1/catalog/domain serves them, the biggest first. City draws each as a building in its district, as read:
 * nothing grouped or named here.
 *
 * A building's size is its weight in packages, by the city's standard parts (RULES.md: sizes from standard parts,
 * three classes): up to 7 packages one unit (4×4), up to 19 two (4×8), 20 or more four (8×8). Its state is its
 * district's (read when the map serves the domain's lights); what is inside it (its packages) is on its card.
 */
const sizeOf = (n: number): Shape => (n >= 20 ? '8x8' : n >= 8 ? '4x8' : '4x4')
const UNITS: Record<string, number> = { '4x4': 1, '4x8': 2, '8x8': 4 }
/** A level's budget (the frame's rule: at most 16 things on a 16×16 ground, 16 units of 4×4). */
const MOST = 16
export const OTHER = 'other'

/**
 * The buildings as they fit (ISSUE-33: fixed slots and Other; the mess shown, bounded): the biggest
 * first while they fit the ground, one slot kept for Other; the rest go into one Other building that says how
 * many it holds. Nothing is dropped: Other's card lists them.
 */
/**
 * The role a building's outside shows (the engine's building catalogue, ROLE_MEANING), claimed only on evidence: a
 * shared_storage names a table, its owning package and its write contract: that building is a store, even when it
 * also serves routes. Otherwise a package handling request_response makes its building a service. Worker, library
 * and gate still need per-package execution or verdict evidence; names and domain-wide ownership are not enough.
 */
export function roleOf(packages: readonly string[], routes: ReadonlyMap<string, readonly unknown[]>, holdings?: DomainHoldings): BuildingRole | undefined {
  const storage = holdings?.contract?.shared_storage
  if (Array.isArray(storage) && storage.some(s => s && typeof s === 'object'
    && typeof s.table === 'string' && s.table.trim()
    && typeof s.owner === 'string' && packages.includes(s.owner)
    && typeof s.write === 'string' && s.write.trim())) return 'store'
  return packages.some(p => (routes.get(p)?.length ?? 0) > 0) ? 'service' : undefined
}

export function buildingsOf(h: DomainHoldings | undefined, state: State, roomsOf?: (packages: string[]) => Place[], flowOf?: (packages: string[]) => Place['flow'], roleOfPackages?: (packages: string[]) => BuildingRole | undefined): Place[] {
  const all = h?.buildings ?? []
  const make = (id: string, label: string, n: number, question: string, shape = sizeOf(n), children: Place[] = []): Place =>
    ({ id, kind: 'building', shape, label, question, dashboard: null, state, children })
  // Its rooms, when the content gives them (the counters: one room per package, counters.ts).
  // Outside, one reading only (the engine's stage 4): the cars at its door, the building's requests a minute.
  const one = (b: NonNullable<DomainHoldings['buildings']>[number]) => {
    const flow = flowOf?.(b.packages)
    const role = roleOfPackages?.(b.packages)
    return { ...make(b.id, b.id, b.packages.length,
      `The ${b.id} building of ${h!.id}: ${b.packages.length} Go package${b.packages.length === 1 ? '' : 's'}.`, sizeOf(b.packages.length), roomsOf?.(b.packages) ?? []), ...(flow ? { flow } : {}),
      // The map can fold buildings before City applies its own ground budget. Keep their rooms and traffic;
      // the mixed aggregate is a site, not a claim that all the folded buildings have one role.
      ...(b.other ? { landmark: 'site' as const } : role ? { role } : {}) }
  }
  const fits = (xs: { packages: string[] }[], extra: number) => xs.length + extra <= MOST && xs.reduce((u, b) => u + UNITS[sizeOf(b.packages.length)], 0) + extra <= MOST
  if (fits(all, 0)) return all.map(one)
  const kept: typeof all = []
  for (const b of all) if (fits([...kept, b], 1)) kept.push(b)
  const rest = all.filter(b => !kept.includes(b))
  const pkgs = rest.reduce((n, b) => n + b.packages.length, 0)
  // Drawn as a construction site: more than a level holds is cut too fine, work to do (LAW-11:
  // what does not fit should be decoupled or merged), never hidden.
  const other = make(OTHER, `Other · ${rest.length}`, pkgs,
    `${rest.length} more buildings of ${h!.id} (${pkgs} packages) do not fit its ground: cut too fine, to decouple or merge: ${rest.map(b => b.id).join(', ')}.`, '4x4')
  return [...kept.map(one), { ...other, landmark: 'site' as const }]
}

/** How far a domain's buildings go past its ground (0 when they fit): the district card says it. */
export function overflowOf(h: DomainHoldings | undefined): { buildings: number; over: number } {
  const n = h?.buildings?.length ?? 0
  return { buildings: n, over: Math.max(0, n - MOST) }
}
