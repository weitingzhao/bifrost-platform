import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchArtifactText } from '@/api/briefReads'
import type { BriefPageDef } from '@/api/briefPageShape'
import { CLASS_BY_ID, CLASS_IDS, UI_BLOCKS, type RegisteredBlock } from './blockRegistry'
import { type CardSizes, useCardSizes } from './cards/useCardSizes'
import type { Family } from './cards/cardTypes'
import { findIn, matchOf } from './findWidget'
import { type Scope, scopeAddress } from './scope'
import { type Laid, grouped, groupSet, laidOut, moved, pageKey, proposedDef, putOn, sorted, takenOff, unsorted } from './scopeArrange'
import { type Sort, SORTS, sortBy } from './scopeClasses'
import type { Editing } from './scopeStage'
import { SPARE_BLOCKS, WIDGET_BLOCKS, type Widgets, boardsOf, guest, homeOf, pick, waiting } from './scopeWidgets'
import type { ToolsOn } from './SummaryEditor'
import { DOMAIN_BY_ID } from './scopeDomains'
import { type SummaryProposal, isDrawable, proposalOf, proposalPath } from './summaryProposal'
import type { UserPages } from './useBriefPages'
import type { Widget } from './widgets/widget'

/*
 * A page as its reader arranged it (BRIEF-SPEC 5d, 5f, 5h, 5i, 5l on a page of one class): what is shown and where, kept
 * per user and page, every change undoable. The counts are the page's and are never asked of it.
 */

const NAMES = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const FINDABLE: readonly RegisteredBlock[] = [...WIDGET_BLOCKS, ...SPARE_BLOCKS]
const byName = new Map(FINDABLE.map(b => [b.id, b]))
const isWidget = new Set(FINDABLE.map(b => b.id))
const isSpare = new Map(SPARE_BLOCKS.map(b => [b.id, b]))
const domainName = (b: RegisteredBlock) => DOMAIN_BY_ID.get(homeOf(b) ?? '')?.name ?? ''
const holds = (d: BriefPageDef | undefined, id: string) => d != null && (d.blocks.includes(id) || Object.values(d.groups ?? {}).some(g => g.blocks.includes(id)))
/** The homes of the widgets a person put on this page that are another domain's: they are read too. */
export function guestHomes(user: UserPages, scope: Scope): (string | null)[] {
  const def = user.pages[pageKey(scope)]
  if (!def || scope.dom == null) return []
  return [...new Set(WIDGET_BLOCKS.filter(b => holds(def, b.id)).map(homeOf))].filter(h => h !== scope.dom)
}
/** The blocks on this page that no page counts. */
export const sparesOn = (user: UserPages, scope: Scope): string[] => SPARE_BLOCKS.filter(b => holds(user.pages[pageKey(scope)], b.id)).map(b => b.id)

export type Arranged = {
  laid: Laid
  widgets: ReadonlyMap<string, Widget>
  sizes: CardSizes
  editing: Editing | null
  setEditing: (on: boolean) => void
  tools: ToolsOn
  proposal: { read: SummaryProposal | { why: string } | null; keep: () => void; name: (id: string) => string } | null
  /** A widget just found: the page shows where it stands. */
  spot: { id: string; n: number } | null
  undo: { said: string; n: number; run: () => void; forget: () => void } | null
}

/** A page as it is kept: its own widgets, those a person put there, and where each stands. */
function pageAt(scope: Scope, all: Widgets, def: BriefPageDef | undefined, read: (own: readonly Widget[]) => BriefPageDef | undefined = () => def) {
  const own = pick(all, { ...scope }), ids = own.map(w => w.id), shown = read(own), byId = new Map(own.map(w => [w.id, w]))
  for (const id of [...(shown?.blocks ?? []), ...Object.values(shown?.groups ?? {}).flatMap(g => g.blocks)]) { if (byId.has(id)) continue; const b = byName.get(id), w = guest(all, id, scope.dom) ?? (b?.class === scope.kind && (isSpare.has(id) || homeOf(b) !== scope.dom) ? waiting(b) : undefined); if (w) byId.set(id, w) }
  return { ids, shown, byId, laid: laidOut(shown, ids, (sort: Sort, id) => { const w = byId.get(id); return w ? sortBy(sort)(w) : null }) }
}
/** The widgets of a page in the order it is kept in, those of a group where it stands. */
export function keptOrder(scope: Scope, all: Widgets, user: UserPages): Widget[] {
  const { laid, byId } = pageAt(scope, all, user.pages[pageKey(scope)])
  return inOrder(laid).flatMap(id => byId.get(id) ?? [])
}
/** The ids of a page as it stands, those in a group where it stands. */
export const inOrder = (l: Laid): string[] => l.a.order.flatMap(id => l.a.groups[id]?.blocks ?? [id])
/** A page drawn and not edited: one class of a domain under all its classes. */
export function useKeptPage(scope: Scope, all: Widgets, user: UserPages): { laid: Laid; widgets: ReadonlyMap<string, Widget>; sizes: CardSizes } {
  const key = pageKey(scope), sizes = useCardSizes(key), { laid, byId } = pageAt(scope, all, user.pages[key])
  return { laid, widgets: byId, sizes }
}

