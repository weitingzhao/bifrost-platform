/*
 * An agent's proposed arrangement of a summary (BRIEF-SPEC 5l): which widgets, in which groups and order, for the
 * summary's subject. The agent reads what the widgets can answer (get_ui_blocks: answers, ask, families) and the
 * summary's subject, and proposes; the proposal is an artifact, and the page opens it at
 * #brief?preset=<id>&proposal=<sha256 hex> (a page of one class: #brief?lead=<class>&at=<domain>&proposal=…) laid out as
 * proposed, with why, for the user to keep or dismiss. Nothing is
 * kept for the user until they keep it on the page: a user's arrangement is theirs (BRIEF-SPEC 5f).
 */

/** The artifact body's marker and version; the page reads only bodies that carry it. */
export const PROPOSAL_FORMAT = 'bifrost.summary-proposal/1'
export const PROPOSAL_MEDIA = 'application/json'
export const MAX_PLACES = 60
export const MAX_GROUPS = 20
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const PAGE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** A place of the layout: a widget's id, or a group holding widgets of its own. */
export type Place = string | { group: string; size: 'L' | 'XL'; blocks: string[] }
export type ProposalInput = { page: string; theme: string; why: string; layout: Place[]; reasons?: Record<string, string>; title?: string }
export type ProposalBody = {
  format: typeof PROPOSAL_FORMAT; page: string; title?: string; theme: string; why: string
  blocks: string[]; groups: Record<string, { title: string; size: 'L' | 'XL'; blocks: string[] }>; reasons: Record<string, string>
}

type Registry = { blocks?: { id: string; product?: string; kind?: string }[]; presets?: { id: string }[]; classes?: { id: string }[]; domains?: { id: string }[] }

/** The widgets a summary may hold, per the registry: blocks of the brief and plan products, scenes left out. */
export const summaryWidgets = (r: Registry): Set<string> =>
  new Set((r.blocks ?? []).filter(b => b.kind !== 'scene' && (b.product === 'brief' || b.product === 'plan')).map(b => b.id))

/** The class and the domain a page key names (<class>-<domain>, <class>-all: BRIEF-SPEC 5r); null: another kind of page. */
export function classPage(page: string, classes: readonly { id: string }[] = []): { kind: string; dom: string } | null {
  const c = classes.find(x => page.startsWith(`${x.id}-`) && page.length > x.id.length + 1)
  return c ? { kind: c.id, dom: page.slice(c.id.length + 1) } : null
}

/** The body the page reads, or what is wrong with the proposal: every id must be a summary widget, each in one place. */
export function proposalBody(input: ProposalInput, r: Registry): ProposalBody | { error: string } {
  if (!PAGE.test(input.page)) return { error: 'page is a preset id or my-<name>' }
  const presets = new Set((r.presets ?? []).map(p => p.id))
  const own = input.page.startsWith('my-'), scope = own || presets.has(input.page) ? null : classPage(input.page, r.classes)
  if (scope && scope.dom !== 'all' && !(r.domains ?? []).some(d => d.id === scope.dom)) return { error: `no domain is called ${scope.dom}: all, ${(r.domains ?? []).map(d => d.id).join(', ')}` }
  if (!own && !scope && !presets.has(input.page)) return { error: `page ${input.page} is no preset of the registry, nor <class>-<domain> or <class>-all; a summary of the user's own is my-<name>` }
  if (input.page.startsWith('my-') && !input.title?.trim()) return { error: 'a summary of the user\'s own needs a title' }
  const known = summaryWidgets(r)
  const seen = new Set<string>()
  const unknown: string[] = []
  const twice: string[] = []
  const take = (id: string) => {
    if (!ID.test(id) || !known.has(id)) unknown.push(id)
    else if (seen.has(id)) twice.push(id)
    else seen.add(id)
  }
  const blocks: string[] = []
  const groups: ProposalBody['groups'] = {}
  for (const p of input.layout) {
    if (typeof p === 'string') {
      take(p)
      blocks.push(p)
      continue
    }
    if (p.size !== 'L' && p.size !== 'XL') return { error: `group ${p.group}: size is L or XL` }
    const key = `group-${Object.keys(groups).length + 1}`
    p.blocks.forEach(take)
    groups[key] = { title: p.group.trim().slice(0, 60), size: p.size, blocks: [...p.blocks] }
    blocks.push(key)
  }
  if (unknown.length) return { error: `not widgets a summary can hold (get_ui_blocks lists them): ${[...new Set(unknown)].join(', ')}` }
  if (twice.length) return { error: `a widget stands in one place only: ${[...new Set(twice)].join(', ')}` }
  if (!seen.size) return { error: 'the layout holds no widget' }
  if (seen.size > MAX_PLACES) return { error: `at most ${MAX_PLACES} widgets` }
  if (Object.keys(groups).length > MAX_GROUPS) return { error: `at most ${MAX_GROUPS} groups` }
  const reasons = Object.fromEntries(Object.entries(input.reasons ?? {}).filter(([k]) => seen.has(k)).map(([k, v]) => [k, String(v).slice(0, 200)]))
  return {
    format: PROPOSAL_FORMAT, page: input.page, ...(input.title?.trim() ? { title: input.title.trim().slice(0, 60) } : {}),
    theme: input.theme.trim().slice(0, 200), why: input.why.trim().slice(0, 1000), blocks, groups, reasons,
  }
}

