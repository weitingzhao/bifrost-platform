import type { MapSearchHit } from '@/api/catalogSearch'

/*
 * One search over what the platform serves (ISSUE-114). The map answers for domains, their tasks and contract
 * entries, the seats, and the UI registry's pages and blocks (api/catalogSearch.ts); the Console's own menus, the
 * laws, the Owner's issues and the namespaces come from reads already in the page. A hit with an href opens its
 * page; one without (a task, a contract entry, a seat) is said, not linked.
 */
export type HitKind = 'page' | 'law' | 'issue' | 'domain' | 'task' | 'contract' | 'line' | 'view' | 'block' | 'namespace'
export type Hit = { kind: HitKind; id: string; title: string; detail?: string; href?: string }

export const KIND_LABEL: Record<HitKind, string> = {
  page: 'Page', law: 'Law', issue: 'Issue', domain: 'Domain', task: 'Domain task', contract: 'Contract entry',
  line: 'Line', view: 'Registered page', block: 'Block', namespace: 'Namespace',
}

/** Every word of the query must appear (in the id, title or detail); an exact id comes first, then a title that starts with it. */
export function searchHits(index: readonly Hit[], text: string, max = 40): Hit[] {
  const q = text.trim().toLowerCase()
  if (!q) return []
  const words = q.split(/\s+/)
  const rank = (h: Hit) => {
    const id = h.id.toLowerCase(), title = h.title.toLowerCase()
    if (id === q) return 0
    if (title.startsWith(q) || id.startsWith(q)) return 1
    return 2
  }
  return index
    .filter(h => { const hay = `${h.id} ${h.title} ${h.detail ?? ''}`.toLowerCase(); return words.every(w => hay.includes(w)) })
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, max)
}

/** A map hit as the page shows it: its kind (every contract form is a contract entry), and a link only where the map
 *  gives a url, or for a domain, its place on the map. */
export function fromMap(h: MapSearchHit, domainHref: (id: string) => string): Hit {
  const kind: HitKind = h.kind === 'domain' ? 'domain' : h.kind === 'task' ? 'task' : h.kind === 'seat' ? 'line'
    : h.kind === 'page' ? 'view' : h.kind === 'block' ? 'block' : 'contract'
  const detail = [kind === 'contract' ? h.kind : '', h.domain && h.domain !== h.id ? h.domain : '', h.text ?? ''].filter(Boolean).join(' · ')
  const href = h.url ? h.url : kind === 'domain' ? domainHref(h.id) : undefined
  return { kind, id: h.id, title: h.title || h.id, ...(detail ? { detail } : {}), ...(href ? { href } : {}) }
}

/** The hits grouped by kind, in a fixed reading order, empty kinds left out. */
export function byKind(hits: readonly Hit[]): [HitKind, Hit[]][] {
  const order: HitKind[] = ['page', 'view', 'block', 'law', 'issue', 'domain', 'task', 'contract', 'line', 'namespace']
  return order.map(k => [k, hits.filter(h => h.kind === k)] as [HitKind, Hit[]]).filter(([, l]) => l.length > 0)
}
