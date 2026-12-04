import { useState, type ReactNode } from 'react'
import { FrameSection, FrameSidebar, LiveRow, RoundButton, type FrameTone } from '@bifrost/ui'
import { X } from 'lucide-react'
import { crewHref } from '@/lib/shell/inbox/inboxFromReads'
import { EVERYONE, whoFromHash } from '@/pages/shell/crew/CrewPage'
import type { Dept, Person } from '@/pages/shell/crew/crewModel'
import { useCrew } from '@/pages/shell/crew/useCrew'

/*
 * Crew's sidebar (LANE-UIDESIGN, anchor design 2026-12-03): Crew's anchor is the department. Each line is a
 * department; its lead is the line's main thread and the people it brought in sit under it. At the top, only when
 * someone has asked the viewer and not been answered, "Asking you". Departments with someone awake come first; one
 * with nobody awake starts folded. The generic stack (Needs you, Pinned, Pages, Done) is not used on Crew.
 */

const go = (href: string) => { window.location.hash = href.replace(/^#/, '') }

/** Awake is a green dot, not known a grey ring, asleep no dot at all. */
export const toneOfPerson = (p: Person): FrameTone | undefined => (p.awake.value === 'awake' ? 'ok' : p.awake.value === 'asleep' ? undefined : 'unknown')

const initials = (name: string) => name.split(/[\s/·-]+/).filter(Boolean).slice(0, 2).map(w => [...w][0]?.toUpperCase() ?? '').join('') || '?'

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

function PersonRow({ p, who, indent, onOpen }: { p: Person; who: string; indent: boolean; onOpen?: () => void }) {
  return (
    <LiveRow
      title={p.name} sub={doingOf(p)} face={initials(p.name)} tone={toneOfPerson(p)}
      trailing={p.asksWaiting.length || undefined} trailingTone={p.asksWaiting.length ? 'warn' : undefined}
      aria-description={p.asksWaiting.length ? `${p.asksWaiting.length} asks waiting for this person` : undefined}
      selected={who === p.seat}
      style={indent && p.depth > 0 ? { marginInlineStart: Math.min(p.depth, 3) * 14 } : undefined}
      onClick={() => { go(crewHref(p.seat)); onOpen?.() }}
    />
  )
}

export function CrewSidebar({ hash, onOpen }: { hash: string; onOpen?: () => void }) {
  const crew = useCrew()
  const who = whoFromHash(hash) ?? EVERYONE
  const [shut, setShut] = useState<Record<string, boolean>>({})
  const [find, setFind] = useState('')
  if (crew.wf.isError) return <p className="live-empty">The crew could not be read.</p>
  if (!crew.wf.data) return <p className="live-empty">Reading…</p>
  const needle = find.trim().toLowerCase()
  const hit = (p: Person) => !needle || [p.name, p.seat, doingOf(p) ?? '', p.domainName].some(x => x.toLowerCase().includes(needle))
  const depts = crew.depts.filter(d => d.id !== 'owner')
    .map(d => ({ ...d, people: d.people.filter(hit) })).filter(d => d.people.length > 0)
    .sort((a, b) => Number(b.awake > 0) - Number(a.awake > 0))
  const asking = askingYou(crew.depts)
  const section = (key: string, title: string, count: number | undefined, startShut: boolean, rows: ReactNode) => (
    <FrameSection key={key} title={title} count={count} open={!(shut[key] ?? startShut)} onOpenChange={open => setShut(s => ({ ...s, [key]: !open }))}>
      {rows}
    </FrameSection>
  )
  return (
    <nav aria-label="Crew" className="live-crew-nav">
      <input type="search" className="live-crew-find" aria-label="Search people and work" placeholder="Search people and work" value={find} onChange={e => setFind(e.target.value)} />
      <LiveRow title="Everyone" sub={`${crew.people.filter(p => p.domainId !== 'owner').length} people · ${depts.length} departments`} selected={who === EVERYONE} onClick={() => { go(crewHref(null)); onOpen?.() }} />
      {asking.length > 0 ? section('asking', 'Asking you', asking.length, false, asking.map(p => <PersonRow key={p.seat} p={p} who={who} indent={false} onOpen={onOpen} />)) : null}
      {depts.map(d => section(`dept:${d.id}`, d.name, undefined, d.awake === 0 && !needle,
        <>
          <p className="live-dept-count">{d.awake} awake of {d.people.length}</p>
          {d.people.map(p => <PersonRow key={p.seat} p={p} who={who} indent onOpen={onOpen} />)}
        </>,
      ))}
      {needle && depts.length === 0 ? <p className="live-empty">Nobody matches.</p> : null}
      {crew.lettersUnread ? <p className="live-empty">Letters not read: who asked you is not known.</p> : null}
    </nav>
  )
}

const MENU = { plan: '#work?section=plan', work: '#work?section=delivery', now: '#command', laws: '#command?section=laws', audit: '#command?section=audit' }

/** A section of the right rail that folds and unfolds on its title. */
function AroundSection({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return <FrameSection title={title} open={open} onOpenChange={setOpen}>{children}</FrameSection>
}

/** The right rail on Crew: from the chosen person, one step along the web to what touches them. */
export function CrewAround({ hash, onClose }: { hash: string; onClose: () => void }) {
  const crew = useCrew()
  const who = whoFromHash(hash)
  const p = who ? crew.people.find(x => x.seat === who) : undefined
  if (!p) return null
  const row = (key: string, title: string, sub: string | undefined, href?: string, tone?: FrameTone) => (
    <LiveRow key={key} title={title} sub={sub} tone={tone} onClick={href ? () => go(href) : undefined} />
  )
  const asksOut = p.asksOut.length, asksIn = p.asksWaiting.length
  const waits = p.waits_owner
  return (
    <FrameSidebar
      side="right" width={300} className="live-around" aria-label={`Around ${p.name}`}
      header={<><b className="live-around-title">{p.name}</b><RoundButton label="Close" onClick={onClose}><X aria-hidden /></RoundButton></>}
    >
      <AroundSection title="On it now">
        {row('report', 'Its own report', p.status ? `${p.status.doing} · ${p.status.percent}%` : 'Not reported', crewHref(p.seat), toneOfPerson(p))}
        {row('job', 'Job on the ledger', p.doing?.title ?? 'None', p.doing ? MENU.plan : undefined)}
      </AroundSection>
      <AroundSection title="Letters">
        {row('out', 'Asks waiting for an answer', `${asksOut} sent by this person`, crewHref(p.seat))}
        {row('in', 'Asks not answered yet', `${asksIn} sent to this person`, crewHref(p.seat))}
      </AroundSection>
      <AroundSection title="Along the web">
        {row('cards', 'Cards waiting on you', waits ? `${waits.cards} cards, ${waits.questions} questions · Now` : 'Not measured · Now', MENU.now)}
        {row('commits', 'Recent commits and releases', 'Not measured · Work', MENU.work)}
        {row('laws', 'Laws that stopped this person', 'Not measured · Laws', MENU.laws)}
        {row('findings', 'Findings about this person', 'Not measured · Audit', MENU.audit)}
      </AroundSection>
    </FrameSidebar>
  )
}
