import { Fragment, createContext, useContext, useState, type ReactNode } from 'react'
import { domainHues, faceOf, ringOf } from './crewFace'
import {
  BottomSheet, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger, AgentTile, FrameSection, LiveRow, SignalBars,
  Popover, PopoverContent, PopoverTrigger, RoundButton, SegmentControl, type FrameTone,
} from '@bifrost/ui'
import { MoreHorizontal } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import { fetchLedgerLines, ledgerOf, ledgerText } from '@/api/ledgerLines'
import { fetchSeatCard, fetchTeam, ledgerPercent, lightTone } from '@/api/seatCard'
import { crewHref } from '@/lib/shell/inbox/inboxFromReads'
import { ago } from '@/pages/shell/progress/attemptActionWords'
import { EVERYONE, saidSession, whoFromHash } from '@/pages/shell/crew/CrewPage'
import type { Dept, Person } from '@/pages/shell/crew/crewModel'
import { useCrew } from '@/pages/shell/crew/useCrew'
import { isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { leadTree, moveUnder, newGroup, removeGroup, renameGroup, resetMove, setBy, setShut, toggleArchived, toggleInGroup, togglePinned, useCrewView, type CrewBy, type CrewView } from './crewView'

/*
 * Crew's sidebar (LANE-UIDESIGN, anchor design 2026-12-03): Crew's anchor is the department. Each line is a
 * department; its lead is the line's main thread and the people it brought in sit under it. At the top, only when
 * someone has asked the viewer and not been answered, "Asking you". Departments with someone awake come first; one
 * with nobody awake starts folded. The generic stack (Needs you, Pinned, Pages, Done) is not used on Crew.
 * The viewer arranges it for themself (crewView): right-click or long-press a person to pin them or put them in a group
 * of their own; pinned and own groups come before the departments, and folding is remembered.
 */

const go = (href: string) => { window.location.hash = href.replace(/^#/, '') }
/** Where the sidebar's rows open: the address by default; the frame points it at the focused pane when the page area
 * is cut, so a row opens in the part the viewer is working in. */
export const SideNav = createContext<(href: string) => void>(go)

/**
 * The dot says what the session is doing now, from its live turn: blue and breathing while in a turn, yellow while it
 * waits on the Owner, red when its host stopped beating. A session between turns has no dot; with no live turn read,
 * an awake seat is green and one not known a grey ring.
 */
export const toneOfPerson = (p: Person): FrameTone | undefined => {
  const live = p.live?.status
  if (live === 'in_turn') return 'run'
  if (live === 'waiting_owner') return 'warn'
  if (live === 'host_lost') return 'fail'
  if (live) return undefined
  return p.awake.value === 'awake' ? 'ok' : p.awake.value === 'asleep' ? undefined : 'unknown'
}

/** The words for the dot, said on the row for screen readers and on hover. */
export const toneWords = (p: Person): string => {
  const live = p.live?.status
  if (live === 'in_turn') return 'Working now'
  if (live === 'waiting_owner') return 'Waiting on you'
  if (live === 'host_lost') return 'Host lost'
  if (live === 'silent') return `Quiet in a turn for ${Math.round((p.live?.quiet_seconds ?? 0) / 60)} min`
  if (live) return 'Between turns'
  return p.awake.value === 'awake' ? 'Awake' : p.awake.value === 'asleep' ? 'Asleep' : 'Not known'
}

/** Which harness a person runs on, from the roster or the beats: Claude, Codex, or a local model (OpenCode on the 4090). */
export const harnessOf = (p: Person): string => (p.harness || p.live?.vendor || '').toLowerCase()


/** One line of what the person is on: its own report, else the job on the ledger, else why its state is not known. */
export function doingOf(p: Person): string | undefined {
  if (p.status?.doing) return p.status.doing
  if (p.doing?.title) return p.doing.title
  if (p.awake.value === 'unknown' && p.awake.sources_failed?.length) return `Not read: ${p.awake.sources_failed.join(', ')}`
  return undefined
}

/** The owner's addresses: the owner department's people, and the bare "owner". */
export function ownerAddresses(depts: Dept[]): Set<string> {
  const out = new Set(['owner', 'seat:owner', 'roster:owner'])
  for (const p of depts.find(d => d.id === 'owner')?.people ?? []) for (const a of [p.seat, p.thread, ...p.addresses]) if (a) out.add(a)
  return out
}

/** Who asked the viewer and has no answer yet: an open ask addressed to the owner, or cards and questions waiting. */
export function askingYou(depts: Dept[]): Person[] {
  const owner = ownerAddresses(depts)
  return depts.filter(d => d.id !== 'owner').flatMap(d => d.people).filter(p =>
    p.asksOut.some(l => owner.has(l.to)) || (p.waits_owner != null && p.waits_owner.cards + p.waits_owner.questions > 0))
}

type EditView = (f: (v: CrewView) => CrewView) => void

const SEAT_DRAG = 'application/x-bifrost-seat'
const draggedSeat = (e: React.DragEvent) => e.dataTransfer.getData(SEAT_DRAG) || null
const carriesSeat = (e: React.DragEvent) => e.dataTransfer.types.includes(SEAT_DRAG)

/** What the Crew list asks the viewer in its own sheet (the system's prompt box looked like no other part of it):
 * a name for a group, or the line to put someone under, picked from the list rather than typed. */
type Ask =
  | { kind: 'name'; title: string; value?: string; done: (name: string) => void }
  | { kind: 'lead'; who: Person; done: (lead: Person | null) => void }
const CrewAsk = createContext<(a: Ask) => void>(() => {})

function AskSheet({ ask, people, onClose }: { ask: Ask | null; people: Person[]; onClose: () => void }) {
  const [text, setText] = useState('')
  const [shown, setShown] = useState<Ask | null>(null)
  // A new question starts from its own value.
  if (ask !== shown) { setShown(ask); setText(ask?.kind === 'name' ? ask.value ?? '' : '') }
  const t = text.trim().toLowerCase()
  const lines = ask?.kind === 'lead'
    ? [...new Map(people.filter(x => x.seat !== ask.who.seat && (!t || x.name.toLowerCase().includes(t) || x.seat.toLowerCase().includes(t))).map(x => [x.seat, x])).values()]
    : []
  return (
    <BottomSheet open={ask != null} onOpenChange={o => { if (!o) onClose() }} title={ask?.kind === 'lead' ? `Move ${ask.who.name} under…` : ask?.title ?? ''}>
      {ask?.kind === 'name' ? (
        <form className="live-ask" onSubmit={e => { e.preventDefault(); if (text.trim()) { ask.done(text.trim()); onClose() } }}>
          <input autoFocus className="live-ask-input" aria-label={ask.title} value={text} onChange={e => setText(e.target.value)} />
          <button type="submit" className="live-ask-go" disabled={!text.trim()}>Done</button>
        </form>
      ) : ask?.kind === 'lead' ? (
        <div className="live-ask">
          <input type="search" className="live-ask-input" aria-label="Find a line" placeholder="Find a line" value={text} onChange={e => setText(e.target.value)} />
          <div className="live-ask-list" role="listbox" aria-label="Lines">
            {t ? null : <button type="button" role="option" aria-selected={false} onClick={() => { ask.done(null); onClose() }}><b>To the top</b><small>Under nobody</small></button>}
            {lines.map(x => <button key={x.seat} type="button" role="option" aria-selected={false} onClick={() => { ask.done(x); onClose() }}><b>{x.name}</b><small>{x.seat}</small></button>)}
            {t && lines.length === 0 ? <p className="live-empty">No line matches “{text.trim()}”.</p> : null}
          </div>
        </div>
      ) : null}
    </BottomSheet>
  )
}

function PersonRow({ p, who, indent, onOpen, view, edit, depth, people, dropUnder, hues }: { p: Person; who: string; indent: boolean; onOpen?: () => void; view: CrewView; edit: EditView; depth?: number; people: Person[]; dropUnder: boolean; hues: ReadonlyMap<string, number> }) {
  const nav = useContext(SideNav)
  const ask = useContext(CrewAsk)
  const [over, setOver] = useState(false)
  const d = depth ?? p.depth
  const pinned = view.pinned.includes(p.seat)
  const acts: [string, () => void][] = [
    [pinned ? 'Unpin' : 'Pin to top', () => edit(v => togglePinned(v, p.seat))],
    ...view.groups.map((g): [string, () => void] => [g.seats.includes(p.seat) ? `Remove from ${g.name}` : `Add to ${g.name}`, () => edit(v => toggleInGroup(v, g.id, p.seat))]),
    [`New group with ${p.name}…`, () => ask({ kind: 'name', title: 'Name the new group', done: name => edit(v => newGroup(v, name, p.seat)) })],
    ['Move under…', () => ask({ kind: 'lead', who: p, done: lead => edit(v => setBy(moveUnder(v, people, p.seat, lead?.seat ?? null), 'lead')) })],
    ...(p.seat in view.moved ? [['Back to where the roster puts it', () => edit(v => resetMove(v, p.seat))] as [string, () => void]] : []),
    [view.archived.includes(p.seat) ? 'Restore' : 'Archive', () => edit(v => toggleArchived(v, p.seat))],
  ]
  const moved = p.seat in view.moved
  const face = faceOf(p, hues)
  return (
    <div
      className="live-crew-row" data-frame="row-box" data-over={over || undefined} data-moved={moved || undefined}
      title={moved ? 'Moved by you in this browser; the roster has it elsewhere' : undefined}
      style={indent && d > 0 ? { marginInlineStart: Math.min(d, 3) * 14 } : undefined}
      draggable onDragStart={e => { e.dataTransfer.setData(SEAT_DRAG, p.seat); e.dataTransfer.effectAllowed = 'move' }}
      onDragOver={dropUnder ? e => { if (carriesSeat(e)) { e.preventDefault(); e.stopPropagation(); setOver(true) } } : undefined}
      onDragLeave={dropUnder ? () => setOver(false) : undefined}
      onDrop={dropUnder ? e => { const s2 = draggedSeat(e); setOver(false); if (s2 && s2 !== p.seat) { e.preventDefault(); e.stopPropagation(); edit(v => moveUnder(v, people, s2, p.seat)) } } : undefined}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <LiveRow
            title={p.name} sub={moved ? `Moved here by you, this browser only · ${doingOf(p)}` : doingOf(p)}
            avatar={<AgentTile hue={face.hue} icon={face.icon} ring={ringOf(toneOfPerson(p))} unknown={face.unknown} label={face.label} />}
            meter={face.tier ? <SignalBars rung={face.tier.rung} of={face.tier.of} label={face.label} /> : undefined}
            trailing={p.asksWaiting.length || undefined} trailingTone={p.asksWaiting.length ? 'warn' : undefined}
            aria-description={`${toneWords(p)}${p.asksWaiting.length ? ` · ${p.asksWaiting.length} asks waiting for this person` : ''}`}
                        selected={who === p.seat}
            onClick={() => { nav(crewHref(p.seat)); onOpen?.() }}
          />
        </ContextMenuTrigger>
        <ContextMenuContent>
          {/* A touch screen has no hover: the menu's head says the model in full (the tile's title says it on hover). */}
          <ContextMenuLabel className="live-menu-head">{face.label}</ContextMenuLabel>
          {acts.map(([label, run], i) => <Fragment key={label}>{i === 1 ? <ContextMenuSeparator /> : null}<ContextMenuItem onSelect={run}>{label}</ContextMenuItem></Fragment>)}
        </ContextMenuContent>
      </ContextMenu>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="live-crew-more" aria-label={`Options for ${p.name}`}><MoreHorizontal aria-hidden />{pinned ? <i className="live-crew-pin" aria-hidden /> : null}</button>
        </PopoverTrigger>
        <PopoverContent align="end" data-glide-box className="live-menu">
          <p className="live-menu-head">{face.label}</p>
          {acts.map(([label, run]) => <button key={label} type="button" data-glide onClick={run}>{label}</button>)}
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** An own group's ⋯: rename or delete it (the people in it stay where the roster puts them). */
function GroupMenu({ id, name, edit }: { id: string; name: string; edit: EditView }) {
  const ask = useContext(CrewAsk)
  return (
    <Popover>
      <PopoverTrigger asChild><RoundButton label={`${name} options`}><MoreHorizontal aria-hidden /></RoundButton></PopoverTrigger>
      <PopoverContent align="end" data-glide-box className="live-menu">
        <button type="button" data-glide onClick={() => ask({ kind: 'name', title: 'Rename the group', value: name, done: n => edit(v => renameGroup(v, id, n)) })}>Rename</button>
        <button type="button" data-glide onClick={() => edit(v => removeGroup(v, id))}>Delete group</button>
      </PopoverContent>
    </Popover>
  )
}

export function CrewSidebar({ hash, onOpen }: { hash: string; onOpen?: () => void }) {
  const nav = useContext(SideNav)
  const crew = useCrew()
  const who = whoFromHash(hash) ?? EVERYONE
  const [view, edit] = useCrewView()
  const [find, setFind] = useState('')
  const [askFor, setAskFor] = useState<Ask | null>(null)
  if (crew.wf.isError) return <p className="live-empty">{isSignedOutError(crew.wf.error) ? 'Sign in to see the crew.' : 'The crew could not be read.'}</p>
  if (!crew.wf.data) return <p className="live-empty">Reading…</p>
  const needle = find.trim().toLowerCase()
  const hit = (p: Person) => !needle || [p.name, p.seat, doingOf(p) ?? '', p.domainName].some(x => x.toLowerCase().includes(needle))
  const shown = (p: Person) => hit(p) && !view.archived.includes(p.seat)
  // Every domain's hue from its place in the whole order, so a search or a filter does not repaint the tiles.
  const hues = domainHues(crew.depts.filter(d => d.id !== 'owner').map(d => d.id))
  const depts = crew.depts.filter(d => d.id !== 'owner')
    .map(d => ({ ...d, people: d.people.filter(shown) })).filter(d => d.people.length > 0)
    .sort((a, b) => Number(b.awake > 0) - Number(a.awake > 0))
  const asking = askingYou(crew.depts)
  // A section takes a dragged row when given onSeat: into a group, or to the top of who reports to whom.
  const section = (key: string, title: string, count: number | undefined, startShut: boolean, rows: ReactNode, action?: ReactNode, onSeat?: (seat: string) => void) => (
    <div key={key} className="live-crew-drop"
      onDragOver={onSeat ? e => { if (carriesSeat(e)) e.preventDefault() } : undefined}
      onDrop={onSeat ? e => { const s2 = draggedSeat(e); if (s2) { e.preventDefault(); onSeat(s2) } } : undefined}>
      <FrameSection title={title} count={count} action={action} open={!(view.shut[key] ?? startShut)} onOpenChange={open => edit(v => setShut(v, key, !open))}>
        {rows}
      </FrameSection>
    </div>
  )
  const bySeat = new Map(crew.people.map(p => [p.seat, p]))
  const all = crew.depts.filter(d => d.id !== 'owner').flatMap(d => d.people)
  const row = (p: Person, indent: boolean, depth?: number) => <PersonRow key={p.seat} p={p} who={who} indent={indent} depth={depth} onOpen={onOpen} view={view} edit={edit} people={all} dropUnder={view.by === 'lead'} hues={hues} />
  const everyone = all.filter(shown)
  const listed = (seats: string[]) => seats.map(s => bySeat.get(s)).filter((p): p is Person => !!p && shown(p))
  const archived = [...new Map(all.filter(p => view.archived.includes(p.seat) && hit(p)).map(p => [p.seat, p])).values()]
  const pinned = listed(view.pinned)
  const keys = [
    ...(pinned.length ? ['pinned'] : []), ...view.groups.map(g => `group:${g.id}`),
    ...(view.by === 'lead' ? ['leads'] : depts.map(d => `dept:${d.id}`)),
  ]
  const allShut = keys.length > 0 && keys.every(k => view.shut[k] ?? (k.startsWith('dept:') && depts.find(d => `dept:${d.id}` === k)?.awake === 0))
  return (
    <CrewAsk.Provider value={setAskFor}>
    <nav aria-label="Crew" className="live-crew-nav">
      <input type="search" className="live-crew-find" aria-label="Search people and work" placeholder="Search people and work" value={find} onChange={e => setFind(e.target.value)} />
      <SegmentControl className="live-crew-by" ariaLabel="List by" value={view.by} onChange={by => edit(v => setBy(v, by as CrewBy))}
        options={[{ value: 'domain', label: 'Domain' }, { value: 'lead', label: 'Lead' }]} />
      {/* The search and the view switch stay put; the list below them scrolls on its own. */}
      <div className="live-crew-list" data-glide-box>
      <div className="live-crew-tools">
        <button type="button" onClick={() => setAskFor({ kind: 'name', title: 'Name the new group', done: name => edit(v => newGroup(v, name)) })}>+ New group</button>
        <button type="button" onClick={() => edit(v => ({ ...v, shut: Object.fromEntries(keys.map(k => [k, !allShut])) }))}>{allShut ? 'Expand all' : 'Collapse all'}</button>
      </div>
      <p className="live-crew-legend" aria-label="What the dots mean"><span data-tone="run" />Working <span data-tone="warn" />Waiting on you <span data-tone="fail" />Host lost <span data-tone="ok" />Awake</p>
      <LiveRow title="Everyone" sub={`${crew.people.filter(p => p.domainId !== 'owner').length} people · ${depts.length} departments`} selected={who === EVERYONE} onClick={() => { nav(crewHref(null)); onOpen?.() }} />
      {asking.length > 0 ? section('asking', 'Asking you', asking.length, false, asking.map(p => row(p, false))) : null}
      {pinned.length > 0 ? section('pinned', 'Pinned', undefined, false, pinned.map(p => row(p, false))) : null}
      {view.groups.map(g => {
        const people = listed(g.seats)
        return needle && people.length === 0 ? null : section(`group:${g.id}`, g.name, undefined, false,
          people.length ? people.map(p => row(p, false)) : <p className="live-empty">Drag someone here, or choose Add to {g.name} in their ⋯ menu.</p>,
          <GroupMenu id={g.id} name={g.name} edit={edit} />, seat => edit(v => (v.groups.find(x => x.id === g.id)?.seats.includes(seat) ? v : toggleInGroup(v, g.id, seat))))
      })}
      {view.by === 'lead' ? section('leads', all.some(p => p.reports_to !== undefined) ? 'Who reports to whom' : 'Who brought whom in', undefined, false, <>
        <p className="live-dept-count">
          {all.some(p => p.reports_to !== undefined) ? 'From the roster. ' : 'Who reports to whom is not on the roster yet: who brought whom in stands in. '}
          Drag a line onto another to put it under it; drop it here to put it at the top.
          {/* A move is this browser's arrangement only: say so, and how to go back to the roster's (LAW-8 二). */}
          {Object.keys(view.moved).length ? <> {Object.keys(view.moved).length} moved by you, kept in this browser only; the roster is unchanged. <button type="button" className="live-crew-link" onClick={() => edit(v => ({ ...v, moved: {} }))}>Back to the roster</button></> : null}
        </p>
        {leadTree(everyone, view.moved).map(([p, d]) => row(p, true, d))}
      </>, undefined, seat => edit(v => moveUnder(v, all, seat, null))) : null}
      {view.by === 'domain' ? depts.map(d => section(`dept:${d.id}`, d.name, undefined, d.awake === 0 && !needle,
        <>
          <p className="live-dept-count">{d.awake} awake of {d.people.length}</p>
          {d.people.map(p => row(p, true))}
        </>,
      )) : null}
      {archived.length ? section('archived', 'Archived', archived.length, true, <>
        <p className="live-dept-count">Put away in this browser. The platform still lists them while they are on the roster or have written lately.</p>
        {archived.map(p => row(p, false))}
      </>, undefined, seat => edit(v => (v.archived.includes(seat) ? v : toggleArchived(v, seat)))) : null}
      {needle && depts.length === 0 ? <p className="live-empty">Nobody matches.</p> : null}
      {crew.lettersUnread ? <p className="live-empty">Letters not read: who asked you is not known.</p> : null}
      </div>
    </nav>
    <AskSheet ask={askFor} people={all} onClose={() => setAskFor(null)} />
    </CrewAsk.Provider>
  )
}

const MENU = { plan: '#work?section=plan', work: '#work?section=delivery', now: '#command', laws: '#command?section=laws', audit: '#command?section=audit' }

/** A section of the seat card that folds and unfolds on its title. */
function AroundSection({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return <FrameSection title={title} open={open} onOpenChange={setOpen}>{children}</FrameSection>
}

/** Wall blocks of the last 7 closed days for one seat, from the evaluation readout (per kind, wall and seat). */
async function fetchSeatBlocks(seat: string, signal?: AbortSignal): Promise<{ n: number; walls: [string, number][] } | null> {
  type Body = { readings?: { labels?: Record<string, string>; value: number | null; status?: string }[] }
  const params = { days: '7', name: 'wall_blocks' }
  const body = await readThroughEngine('bus', 'evaluation', params, async () =>
    await (await authedFetch('wall blocks', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, signal ? { signal } : {})).json() as Body, signal)
  const mine = (body.readings ?? []).filter(x => x.labels?.seat === seat && x.value != null)
  if (!(body.readings ?? []).length) return null
  const by = new Map<string, number>()
  for (const x of mine) by.set(x.labels?.wall || x.labels?.kind || 'wall', (by.get(x.labels?.wall || x.labels?.kind || 'wall') ?? 0) + (x.value ?? 0))
  return { n: [...by.values()].reduce((a, b) => a + b, 0), walls: [...by.entries()].sort((a, b) => b[1] - a[1]) }
}

/** A list from the identity card, one row each; said plainly when the card does not carry it. */
function CardList({ items, empty }: { items: string[] | undefined; empty: string }) {
  if (!items?.length) return <p className="crew-none">{empty}</p>
  return <ul className="live-around-list">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
}

/** The right rail on Crew: the chosen line's plan and how far it is, its domain and lights, its card, and what touches it. */
export function SeatCard({ seat }: { seat: string }) {
  const crew = useCrew()
  const who = seat
  const p = who ? crew.people.find(x => x.seat === who) : undefined
  const card = useQuery({ queryKey: ['catalog', 'seat', who], queryFn: ({ signal }) => fetchSeatCard(who!, signal), enabled: !!who, staleTime: 60_000, retry: false })
  const ledger = useQuery({ queryKey: ['ledger', 'lines'], queryFn: fetchLedgerLines, staleTime: 60_000, retry: false })
  const team = useQuery({ queryKey: ['agentrt', 'team', who], queryFn: ({ signal }) => fetchTeam(who!, signal), enabled: !!who, staleTime: 60_000, retry: false })
  const blocks = useQuery({ queryKey: ['readings', 'wall_blocks', who], queryFn: ({ signal }) => fetchSeatBlocks(who!, signal), enabled: !!who, staleTime: 300_000, retry: false })
  if (!p) return null
  const row = (key: string, title: string, sub: string | undefined, href?: string, tone?: FrameTone) => (
    <LiveRow key={key} title={title} sub={sub} tone={tone} onClick={href ? () => go(href) : undefined} />
  )
  const line = ledgerOf(ledger.data?.lines, p.seat, saidSession(p) ?? '')
  const pct = ledgerPercent(line)
  const c = card.data?.card
  const dom = card.data?.domains[0]
  const st = dom?.status
  const asksOut = p.asksOut.length, asksIn = p.asksWaiting.length
  const waits = p.waits_owner
  return (
    <section className="crew-card live-seat-card" aria-label={`Around ${p.name}`}>
      <h3>Seat card</h3>
      <AroundSection title="Plan">
        {ledger.isLoading ? <p className="crew-none">Reading the ledger…</p>
          : !line ? <p className="crew-none">{ledger.isError ? 'The ledgers could not be read.' : 'No ledger for this line yet.'}</p>
          : (
            <div className="live-around-plan">
              <p className="live-around-goal">{line.goal || 'No goal written'}</p>
              <div className="live-around-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-label="Items done"><i style={{ width: `${pct ?? 0}%` }} /></div>
              <p className="live-around-pct"><b>{pct == null ? 'No items' : `${pct}%`}</b> {ledgerText(line)}</p>
              {Object.values(line.counts).some(n => n > 0) ? <p className="live-around-counts">{Object.entries(line.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(' · ')}</p> : null}
            </div>
          )}
        {row('report', 'Its own report', p.status ? `${p.status.doing} · ${p.status.percent}% (self-reported)` : 'Not reported', crewHref(p.seat), toneOfPerson(p))}
        {row('job', 'Job on the plan', p.doing?.title ?? 'None', MENU.plan)}
      </AroundSection>
      {team.data?.reports.length ? (
        <AroundSection title={`Reports · ${team.data.reports.length}`}>
          {team.data.reports.map(r => {
            const last = [r.status, r.deliver].filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.at.localeCompare(a.at))[0]
            const name = crew.people.find(x => x.seat === r.seat)?.name ?? r.seat
            return row(`rep:${r.seat}`, name, last ? `${last.summary} · ${ago(last.at, Date.now())}` : 'Nothing reported in 7 days', crewHref(r.seat), last ? undefined : 'unknown')
          })}
        </AroundSection>
      ) : null}
      <AroundSection title="Domain">
        {card.isLoading ? <p className="crew-none">Reading the map…</p>
          : !dom ? <p className="crew-none">{card.isError ? 'The seat card could not be read.' : 'This seat sits no domain (a temporary visit).'}</p>
          : <>
              {row('dom', st?.name ?? card.data?.seat.domain_name ?? dom.id, `${card.data?.seat.kind ?? ''}${card.data?.seat.kind ? ' · ' : ''}overall ${st?.overall ?? 'not known'}`, '#city', lightTone(st?.overall))}
              {(['alive', 'interfaces', 'boundary', 'fresh'] as const).map(k => st?.[k] ? row(k, k[0].toUpperCase() + k.slice(1), st[k]!.why, undefined, lightTone(st[k]!.value)) : null)}
            </>}
      </AroundSection>
      <AroundSection title="Owns"><CardList items={c?.owns} empty="The card names nothing it owns." /></AroundSection>
      <AroundSection title="Decides alone"><CardList items={c?.decide_alone} empty="Not on the card." /></AroundSection>
      <AroundSection title="Promises"><CardList items={c?.promises} empty="Not on the card." /></AroundSection>
      <AroundSection title="Walls it keeps"><CardList items={c?.walls} empty="Not on the card." /></AroundSection>
      <AroundSection title="Laws it cites"><CardList items={c?.laws} empty="Not on the card." /></AroundSection>
      <AroundSection title="Not its own">
        <CardList items={c?.not_mine?.map(x => `${x.what} → ${x.to}`)} empty="Not on the card." />
      </AroundSection>
      <AroundSection title="Reviews">
        {row('blocks', 'Walls that stopped this line · 7 days', blocks.isLoading ? 'Reading…' : blocks.data == null ? 'Not measured' : blocks.data.n === 0 ? 'None' : blocks.data.walls.slice(0, 3).map(([w, n]) => `${w} ${n}`).join(' · '), MENU.laws, blocks.data && blocks.data.n > 0 ? 'warn' : undefined)}
        {row('findings', 'Audit findings', line && line.unmeasured > 0 ? `${line.unmeasured} items the audit cannot measure yet` : 'Not measured · Audit', MENU.audit)}
        {row('tools', 'Tools it used (MCP)', 'Not measured: the stream does not count tools yet', undefined)}
      </AroundSection>
      <AroundSection title="Letters">
        {row('out', 'Asks waiting for an answer', `${asksOut} sent by this person`, crewHref(p.seat))}
        {row('in', 'Asks not answered yet', `${asksIn} sent to this person`, crewHref(p.seat))}
        {row('cards', 'Cards waiting on you', waits ? `${waits.cards} cards, ${waits.questions} questions` : 'Not measured', MENU.now)}
      </AroundSection>
      {card.data ? <p className="crew-none">From the map at {new Date(card.data.as_of).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT and the line ledgers; nothing here is typed by hand.</p> : null}
    </section>
  )
}
