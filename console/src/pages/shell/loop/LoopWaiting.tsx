import { useState, type CSSProperties } from 'react'
import { Button, PageAnswer, SegmentControl, ViewState } from '@bifrost/ui'
import { type WaitTone } from '@/pages/shell/needs-you/needsYouModel'
import { ago } from '@/pages/shell/owner/ownerModel'
import { isSignedOut } from '@/pages/shell/ci/ciStatusWords'
import { askToSignIn } from '@/lib/shell/signIn'
import { shellNavEntry } from '@/lib/shell/consoleRoutes'
import { HEALTH_LAMP, LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'
import { cn } from '@/lib/cn'
import { WhatTip } from './WhatTip'
import type { OwnerConsoleData } from '@/pages/shell/owner/useOwnerConsole'
import {
  COUNT_COLOR, SEGMENT_TITLE, SEGMENT_WHAT, WAIT_WORD, decidedRows, groupTone, groupWaiting, loopWaitingRows, overviewAnswer,
  type DecidedRow, type WaitingRow, type WaitingSegment, type WaitingTag,
} from './loopWaitingModel'

/*
 * Loop · Overview's queue (layout rules v0): the page's one answer says how much waits and where; under it a button
 * per segment jumps to its card. One flat card per segment of the loop, always there, each with what waits now (or a
 * line that keeps its place) and what he decided recently there, with the way to the whole history.
 */

/** Overview's answer, from the same rows as the cards below. Signed out, its one action is Sign in. */
export function OverviewAnswer({ data }: { data: OwnerConsoleData }) {
  const a = overviewAnswer(loopWaitingRows(data), data.needsYou.count, data.alertsError, data.needsYou.now)
  const count = data.needsYou.count
  const signedOut = count.state === 'unknown' && isSignedOut(count.reason)
  return <PageAnswer
    answer={a.loading ? undefined : a.answer}
    status={a.status}
    view={a.loading ? 'loading' : undefined}
    source={shellNavEntry('command').question}
    causes={a.causes}
    maxCauses={Math.max(3, a.causes.length)}
    actions={signedOut ? [{ label: 'Sign in', onClick: askToSignIn, primary: true }] : undefined}
  />
}

/** Tags only describe: plain text, never shaped like something to press. Colour is for severity only, so the
 *  owner's classes stand out by weight. */
const TAG_TONE: Record<WaitingTag['tone'], string> = {
  owner: 'font-semibold text-foreground',
  level: 'text-muted-foreground',
  env: 'font-semibold text-foreground',
  how: 'text-muted-foreground',
  muted: 'italic text-muted-foreground',
}

/** The one thing to press: a filled button with its verb. */
const BUTTON = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-[var(--control-radius)] bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--primary-foreground)] no-underline shadow-sm hover:opacity-90'

/** known false: the lists may be short, so an empty one is a dash, never 0 (nothing read is not nothing waiting). */
function CountPill({ n, tone, known }: { n: number; tone: WaitTone; known: boolean }) {
  if (n === 0) return known ? <span className="text-xs text-muted-foreground">0</span> : <span className="text-xs text-muted-foreground" title="Not read">–</span>
  return <span className="inline-flex min-w-6 items-center justify-center rounded-full px-2 text-xs font-bold text-black" style={{ backgroundColor: COUNT_COLOR[tone] }}>{n}</span>
}

function Row({ row, now }: { row: WaitingRow; now: number }) {
  return <li className="flex flex-col gap-2 py-3 first:pt-1 sm:flex-row sm:items-center">
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="font-semibold">{row.title}</span>
      <span className="text-xs">
        {row.tags.map((t, i) => <span key={t.text} title={t.title} className={TAG_TONE[t.tone]}>{i > 0 && <span className="text-muted-foreground"> · </span>}{t.text}</span>)}
        {row.since && <span className="text-muted-foreground">{row.tags.length > 0 ? ' · ' : ''}waiting {ago(row.since, now)}</span>}
      </span>
      {row.note && <span className="truncate text-xs text-muted-foreground">{row.note}</span>}
    </div>
    <a href={row.href} className={BUTTON}>{row.action} →</a>
  </li>
}

/** The strip's reason wraps instead of being cut on a phone: the reason is what the reader needs. */
const WRAP_STRIP = 'flex-wrap [&>span]:whitespace-normal [&>span]:[overflow-wrap:anywhere] [&>:last-child]:ml-auto'