/** The address the page opens the proposal at. */
export const proposalAddress = (page: string, hex: string, r: Registry = {}) => {
  const s = page.startsWith('my-') || r.presets?.some(p => p.id === page) ? null : classPage(page, r.classes)
  return s ? `#brief?lead=${s.kind}${s.dom === 'all' ? '' : `&at=${s.dom}`}&proposal=${hex}` : `#brief?${page.startsWith('my-') ? 'page' : 'preset'}=${page}&proposal=${hex}`
}

/** Checks the proposal against the registry, stores it, and answers where the user sees it. */
export async function proposeSummary(
  input: ProposalInput,
  get: (path: string) => Promise<unknown>,
  put: (input: { kind: string; content: string; media_type: string }) => Promise<unknown>,
): Promise<unknown> {
  const registry = (await get('/api/v1/catalog/ui-blocks')) as Registry & { error?: string }
  if (!registry || !Array.isArray(registry.blocks)) return { error: `the block registry was not read${registry?.error ? `: ${registry.error}` : ''}` }
  const body = proposalBody(input, registry)
  if ('error' in body) return body
  const content = JSON.stringify(body)
  const stored = await put({ kind: 'other', content, media_type: PROPOSAL_MEDIA })
  const { createHash } = await import('node:crypto')
  const hex = createHash('sha256').update(content, 'utf8').digest('hex')
  const address = proposalAddress(body.page, hex, registry)
  return {
    proposal: `sha256:${hex}`, address, url: `https://ops.bifrost.lan/${address}`, stored,
    how: 'Give the user the url: the page opens laid out as proposed, with why, and keeps it only when they choose Keep.',
  }
}

export const PROPOSE_SUMMARY_DESCRIPTION =
  'Propose how a summary page is arranged for its subject (BRIEF-SPEC 5l): which widgets it holds, grouped and ordered by ' +
  'what matters most for that subject. First read the summary (get_ui_blocks id=<preset>: its name and answers) and the ' +
  'widgets that could serve it (get_ui_blocks product=brief, or ask=<words>: each block\'s answers, ask and families), ' +
  'then lay out: the widgets that answer the subject\'s first questions first, related ones in a group (3 to 5 groups, ' +
  'each titled by the question it answers; L holds two cards a row, XL four), and leave out what does not serve the ' +
  'subject. A page of one class is named <class>-<domain> or <class>-all (health-ci, debt-all; get_ui_blocks lists the ' +
  'classes and domains): what its layout leaves out is taken off it, its totals stay. layout is the page in reading order: a widget id, or {group, size, blocks}. why says the reasoning in one ' +
  'or two sentences; reasons, a few words per widget. Nothing changes for the user until they open the answer\'s url ' +
  'and choose Keep (undoable); Dismiss leaves their page as it was. Returns {proposal, address, url} or {error}.'
