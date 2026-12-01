import { useState } from 'react'
import { OwnerIssues } from '@/pages/shell/owner/OwnerIssues'
import { LOOP_MENU, loopMenu, placeLabel, readRecent, searchTabs } from '@/lib/shell/loopFrame'

/*
 * The Loop frame's own pages (design log 2026-12-01). Overview draws the figure eight: the governance loop on the
 * left (Audit → Laws → Plan), the work loop on the right (Crew → Work → results), crossing where work goes out and
 * results come back. Each segment opens its menu. How long since work last flowed through a segment is not measured
 * yet, and the page says so rather than drawing a light it cannot back.
 */

type Segment = { menu: string; x: number; y: number; side: 'govern' | 'work'; title: string; line: string }

const SEGMENTS: Segment[] = [
  { menu: 'audit', x: 199, y: 175, side: 'govern', title: 'Audit', line: 'Measure, route' },
  { menu: 'laws', x: 110, y: 250, side: 'govern', title: 'Laws', line: 'Set the rules' },
  { menu: 'plan', x: 199, y: 325, side: 'govern', title: 'Plan', line: 'Plan, dispatch' },
  { menu: 'crew', x: 481, y: 175, side: 'work', title: 'Crew', line: 'Take the work' },
  { menu: 'work', x: 570, y: 250, side: 'work', title: 'Work', line: 'Build, release' },
  { menu: 'payload', x: 481, y: 325, side: 'work', title: 'Results', line: 'Payload, platform' },
]

const ROLE: Record<string, string> = { 'take-part': 'You take part', watch: 'You watch', home: '' }

export function LoopOverview() {
  return <section aria-label="Loop" className="flex flex-col gap-4">
    <svg viewBox="20 135 640 230" role="img" aria-label="The two loops as one figure eight" className="w-full max-w-[560px] self-center">
      <path fill="none" stroke="var(--muted-foreground)" strokeWidth="2.5" strokeDasharray="8 10"
        d="M340 250 C410 160 570 140 570 250 C570 360 410 340 340 250 C270 160 110 140 110 250 C110 360 270 340 340 250" />
      {SEGMENTS.map(s => <a key={s.menu} href={loopMenu(s.menu).tabs[0].href} aria-label={`${s.title}: ${s.line}`}>
        <rect x={s.x - 82} y={s.y - 32} width="164" height="64" rx="10" fill="var(--card)" stroke={s.side === 'govern' ? 'var(--primary)' : 'var(--muted-foreground)'} strokeWidth="1.5" />
        <text x={s.x} y={s.y - 6} textAnchor="middle" fontSize="22" fontWeight="600" fill="var(--foreground)">{s.title}</text>
        <text x={s.x} y={s.y + 18} textAnchor="middle" fontSize="16" fill="var(--muted-foreground)">{s.line}</text>
      </a>)}
    </svg>
    <p className="m-0 text-center text-xs text-muted-foreground">Left: the governance loop, where you are. Right: the work loop, run by the agents. Work goes out and results come back where they cross.</p>
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {LOOP_MENU.filter(m => m.group !== 'home').map(m => <li key={m.id}>
        <a href={m.tabs[0].href} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg border border-[var(--card-border)] px-3 py-2 text-foreground no-underline">
          <span className="w-20 font-semibold">{m.label}</span>
          <span className="text-xs text-muted-foreground">{m.segment} · {ROLE[m.group]}</span>
          <span className="ml-auto text-xs text-muted-foreground">Last flow: not measured yet</span>
        </a>
      </li>)}
    </ul>
  </section>
}

const SOON: Record<string, { title: string; what: string }> = {
  amendments: { title: 'Amendments', what: 'Each proposed change to a law: add, change or repeal, with the standard it will be measured by.' },
  dispatch: { title: 'Dispatch', what: 'Each piece of the plan: which line has it, since when, and how far it got.' },
  enforcement: { title: 'Enforcement', what: 'For each law, the gates and cards it became, and how often they stopped or let work through this week.' },
  'done-for-you': { title: 'Handled for you', what: 'What was done without a card, each with how to undo it (shown under Loop · For you for now).' },
  readings: { title: 'Readings', what: 'Each law with its reading, before and after it last changed.' },
  pains: { title: 'Pains', what: 'Each issue the laws were made for, and whether the same complaint came back after.' },
}

export function LoopSoon() {
  const id = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('id') ?? ''
  const page = SOON[id]
  return <section aria-label={page?.title ?? 'Placed, unbuilt'} className="flex flex-col gap-2 rounded-xl border border-dashed border-[var(--card-border)] p-4">
    <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Placed, unbuilt</p>
    <h2 className="m-0 text-lg font-semibold">{page?.title ?? 'This page'}</h2>
    <p className="m-0 text-sm">{page?.what ?? 'Placed in the menu; not built yet.'}</p>
    <p className="m-0 text-sm text-muted-foreground">The place is set; the reading behind it is not built yet.</p>
  </section>
}

export function LoopIssues() {
  return <section aria-label="Issues"><OwnerIssues /></section>
}

export function LoopSearch() {
  const [text, setText] = useState('')
  const found = searchTabs(text)
  const recent = readRecent()
  return <section aria-label="Search" className="flex flex-col gap-3">
    <input type="search" autoFocus value={text} onChange={e => setText(e.target.value)} placeholder="Search the menus (the map comes later)"
      className="min-h-11 w-full rounded-[var(--control-radius)] border border-[var(--card-border)] bg-transparent px-3 text-base" />
    {text.trim() ? <div className="flex flex-col gap-1">
      {found.length === 0 && <p className="m-0 text-sm text-muted-foreground">No menu matches. Searching the map (domains, laws, plan items, cards, Change-Ids) is not built yet.</p>}
      {found.map(({ menu, tab }) => <a key={tab.href} href={tab.href} className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-foreground no-underline hover:bg-secondary">
        <span className="font-semibold">{menu.label} · {tab.label}</span><span className="ml-auto text-xs text-muted-foreground">{menu.segment}</span></a>)}
    </div> : <>
      <a href="#command?section=waiting" className="flex min-h-11 items-center rounded-lg border border-[var(--card-border)] px-3 font-semibold text-foreground no-underline">Waiting for you</a>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent on this device</p>
        {recent.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Nothing yet.</p>
          : recent.map(h => <a key={h} href={h} className="flex min-h-11 items-center rounded-lg px-3 text-foreground no-underline hover:bg-secondary">{placeLabel(h)}</a>)}
      </div>
      <p className="m-0 text-xs text-muted-foreground">Pinned places come later.</p>
    </>}
  </section>
}