const DECIDED_SHOWN = 3

/** The handled line in a word or two: what he decided and, when it ran, how that went. */
function outcomeOf(line: string): string {
  if (!line) return ''
  if (/failed/i.test(line)) return 'Approved · failed'
  if (/^rejected/i.test(line)) return 'Rejected'
  if (/^you approved/i.test(line)) return 'Approved'
  return line.split(' at ')[0]
}

function Decided({ rows, now, known }: { rows: DecidedRow[]; now: number; known: boolean }) {
  return <div className="flex flex-col gap-1 border-t border-[var(--table-rule)] pt-2">
    <p className="m-0 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
      <span>Decided recently · {known || rows.length > 0 ? rows.length : '–'}</span>
      <a href="#records?tab=closed" className="text-xs font-semibold text-[var(--primary)] underline underline-offset-2">All decided →</a>
    </p>
    {rows.length === 0
      ? <p className="m-0 text-xs text-muted-foreground">{known ? 'Nothing in the last days.' : 'Not read yet'}</p>
      : <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{rows.slice(0, DECIDED_SHOWN).map(r => <li key={r.id}>
          <a href={r.href} className="flex min-h-10 flex-col justify-center gap-0.5 rounded px-1 text-xs text-foreground no-underline hover:bg-secondary">
            <span className="truncate font-semibold">{r.title}</span>
            <span className="text-muted-foreground">{outcomeOf(r.line)}{outcomeOf(r.line) ? ' · ' : ''}{ago(new Date(r.at).toISOString(), now)}</span>
          </a>
        </li>)}</ul>}
  </div>
}

type OpenMode = 'all' | 'one'
const MODE_KEY = 'bifrost.console.waiting.open'

/** All open on a wide screen, one at a time on a phone, unless this device was told otherwise. */
function readMode(): OpenMode {
  try { const v = localStorage.getItem(MODE_KEY); if (v === 'all' || v === 'one') return v } catch { /* not kept */ }
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 768px)').matches ? 'one' : 'all'
}

/**
 * only: one group alone, open, without the summary (Laws · Amendments shows the Laws group).
 * answered: the page's answer above already says what was not read, so the read strips are not drawn twice.
 */
