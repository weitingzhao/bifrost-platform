import type { ReactNode } from 'react'
import { BLOCK_GOAL, UI_PRESETS, type BandKind } from './blockRegistry'
import { type BriefSpec, briefHash } from './briefSpec'
import { type CardSummary, type FlowLane, fracText, gradeOf, shareText } from './cards/cardTypes'
import './bands.css'

/*
 * A preset drawn by the kind of question (Now, Health, Build, Debt), a band a kind, each in its own shape: what is
 * going on as a flow, how well it runs as shares, what is being built as steps, what is owed as a list. Colour says
 * good or bad only. Every number is a card's own; this file only lays them out.
 */

export type Band = { kind: BandKind; title: string; span: string; cards: CardSummary[] }

/** The bands of the page's preset with its cards; null when the preset has none. */
export function bandsOf(spec: Pick<BriefSpec, 'preset' | 'page'>, cards: readonly CardSummary[]): Band[] | null {
  if (!spec.preset || spec.page) return null
  const out = (UI_PRESETS.find(p => p.id === spec.preset)?.groups ?? []).flatMap(g => (g.kind ? [{ kind: g.kind, title: g.title, span: g.span ?? '', cards: g.blocks.flatMap(id => cards.filter(c => c.id === id)) }] : []))
  return out.length ? out : null
}

const ICON: Record<BandKind, ReactNode> = {
  now: <><circle cx="9" cy="9" r="2.2" fill="currentColor" /><path d="M4.5 4.5a6.4 6.4 0 0 0 0 9M13.5 4.5a6.4 6.4 0 0 1 0 9" /></>,
  health: <path d="M1.5 9h4l2-5 3.5 10 2-5h3.500" />,
  build: <path d="M2.5 11h4v4.500h-4zM7 6.500h4V15.500H7zM11.500 2.500h4v13h-4z" />,
  debt: <path d="M3 4.500h12M3 9h8M3 13.500h4" />,
}
const Icon = ({ kind }: { kind: BandKind }) => <svg className="band-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">{ICON[kind]}</svg>

const unread = (c: CardSummary) => c.reading != null || c.state === 'unmeasured'
/** The flow of a band's cards, and the names of its cards that were not read. */
const lanesOf = (b: Band): FlowLane[] => b.cards.flatMap(c => c.flow ?? [])
const listOf = (b: Band) => b.cards.flatMap(c => (c.table?.rows ?? []).filter(r => !r.group))
/** A round's items by state: the board's own counts, done first. */
const ORDER = ['done', 'doing', 'waiting', 'idle', 'you', 'todo']
const stepsOf = (c: CardSummary) => [...(c.legend ?? [])].sort((x, y) => ORDER.indexOf(x.key) - ORDER.indexOf(y.key))

/** The band in a few words, for its tab. */
function brief(b: Band): string {
  if (b.cards.some(c => c.reading)) return 'reading'
  if (b.cards.length && b.cards.every(unread)) return 'not read'
  if (b.kind === 'now') return lanesOf(b).filter(l => l.rows.length).map(l => `${l.rows.length} ${l.label.split(' ')[0]!.toLowerCase()}`).join(' · ') || 'nothing going on'
  if (b.kind === 'health') { const g = b.cards.filter(c => c.gauge); return `${g.filter(c => c.gauge!.good === c.gauge!.of).length} / ${b.cards.length} at goal` }
  if (b.kind === 'build') return b.cards.map(c => (c.legend ? `${c.main.value} ${c.main.unit}` : 'no round')).join(' · ')
  const n = listOf(b).length
  return n ? `${n} left` : 'none left'
}

/** The bands as tabs under the page's goal: one picked shows it alone, and the address says which. */
export function BandTabs({ bands, spec }: { bands: Band[]; spec: BriefSpec }) {
  const to = (k: BandKind | null) => briefHash({ ...spec, band: k })
  return (
    <nav className="band-tabs" aria-label="Parts of the page">
      <a href={to(null)} {...(spec.band ? {} : { 'aria-current': 'true' as const })}><b>All</b></a>
      {bands.map(b => <a key={b.kind} href={to(b.kind)} {...(spec.band === b.kind ? { 'aria-current': 'true' as const } : {})}><Icon kind={b.kind} /><span><b>{b.title}</b><em>{brief(b)}</em></span></a>)}
    </nav>
  )
}

export function BandsView({ bands }: { bands: Band[] }) {
  return (
    <div className="bands" data-testid="bands">
      {bands.map(b => (
        <section key={b.kind} className="band" data-kind={b.kind} aria-labelledby={`band-${b.kind}`}>
          <div className="band-rail"><h2 id={`band-${b.kind}`}><Icon kind={b.kind} />{b.title}</h2>{b.span ? <span className="band-span">{b.span}</span> : null}</div>
          <div className="band-body">{FACE[b.kind](b)}</div>
        </section>
      ))}
    </div>
  )
}

const notRead = (c: CardSummary) => <p key={c.id} className="band-none"><a href={c.href}>{c.name}</a>: {c.reading ? 'reading' : c.say}</p>

