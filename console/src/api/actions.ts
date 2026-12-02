import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/** One row of GET /api/v1/actions. Tier is the resting level; classify happens on create. */
export type CatalogAction = {
  id: string
  tier: string
  /** The domain that owns what the action changes (actions.Action.Domain); delivery is the domain that builds and ships. */
  domain?: string
  description: string
  params: Array<{ name: string; type: string; required: boolean; in?: string }>
}

function isCatalogAction(value: unknown): value is CatalogAction {
  if (value == null || typeof value !== 'object') return false
  const row = value as CatalogAction
  return typeof row.id === 'string' && typeof row.tier === 'string'
}

export async function fetchActionCatalog(): Promise<CatalogAction[]> {
  const body = await readThroughEngine<unknown>('agents', 'actions', {}, async () => (await authedFetch('actions', '/api/v1/actions')).json())
  if (!Array.isArray(body)) throw new Error('actions: unexpected list')
  return body.filter(isCatalogAction)
}

/** Each action's owning domain, by id; null while the catalogue is not read. */
export function actionDomainsOf(list: readonly CatalogAction[] | undefined): ReadonlyMap<string, string> | null {
  if (!list) return null
  return new Map(list.filter(a => typeof a.domain === 'string' && a.domain !== '').map(a => [a.id, a.domain as string]))
}

/** The query every page shares for the catalogue (same key as the request button). */
export const actionCatalogQuery = { queryKey: ['actions', 'catalog'] as const, queryFn: fetchActionCatalog, staleTime: 60_000 }