export function LoopWaiting({ data, only, answered = false }: { data: OwnerConsoleData; only?: WaitingSegment; answered?: boolean }) {
  const { needsYou } = data
  const now = needsYou.now
  const rows = loopWaitingRows(data)
  const groups = groupWaiting(rows).filter(g => only == null || g.segment === only)
  const decided = decidedRows(needsYou.recent, data.actionDomains)
  const decidedOf = (segment: WaitingSegment) => decided.filter(d => d.segment === segment)
  const unknown = needsYou.count.state === 'unknown' ? needsYou.count.reason : null
  const known = needsYou.count.state === 'known'
  const [mode, setModeState] = useState<OpenMode>(readMode)
  // All open: the groups folded by hand. One at a time: the one open (the first with something waiting, until chosen).
  const [folded, setFolded] = useState<ReadonlySet<WaitingSegment>>(new Set())
  const [chosen, setChosen] = useState<WaitingSegment | null>(null)
  const firstBusy = groups.find(g => g.rows.length > 0)?.segment ?? groups[0]?.segment ?? null
  // One at a time: the summary's buttons choose the one group shown; nothing else is drawn and nothing scrolls.
  const one = only == null && mode === 'one'
  const current = chosen ?? firstBusy
  const isOpen = (seg: WaitingSegment) => only != null || one || !folded.has(seg)
  const shown = one ? groups.filter(g => g.segment === current) : groups
  const setMode = (m: OpenMode) => { setModeState(m); setFolded(new Set()); try { localStorage.setItem(MODE_KEY, m) } catch { /* not kept */ } }
  const toggle = (seg: WaitingSegment) => {
    setFolded(f => { const n = new Set(f); if (n.has(seg)) n.delete(seg); else n.add(seg); return n })
  }
  const jump = (seg: WaitingSegment) => {
    if (one) { setChosen(seg); return }
    setFolded(f => { const n = new Set(f); n.delete(seg); return n })
    window.setTimeout(() => document.getElementById(`waiting-${seg}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 0)
  }
  return <section {...LAYOUT_V0} aria-label="Waiting on you" className="flex min-w-0 flex-col gap-3">
    {/* The total is the page's answer; here only the way to each group. */}
    {only == null && <div data-waiting-summary className="flex flex-col gap-2">
      {/* One library button per group (flat filled pill), the same in both modes: a press goes to that group; one at a
          time, the group shown is marked in the accent colour (opsWorkspace.css). */}
      <div role="group" aria-label="Groups" className="flex flex-wrap gap-2">
        {groups.map(g => <Button key={g.segment} type="button" variant="secondary" aria-pressed={one ? current === g.segment : undefined} onClick={() => jump(g.segment)}
          className="min-h-10 gap-2 px-4 text-sm font-semibold text-foreground">
          {SEGMENT_TITLE[g.segment]} <CountPill n={g.rows.length} tone={groupTone(g.rows, now)} known={known} />{!one && <span aria-hidden className="text-muted-foreground">↓</span>}
        </Button>)}
      </div>
    </div>}
    {/* Read state as the shared state strip: what was read stays below; amber when lists may be short, red when a read failed. */}
    {!answered && unknown && (isSignedOut(unknown)
      ? <ViewState kind="stale" layout="strip" className={WRAP_STRIP} title="Sign in to read everything" detail={`These lists may be short: ${unknown}`} actionLabel="Sign in" onAction={askToSignIn} />
      : <ViewState kind="stale" layout="strip" className={WRAP_STRIP} title="Not everything could be read" detail={`These lists may be short: ${unknown}`} />)}
    {!answered && data.alertsError && <ViewState kind="failed" layout="strip" title="What needs your hands could not be read" detail={data.alertsError} />}
    {only == null && <div className="flex items-center justify-end gap-2">
      <span className="text-xs text-muted-foreground">Show</span>
      <SegmentControl size="md" ariaLabel="How the groups open" value={mode} onChange={m => setMode(m as OpenMode)} className="[&>button]:min-h-10"
        options={[{ value: 'all', label: 'All open' }, { value: 'one', label: 'One at a time' }]} />
    </div>}
    <div className={only == null && !one ? 'grid grid-cols-1 items-start gap-3 xl:grid-cols-2' : 'flex flex-col gap-3'}>
    {shown.map(g => { const word = g.rows.length > 0 ? WAIT_WORD[groupTone(g.rows, now)] : null; return <div key={g.segment} id={`waiting-${g.segment}`} data-waiting-group={g.segment}
      data-waiting-word={word ?? undefined}
      className={cn('v0-panel flex scroll-mt-28 flex-col gap-2 p-3 sm:p-4', word && 'v0-panel--bar')}
      style={word ? ({ '--v0-bar': HEALTH_LAMP[word] } as CSSProperties) : undefined}>
      <h3 className="m-0 flex items-center gap-2">
        {one || only != null
          ? <span className="flex min-h-11 flex-1 items-center gap-2 text-base font-semibold"><span>{SEGMENT_TITLE[g.segment]}</span><CountPill n={g.rows.length} tone={groupTone(g.rows, now)} known={known} /></span>
          : <button type="button" aria-expanded={isOpen(g.segment)} aria-controls={`waiting-${g.segment}-body`} onClick={() => toggle(g.segment)}
              className="flex min-h-11 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-base font-semibold text-foreground">
              <span aria-hidden className="inline-block w-4 text-muted-foreground">{isOpen(g.segment) ? '▾' : '▸'}</span>
              <span>{SEGMENT_TITLE[g.segment]}</span>
              <CountPill n={g.rows.length} tone={groupTone(g.rows, now)} known={known} />
            </button>}
        <WhatTip label={SEGMENT_TITLE[g.segment]}>{SEGMENT_WHAT[g.segment]}</WhatTip>
      </h3>
      {isOpen(g.segment) && <div id={`waiting-${g.segment}-body`} className="flex flex-col gap-2">
        {g.rows.length > 0
          ? <ul className="m-0 flex list-none flex-col divide-y divide-[var(--table-rule)] p-0">{g.rows.map(r => <Row key={r.id} row={r} now={now} />)}</ul>
          : <p className="m-0 flex min-h-11 items-center text-sm text-muted-foreground">{known ? 'Nothing waits here now' : 'Not read yet'}</p>}
        {g.segment !== 'hands' && <Decided rows={decidedOf(g.segment)} now={now} known={known} />}
      </div>}
    </div> })}
    </div>
  </section>
}
