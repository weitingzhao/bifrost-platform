import { useCallback, useState } from 'react'

/*
 * The viewer's own arrangement of Crew's sidebar: people pinned to the top, groups of their own, and which sections
 * are folded. It changes what this browser shows, never who sits where: the departments come from the roster.
 */

export type CrewGroup = { id: string; name: string; seats: string[] }
/** How the sidebar lists people: by department (the roster's domains) or by who reports to whom. */
export type CrewBy = 'domain' | 'lead'
/**
 * moved: the viewer's own "reports to" for a seat, set by dragging it under another line (null = moved to the top);
 * it overrides the roster in this browser only, and says so on the row. archived: seats put away, listed last.
 */
export type CrewView = { pinned: string[]; groups: CrewGroup[]; shut: Record<string, boolean>; by: CrewBy; moved: Record<string, string | null>; archived: string[] }

export const CREW_VIEW_KEY = 'bifrost-crew-view'
export const EMPTY_VIEW: CrewView = { pinned: [], groups: [], shut: {}, by: 'domain', moved: {}, archived: [] }

export function readView(raw: string | null): CrewView {
  if (!raw) return EMPTY_VIEW
  try {
    const v = JSON.parse(raw) as Partial<CrewView>
    return {
      pinned: Array.isArray(v.pinned) ? v.pinned.filter(x => typeof x === 'string') : [],
      groups: Array.isArray(v.groups) ? v.groups.filter(g => g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.seats)) : [],
      shut: v.shut && typeof v.shut === 'object' ? v.shut : {},
      by: v.by === 'lead' ? 'lead' : 'domain',
      moved: v.moved && typeof v.moved === 'object' ? Object.fromEntries(Object.entries(v.moved).filter(([, x]) => x === null || typeof x === 'string')) : {},
      archived: Array.isArray(v.archived) ? v.archived.filter(x => typeof x === 'string') : [],
    }
  } catch {
    return EMPTY_VIEW
  }
}

export const togglePinned = (v: CrewView, seat: string): CrewView =>
  ({ ...v, pinned: v.pinned.includes(seat) ? v.pinned.filter(s => s !== seat) : [...v.pinned, seat] })

export const setShut = (v: CrewView, key: string, shut: boolean): CrewView => ({ ...v, shut: { ...v.shut, [key]: shut } })

export function newGroup(v: CrewView, name: string, seat?: string, id = `g${Date.now().toString(36)}`): CrewView {
  const n = name.trim()
  if (!n) return v
  return { ...v, groups: [...v.groups, { id, name: n, seats: seat ? [seat] : [] }] }
}

export const toggleInGroup = (v: CrewView, groupId: string, seat: string): CrewView => ({
  ...v,
  groups: v.groups.map(g => (g.id !== groupId ? g : { ...g, seats: g.seats.includes(seat) ? g.seats.filter(s => s !== seat) : [...g.seats, seat] })),
})

export const renameGroup = (v: CrewView, groupId: string, name: string): CrewView =>
  (name.trim() ? { ...v, groups: v.groups.map(g => (g.id === groupId ? { ...g, name: name.trim() } : g)) } : v)

export const removeGroup = (v: CrewView, groupId: string): CrewView => ({ ...v, groups: v.groups.filter(g => g.id !== groupId) })

/** The view, kept in this browser's storage. */
export function useCrewView(): [CrewView, (f: (v: CrewView) => CrewView) => void] {
  const [view, setView] = useState<CrewView>(() => readView(typeof localStorage === 'undefined' ? null : localStorage.getItem(CREW_VIEW_KEY)))
  const edit = useCallback((f: (v: CrewView) => CrewView) => {
    setView(v => {
      const next = f(v)
      try { localStorage.setItem(CREW_VIEW_KEY, JSON.stringify(next)) } catch { /* storage full or off: the view lasts this visit */ }
      return next
    })
  }, [])
  return [view, edit]
}

export const setBy = (v: CrewView, by: CrewBy): CrewView => ({ ...v, by })

/** One row per seat (a seat over two domains is listed once), awake first, then by name. */
export function linesOf<P extends { seat: string; name: string; awake: { value: string } }>(people: P[]): P[] {
  const seen = new Set<string>()
  return people.filter(p => (seen.has(p.seat) ? false : (seen.add(p.seat), true)))
    .sort((a, b) => Number(b.awake.value === 'awake') - Number(a.awake.value === 'awake') || a.name.localeCompare(b.name))
}

/**
 * Who reports to whom, across domains: each lead, then the people under it; depth for the indent. Uses reports_to
 * where the map gives it to anyone; before that field is out, who brought whom in (invited_by) stands in.
 */
type Lead = { seat: string; name: string; invited_by?: string | null; reports_to?: string; awake: { value: string } }

/** Who a seat reports to on the roster: reports_to where the map gives it to anyone, else who brought it in. */
export function rosterUp<P extends Lead>(people: P[]): (p: P) => string | undefined {
  const byReports = people.some(p => p.reports_to !== undefined)
  return p => (byReports ? p.reports_to : p.invited_by) ?? undefined
}

/** Whether `seat` sits somewhere under `lead` (so moving the lead under it would make a loop). */
export function isUnder<P extends Lead>(people: P[], moved: Record<string, string | null>, seat: string, lead: string): boolean {
  const base = rosterUp(people)
  const by = new Map(people.map(p => [p.seat, p]))
  const up = (s: string) => (s in moved ? moved[s] ?? undefined : (by.get(s) ? base(by.get(s)!) : undefined))
  const seen = new Set<string>()
  for (let at = up(seat); at && !seen.has(at); at = up(at)) { if (at === lead) return true; seen.add(at) }
  return false
}

/** Put `seat` under `lead` (null: at the top) in this view; refused when it would make a loop or is the seat itself. */
export function moveUnder<P extends Lead>(v: CrewView, people: P[], seat: string, lead: string | null): CrewView {
  if (lead === seat || (lead && isUnder(people, v.moved, lead, seat))) return v
  return { ...v, moved: { ...v.moved, [seat]: lead } }
}

export const resetMove = (v: CrewView, seat: string): CrewView => { const { [seat]: _, ...rest } = v.moved; return { ...v, moved: rest } }

export const toggleArchived = (v: CrewView, seat: string): CrewView =>
  ({ ...v, archived: v.archived.includes(seat) ? v.archived.filter(s => s !== seat) : [...v.archived, seat], pinned: v.pinned.filter(s => s !== seat) })

export function leadTree<P extends Lead>(people: P[], moved: Record<string, string | null> = {}): [P, number][] {
  const base = rosterUp(people)
  const up = (p: P) => (p.seat in moved ? moved[p.seat] ?? undefined : base(p))
  const lines = linesOf(people)
  const here = new Set(lines.map(p => p.seat))
  const out: [P, number][] = []
  const seen = new Set<string>()
  const walk = (p: P, d: number) => {
    if (seen.has(p.seat)) return
    seen.add(p.seat)
    out.push([p, d])
    lines.filter(k => up(k) === p.seat).forEach(k => walk(k, Math.min(d + 1, 4)))
  }
  const roots = lines.filter(p => { const u = up(p); return !u || !here.has(u) })
  roots.sort((a, b) => lines.filter(k => up(k) === b.seat).length - lines.filter(k => up(k) === a.seat).length)
  roots.forEach(p => walk(p, 0))
  lines.forEach(p => walk(p, 0))
  return out
}