/** A change that can be taken back, on the page it was made to. */
type Step = { key: string; def: BriefPageDef | undefined; sizes: Record<string, Family | 'default'> }

export function useScopeArrange(scope: Scope, all: Widgets, user: UserPages, hex: string | null): Arranged {
  const key = pageKey(scope)
  const sizes = useCardSizes(key)
  const [editing, setEditing] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [said, setSaid] = useState<{ key: string; text: string; n: number } | null>(null)
  const [spot, setSpot] = useState<{ key: string; id: string; n: number } | null>(null)
  // Leaving a page ends its editing; what was just done to the page one lands on is still said there.
  useEffect(() => { setEditing(false); setSaid(x => (x?.key === key ? x : null)) }, [key])
  useEffect(() => { const t = spot ? window.setTimeout(() => setSpot(null), 12_000) : 0; return () => window.clearTimeout(t) }, [spot])

  const read = useQuery({ queryKey: ['brief', 'proposal', hex], queryFn: ({ signal }) => fetchArtifactText(proposalPath(hex!), signal).then(r => r.text), enabled: hex != null, staleTime: Infinity, retry: false })
  const asked = hex == null ? null : read.data != null ? proposalOf(read.data, key) : read.error ? { why: `not read: ${read.error.message}` } : null

  const was = user.pages[key], proposed = isDrawable(asked) ? asked.def : null
  const { ids, shown, byId, laid } = useMemo(() => pageAt(scope, all, was, own => (proposed ? proposedDef(proposed, own.map(w => w.id)) : was)), [all, scope, was, proposed])

  // A change that is not a sort is made to the person's own order, which a sort lies over.
  const under = laidOut(unsorted(shown), ids, () => null)

  const nameOf = (id: string) => laid.a.groups[id]?.title || (id in laid.a.groups ? 'Group' : byId.get(id)?.name ?? NAMES.get(id) ?? id)
  const sized = () => Object.fromEntries([...byId.keys()].map(id => [id, sizes.chosen(id) ?? ('default' as const)]))
  const put = (d: BriefPageDef | undefined) => user.save(key, d ?? { reset: true })
  const step = (words: string, of: Step = { key, def: was, sizes: sized() }) => { setSteps(x => [...x.slice(-30), of]); setSaid(x => ({ key: of.key, text: words, n: (x?.n ?? 0) + 1 })) }
  const keep = (d: BriefPageDef, words: string) => { if (JSON.stringify(d) === JSON.stringify(was)) return; step(words); put(d) }
  const mine = steps.filter(s => s.key === key)
  const back = () => {
    const last = mine.at(-1)
    if (!last) return
    put(last.def)
    for (const [id, z] of Object.entries(last.sizes)) if ((sizes.chosen(id) ?? 'default') !== z) sizes.choose(id, z)
    setSteps(x => x.filter(s => s !== last)); setSaid(null)
  }
  const picked: CardSizes = { ...sizes, choose: (id, z) => { step(z === 'default' ? `${nameOf(id)} back to its own size` : `${nameOf(id)} made ${z}`); sizes.choose(id, z) } }
  const anySize = [...byId.keys()].some(id => sizes.chosen(id))
  const reset = !scope.every && (was || anySize) ? () => { step('Back to the default'); put(undefined); for (const id of byId.keys()) if (sizes.chosen(id)) sizes.choose(id, 'default') } : null
  const add = (id: string) => keep(putOn(under, was, id), `${nameOf(id)} added`)
  const group = () => { setEditing(true); keep(grouped(laid), 'New group') }
  const remove = (id: string) => keep(takenOff(under, was, id), id in laid.a.groups ? `${nameOf(id)} ungrouped` : `${nameOf(id)} taken off`)
  const placed = new Set([...laid.a.order, ...Object.values(laid.a.groups).flatMap(g => g.blocks)])
  const off = laid.off.filter(id => !placed.has(id) && isWidget.has(id)).map(id => ({ id, name: nameOf(id) }))
  const arranging = editing && asked == null && !scope.only && !scope.every

  /* Finding a widget, whatever page is open: it stands on its own class's page of this scope, and that page opens. */
  const pageOfBlock = (b: RegisteredBlock): Scope => ({ kind: b.class!, dom: scope.dom })
  const stands = (b: RegisteredBlock): 'on' | 'off' | 'away' => {
    const d = user.pages[pageKey(pageOfBlock(b))]
    if (d?.off?.includes(b.id)) return 'off'
    return holds(d, b.id) ? 'on' : isSpare.has(b.id) ? 'away' : scope.dom == null || homeOf(b) === scope.dom || all[b.class!].parts.some(w => w.id === b.id && w.domain === scope.dom) ? 'on' : 'away'
  }
  const find = (words: string) => {
    // By the name it is drawn under, where that is not the registry's.
    const called = FINDABLE.filter(b => scope.dom != null || !isSpare.get(b.id)?.plan).map(b => ({ ...b, name: all[b.class!].whole.find(w => w.id === b.id)?.name ?? b.name, ask: [...b.ask, b.name] }))
    // Nothing typed: what could be put on, this domain's own first.
    const near = (b: RegisteredBlock) => (stands(b) === 'off' ? 0 : homeOf(b) === scope.dom ? 1 : 2)
    const hits = findIn(words ? called : called.filter(b => stands(b) !== 'on').sort((a, b) => near(a) - near(b)), words, CLASS_IDS, domainName, 24, words ? b => ({ on: 0, off: 1, away: 2 })[stands(b)] : undefined)
    const top = Math.max(...hits.map(b => matchOf(b, words, domainName(b))))
    return hits.map(b => ({ id: b.id, name: b.name, answers: b.answers, kind: b.class, domain: domainName(b) || 'Several domains', does: { on: 'Go to', off: 'Put back', away: 'Add' }[stands(b)], best: matchOf(b, words, domainName(b)) === top }))
  }
  const take = (id: string) => {
    const b = FINDABLE.find(x => x.id === id)
    if (!b) return
    const to = pageOfBlock(b), k = pageKey(to), d = user.pages[k]
    if (stands(b) !== 'on') {
      step(`${all[b.class!].whole.find(w => w.id === id)?.name ?? b.tab ?? b.name} added under ${CLASS_BY_ID[to.kind].name}`, { key: k, def: d, sizes: {} })
      user.save(k, putOn(laidOut(unsorted(d), pick(all, to).map(w => w.id), () => null), d, id))
    }
    setSpot(x => ({ key: k, id, n: (x?.n ?? 0) + 1 }))
    window.location.hash = scopeAddress(to)
  }
  const tools: ToolsOn = {
    find, add: take, prompt: 'Find a widget', still: scope.only ? 'Show all the widgets to arrange them' : scope.every ? 'Choose a class to arrange its page' : null,
    editing: arranging, setEditing,
    sort: { by: laid.by, ways: [...(was && (!was.sort || was.blocks.length) ? [{ id: 'own', name: 'Your own order' }] : []), ...SORTS], choose: id => keep(sorted(laid, was, id as Sort | 'own'), `Sorted: ${(SORTS.find(s => s.id === id)?.name ?? 'your own order').toLowerCase()}`) },
    reset: reset ? { word: 'Back to the default', run: reset } : null,
    user, boards: boardsOf(scope.dom),
  }
  return {
    laid, widgets: byId, sizes: picked, setEditing, tools,
    editing: arranging ? {
      move: (id, t) => keep(moved(laid, id, t), 'into' in t ? `${nameOf(id)} moved into ${nameOf(t.into)}` : `${nameOf(id)} moved`),
      remove, setGroup: (k, c) => keep(groupSet(under, was, k, c), c.size ? `${nameOf(k)} made ${c.size}` : 'Group renamed'),
      add, group, off, undo: mine.length ? back : null, reset, done: () => setEditing(false),
    } : null,
    proposal: hex == null ? null : { read: asked, name: nameOf, keep: () => { if (isDrawable(asked)) keep(proposedDef(asked.def, ids), 'Kept the proposed arrangement') } },
    spot: spot?.key === key && !scope.only && !scope.every ? { id: spot.id, n: spot.n } : null,
    undo: said?.key === key ? { said: said.text, n: said.n, run: back, forget: () => setSaid(null) } : null,
  }
}
