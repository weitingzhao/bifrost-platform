import { type ReactNode, useState } from 'react'
import type { HeadAsk } from './headParts'

/*
 * Every #brief page's head, one line: on the left what the page answers (one block: its name; several: the preset's
 * name or the blocks named) and the range to choose (goal and round pills, CI's days); on the right how fresh the
 * numbers are and whose they are (system or a line's own words, as small tags), and the time window only when a
 * block on the page reads one. Several blocks add their jump links as small tags in the middle. At 390 it folds to two
 * lines: name and range, then the rest. At 1440 it stays under a quarter of a card row (plan-page-story acceptance).
 * Under it, the Ask row: each block on the page and how it is asked for, from the block registry's ask (ZONE-2 s2,
 * 10-cockpit/I39), so the questions a page answers are read off the registry and never written into the page.
 */

export type HeadTag = { label: string; line?: boolean; title: string }
export type HeadJump = { id: string; label: string; note?: boolean }

const AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
const DAY_AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** A time the head says: the hour alone today, with the day otherwise. */
export function headTime(ms: number, now = Date.now()): string {
  const day = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago' })
  return `${(day(ms) === day(now) ? AT : DAY_AT).format(new Date(ms))} CT`
}

export function BriefHead({ title, scope, jumps, window, read, written, tags, notes, asks }: {
  title: string
  scope?: ReactNode
  jumps?: HeadJump[]
  /** The time window the page's blocks read (days=), said only when one of them reads it. */
  window?: string | null
  /** When the page read the system, and when the ledger was last written (plan pages). */
  read?: number | null
  written?: number | null
  tags?: HeadTag[]
  notes?: ReactNode
  /** The blocks on the page with their registered ask: the Ask row. */
  asks?: HeadAsk[]
}) {
  const [asksOpen, setAsksOpen] = useState(false)
  return (
    <header className="brief-head" data-testid="brief-head">
      <div className="brief-head-left">
        <h1 title={title}>{title}</h1>
        {scope}
      </div>
      {jumps && jumps.length > 1 ? (
        <nav className="brief-contents" aria-label="Blocks on this page" data-testid="brief-contents">
          {jumps.map(j => (
            <button key={j.id} type="button" className="brief-jump" {...(j.note ? { 'data-note': '' } : {})} onClick={() => document.getElementById(j.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{j.label}</button>
          ))}
        </nav>
      ) : null}
      <div className="brief-head-right">
        {window ? <span className="brief-window" title="The time window this page's numbers count">{window}</span> : null}
        {written != null ? <span data-ledger="" title="When the line's ledger was last written">ledger {headTime(written)}</span> : null}
        {read != null ? <span title="When this page read the system">read {headTime(read)}</span> : null}
        {tags?.map(t => <span key={t.label} className="brief-tag" {...(t.line ? { 'data-line': '' } : {})} title={t.title}>{t.label}</span>)}
      </div>
      {asks?.length ? (
        <p className="brief-asks" data-testid="brief-asks" data-open={asksOpen ? '' : undefined} title="How to ask an agent for each block on this page (block registry)">
          <span className="brief-asks-h">Ask</span>
          {/* Narrow, the rows fold to this one line (CI line m_01M97EN5: six rows filled a phone's first screen). */}
          <button type="button" className="brief-asks-more" aria-expanded={asksOpen} onClick={() => setAsksOpen(o => !o)}>{asksOpen ? 'less' : `${asks.length} block${asks.length === 1 ? '' : 's'} ›`}</button>
          {asks.map(a => <span key={a.id} className="brief-ask" data-ask={a.id}><b>{a.name}</b> {a.ask.join(' · ')}</span>)}
        </p>
      ) : null}
      {notes}
    </header>
  )
}