/** What a Now card could not read, the sources that gave one reason together. */
function missing(c: CardSummary) {
  if (!c.notMeasured?.length) return unread(c) ? notRead(c) : null
  const by = new Map<string, string[]>()
  for (const t of c.notMeasured) { const i = t.indexOf(': '); const why = i < 0 ? '' : t.slice(i + 2); by.set(why, [...(by.get(why) ?? []), i < 0 ? t : t.slice(0, i)]) }
  return [...by].map(([why, xs]) => <p key={c.id + why} className="band-none"><b>Not read</b> {xs.join(', ')}{why ? `: ${why}` : ''}</p>)
}

/** Now: the steps side by side, the waits in each, and the band's other cards as one line each. Nothing here is a
 *  share: a moment has no goal. */
function now(b: Band) {
  const lanes = lanesOf(b)
  return (
    <div className="band-card">
      {lanes.length ? (
        <div className="band-flow">
          {lanes.map(l => (
            <div key={l.label} className="band-lane" {...(l.live ? { 'data-live': '' } : {})} {...(l.bad ? { 'data-bad': '' } : {})}>
              <h3><b {...(l.bad && l.rows.length ? { 'data-tone': 'you' } : {})}>{l.rows.length}</b>{l.label}</h3>
              <ul>{l.rows.map(r => <li key={r.id} title={r.title}><span>{r.text}</span><em>{r.aside}</em></li>)}</ul>
            </div>
          ))}
        </div>
      ) : null}
      {b.cards.map(missing)}
      <p className="band-also">{b.cards.filter(c => c.flow?.some(l => l.live) && c.main.aside).map(c => <span key={c.id}>{c.main.aside}</span>)}{b.cards.filter(c => !c.flow && !unread(c)).map(c => <a key={c.id} href={c.href}>{c.main.unit ? <><b {...(c.main.tone === 'you' ? { 'data-tone': 'you' } : {})}>{c.main.value}</b> {c.main.unit}{c.main.aside ? `, ${c.main.aside}` : ''}</> : c.say}</a>)}</p>
    </div>
  )
}

/** Health: each card's share, then good over all, a bar and the goal it is measured against. */
function health(b: Band) {
  return (
    <div className="band-two">
      {b.cards.map(c => (
        <a key={c.id} className="band-card" href={c.href}>
          <span className="band-name">{c.name}</span>
          {c.gauge && !unread(c) ? <>
            <span className="band-share" data-tone={gradeOf(c.gauge).key} title={`${c.gauge.good} of ${c.gauge.of} ${c.gauge.what}`}><b>{shareText(c.gauge)}</b><span>{fracText(c.gauge)}</span></span>
            <span className="band-bar" data-tone={gradeOf(c.gauge).key}><i style={{ width: `${c.gauge.of ? (c.gauge.good / c.gauge.of) * 100 : 0}%` }} /></span>
          </> : <span className="band-share"><b data-none="">{c.reading ? 'reading' : '–'}</b><span>{c.reading ? '' : c.say}</span></span>}
          <span className="band-goal">{BLOCK_GOAL.get(c.id) ?? 'No goal set'}</span>
        </a>
      ))}
    </div>
  )
}

/** Build: the round's items as steps, the ones being done named. */
function build(b: Band) {
  return <>{b.cards.map(c => {
    if (unread(c)) return <div key={c.id} className="band-card">{notRead(c)}</div>
    if (!c.legend) return <a key={c.id} className="band-card" href={c.href}><span className="band-count"><b>No round</b></span><span className="band-goal">The whole line: {c.say}</span></a>
    const steps = stepsOf(c)
    const doing = c.table?.rows.find(r => r.under == null && !r.group)
    return (
      <a key={c.id} className="band-card" href={c.href}>
        <span className="band-count"><b>{c.main.value}</b>{c.main.unit}</span>
        <span className="band-steps" role="img" aria-label={steps.map(s => `${s.label}: ${s.value}`).join(', ')}>{steps.flatMap(s => Array.from({ length: s.value }, (_, i) => <i key={`${s.key}-${i}`} data-step={s.key} title={s.label} />))}</span>
        <span className="band-goal">{doing ? doing.cells.map(x => x.text).filter(Boolean).slice(0, 2).join(' · ') : c.say}</span>
      </a>
    )
  })}</>
}

/** Debt: what is left, the oldest first. */
function debt(b: Band) {
  return <>{b.cards.map(c => {
    if (unread(c)) return notRead(c)
    const rows = (c.table?.rows ?? []).filter(r => !r.group)
    return (
      <div key={c.id} className="band-list">
        <a href={c.href} className="band-count"><b {...(rows.length ? {} : { 'data-tone': 'done' })}>{rows.length}</b>{c.name.toLowerCase()} · goal: {BLOCK_GOAL.get(c.id) ?? 'none set'}</a>
        <ul>{rows.map(r => <li key={r.id} title={r.cells[0]?.title}><span>{r.cells[0]?.text}</span><em>{r.cells.at(-1)?.text}</em></li>)}</ul>
      </div>
    )
  })}</>
}

const FACE: Record<BandKind, (b: Band) => ReactNode> = { now, health, build, debt }
