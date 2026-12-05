import { useMapSearch, useSearchIndex } from './useSearchIndex'
import { byKind, KIND_LABEL, searchHits } from './searchModel'
import { useState } from 'react'
import { WhatTip } from './WhatTip'
import { OwnerIssues } from '@/pages/shell/owner/OwnerIssues'
import { loopMenu, recentPlaces } from '@/lib/shell/loopFrame'
import { useNarrow } from '@/components/layout/consoleLayoutV0Model'

/*
 * The Loop frame's own pages. Overview draws the figure eight: the governance loop on the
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

/** How many items wait on the Owner at each segment of the figure (Results counts platform and runs). */
export type LoopCounts = Partial<Record<string, number>>

export function LoopOverview({ counts, colors }: { counts?: LoopCounts; colors?: Partial<Record<string, string>> }) {
  return <section aria-label="Loop" className="relative flex flex-col gap-2">
    {/* On a phone the figure fills the width and the tip sat on Crew's box: there it takes its own line above the figure. */}
    <div className="flex justify-end sm:absolute sm:right-0 sm:top-0"><WhatTip label="the loop">Left, your loop: laws, plan, audit. Right, the agents&apos; loop. A number is what waits on you there.</WhatTip></div>
    <svg viewBox="20 135 640 230" role="img" aria-label="The two loops as one figure eight" className="w-full max-w-[560px] self-center">
      <path fill="none" stroke="var(--muted-foreground)" strokeWidth="2.5" strokeDasharray="8 10"
        d="M340 250 C410 160 570 140 570 250 C570 360 410 340 340 250 C270 160 110 140 110 250 C110 360 270 340 340 250" />
      {SEGMENTS.map(s => { const n = counts?.[s.menu] ?? 0; return <a key={s.menu} href={loopMenu(s.menu).tabs[0].href} aria-label={`${s.title}: ${s.line}${n ? `, ${n} waiting on you` : ''}`}>
        <rect x={s.x - 82} y={s.y - 32} width="164" height="64" rx="10" fill="var(--card)" stroke={s.side === 'govern' ? 'var(--primary)' : 'var(--muted-foreground)'} strokeWidth="1.5" />
        <text x={s.x} y={s.y - 6} textAnchor="middle" fontSize="22" fontWeight="600" fill="var(--foreground)">{s.title}</text>
        <text x={s.x} y={s.y + 18} textAnchor="middle" fontSize="16" fill="var(--muted-foreground)">{s.line}</text>
        {n > 0 && <g><circle cx={s.x + 78} cy={s.y - 30} r="16" fill={colors?.[s.menu] ?? 'var(--color-warning)'} /><text x={s.x + 78} y={s.y - 24} textAnchor="middle" fontSize="17" fontWeight="700" fill="#000">{n}</text></g>}
      </a> })}
    </svg>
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
  const index = useSearchIndex()
  const map = useMapSearch(text)
  const hits = [...searchHits(index.hits, text), ...map.hits]
  const unread = [...index.unread, ...(map.error ? [`the map (${map.error})`] : [])]
  const recent = recentPlaces()
  const narrow = useNarrow()
  return <section aria-label="Search" className="flex flex-col gap-3">
    <input type="search" autoFocus value={text} onChange={e => setText(e.target.value)} placeholder={narrow ? 'Search pages, laws, domains…' : 'Search pages, laws, issues, domains, tasks, contracts, lines, blocks'}
      className="min-h-11 w-full rounded-[var(--control-radius)] border border-[var(--card-border)] bg-transparent px-3 text-base" />
    <a href="#loop-map" className="flex min-h-11 items-center justify-between rounded-lg border border-[var(--card-border)] px-3 font-semibold text-foreground no-underline">Open the map<span className="text-xs font-normal text-muted-foreground">domains and the paths between them</span></a>
    {text.trim() ? <div className="flex flex-col gap-3">
      {hits.length === 0 && !map.loading && <p className="m-0 text-sm text-muted-foreground">{`No match.${unread.length ? ` Not searched (could not be read): ${unread.join(', ')}.` : ''}`}</p>}
      {map.loading && <p className="m-0 text-sm text-muted-foreground">Searching the map…</p>}
      {byKind(hits).map(([kind, list]) => <div key={kind} className="flex flex-col gap-1">
        <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{KIND_LABEL[kind]}</p>
        {list.map(h => h.href
          ? <a key={`${h.kind}-${h.id}`} href={h.href} className="flex min-h-11 min-w-0 flex-col justify-center rounded-lg px-3 py-1.5 text-foreground no-underline hover:bg-secondary">
            <span className="break-words font-semibold">{h.title}</span>{h.detail ? <span className="line-clamp-2 break-words text-xs text-muted-foreground">{h.detail}</span> : null}</a>
          : <div key={`${h.kind}-${h.id}`} className="flex min-h-11 min-w-0 flex-col justify-center px-3 py-1.5">
            <span className="break-words">{h.title}</span>{h.detail ? <span className="line-clamp-2 break-words text-xs text-muted-foreground">{h.detail}</span> : null}</div>)}
      </div>)}
      {map.total > map.hits.length && <p className="m-0 text-xs text-muted-foreground">{`The map found ${map.total}; showing its first ${map.hits.length}. Add a word to narrow it.`}</p>}
      {map.note && <p className="m-0 text-xs text-muted-foreground">{`The map: ${map.note}`}</p>}
      {hits.length > 0 && unread.length > 0 && <p className="m-0 text-xs text-muted-foreground">{`Not searched (could not be read): ${unread.join(', ')}.`}</p>}
    </div> : <>
      <a href="#command?section=waiting" className="flex min-h-11 items-center rounded-lg border border-[var(--card-border)] px-3 font-semibold text-foreground no-underline">Waiting for you</a>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent on this device</p>
        {recent.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Nothing yet.</p>
          : recent.map(r => <a key={r.href} href={r.href} className="flex min-h-11 items-center rounded-lg px-3 text-foreground no-underline hover:bg-secondary">{r.name}</a>)}
      </div>
    </>}
  </section>
}
