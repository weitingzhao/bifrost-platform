/*
 * One search over what the platform serves (ISSUE-114): the menus, the map's domains and the namespaces they own, the
 * laws, the Owner's issues and the lines (seats). Each hit opens its own page. The index is built from reads already
 * in the page; nothing is listed by hand.
 */
export type HitKind = 'page' | 'domain' | 'namespace' | 'law' | 'issue' | 'line'
export type Hit = { kind: HitKind; id: string; title: string; detail?: string; href: string }

export const KIND_LABEL: Record<HitKind, string> = { page: 'Page', domain: 'Domain', namespace: 'Namespace', law: 'Law', issue: 'Issue', line: 'Line' }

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

/** The hits grouped by kind, in a fixed reading order, empty kinds left out. */
export function byKind(hits: readonly Hit[]): [HitKind, Hit[]][] {
  const order: HitKind[] = ['page', 'law', 'issue', 'domain', 'line', 'namespace']
  return order.map(k => [k, hits.filter(h => h.kind === k)] as [HitKind, Hit[]]).filter(([, l]) => l.length > 0)
}
