import type { CSSProperties, ReactNode } from 'react'
import { BLOCK_GOAL, UI_PRESETS, byClass, type BandKind } from './blockRegistry'
import { type BriefSpec, briefHash } from './briefSpec'
import { type CardSummary, type FlowLane, fracText, gradeOf, shareText } from './cards/cardTypes'
import type { Block } from './briefCells'
import { CardMore } from './cards/Cards'
import { KindFace } from './cards/KindFace'
import { KIND_NAME, KindIcon, KindName, KindTexture } from './cards/KindMark'
import './bands.css'

/*
 * A preset drawn by the kind of question (Now, Health, Build, Debt), a band a kind, each in its own shape: what is
 * going on as a flow, how well it runs as shares, what is being built as steps, what is owed as a list. Colour says
 * good or bad only. Every number is a card's own; this file only lays them out.
 */

export type Band = { kind: BandKind; title: string; span: string; cards: CardSummary[] }

/** The page's cards by class; null where the page is not drawn so: no summary, one whose layout is its line's own and
 *  no lead asked, or none of its blocks in a class. */
export function bandsOf(spec: Pick<BriefSpec, 'preset' | 'page'> & { band?: string | null }, cards: readonly CardSummary[]): Band[] | null {
  if (!spec.preset || spec.page) return null
  const p = UI_PRESETS.find(x => x.id === spec.preset)
  if (p?.own_layout && !spec.band) return null
  const out = byClass(cards.map(c => c.id), p).map(g => ({ kind: g.kind, title: KIND_NAME[g.kind], span: '', cards: g.blocks.flatMap(id => cards.filter(c => c.id === id)) }))
  return out.length ? out : null
}

const unread = (c: CardSummary) => c.reading != null || c.state === 'unmeasured'
/** The flow of a band's cards, and the names of its cards that were not read. */
const lanesOf = (b: Band): FlowLane[] => b.cards.flatMap(c => c.flow ?? [])
/** A round's items by state: the board's own counts, done first. */
const ORDER = ['done', 'doing', 'waiting', 'idle', 'you', 'todo']
const stepsOf = (c: CardSummary) => [...(c.legend ?? [])].sort((x, y) => ORDER.indexOf(x.key) - ORDER.indexOf(y.key))

/** A line's plan, on a page that is not its board. */
export const nameOf = (c: CardSummary) => (c.id === 'plan-conclusion' ? 'Plan' : c.name)

/** How many are owed: each thing the block ages, else its rows. */
const owedOf = (c: CardSummary) => (c.face?.kind === 'ageing' ? c.face.rows.length : (c.table?.rows ?? []).filter(r => !r.group).length)

/** A block in two words, for its place in the page's head: its number, then what it counts. */
export function tile(b: Band, c: CardSummary): { value: string; unit: string; tone?: string } {
  if (c.reading) return { value: '–', unit: 'reading' }
  if (unread(c) && !c.flow) return { value: '–', unit: 'not read' }
  if (c.flow) {
    const going = c.flow.filter(l => l.rows.length)
    const n = going.reduce((a, l) => a + l.rows.length, 0)
    return going.every(l => l.bad) ? { value: String(n), unit: going[0]?.rows[0]?.aside ?? '', ...(n ? { tone: 'you' } : {}) } : { value: String(n), unit: going.length === 1 ? going[0]!.label.split(' ')[0]!.toLowerCase() : 'going on' }
  }
  if (b.kind === 'debt') return { value: String(owedOf(c)), unit: 'left' }
  if (b.kind === 'health' && c.gauge) return { value: shareText(c.gauge), unit: fracText(c.gauge), tone: gradeOf(c.gauge).key }
  if (b.kind === 'build' && !c.legend) return { value: 'No round', unit: '' }
  return { value: c.main.value, unit: c.main.unit.length > 12 ? c.main.unit.split(' ')[0]! : c.main.unit, ...(c.main.tone === 'you' ? { tone: 'you' } : {}) }
}

/** The page's blocks under its goal, in their kinds: a block's place shows it alone, its kind's name shows that kind,
 *  All shows every one; the address says which. Every block is one click away, from any other. */
export function BandTabs({ bands, spec }: { bands: Band[]; spec: BriefSpec }) {
  const to = (k: string | null) => briefHash({ ...spec, band: k })
  const on = (k: string) => (spec.band === k ? { 'aria-current': 'true' as const } : {})
  return (
    <nav className="band-tabs" aria-label="Parts of the page">
      <a className="band-all" href={to(null)} {...(spec.band ? {} : { 'aria-current': 'true' as const })}>All</a>
      {bands.map(b => (
        <div key={b.kind} className="band-set" style={{ flexGrow: b.cards.length, '--n': b.cards.length } as CSSProperties}>
          <a className="band-set-h" href={to(b.kind)} {...on(b.kind)}><KindName kind={b.kind} /><KindTexture kind={b.kind} /></a>
          <div className="band-set-blocks">
            {b.cards.map(c => {
              const t = tile(b, c)
              return <a key={c.id} href={to(c.id)} {...on(c.id)} title={`${c.name}: ${c.say}`}><span>{c.id === 'plan-conclusion' ? nameOf(c) : c.tab ?? c.name}</span><span><b {...(t.tone ? { 'data-tone': t.tone } : {})}>{t.value}</b>{t.unit ? <em>{t.unit}</em> : null}</span></a>
            })}
          </div>
        </div>
      ))}
    </nav>
  )
}

/** A block's head in a band: the same mark its card carries alone. */
const BlockHead = ({ kind, c }: { kind: BandKind; c: CardSummary }) => <span className="card-h band-h" data-kind={kind}><KindName kind={kind} /><span className="card-nm">{nameOf(c)}</span><KindTexture kind={kind} /></span>

export function BandsView({ bands }: { bands: Band[] }) {
  return (
    <div className="bands" data-testid="bands">
      {bands.map(b => (
        <section key={b.kind} className="band" data-kind={b.kind} aria-labelledby={`band-${b.kind}`}>
          <div className="band-rail"><h2 id={`band-${b.kind}`}><KindIcon kind={b.kind} />{b.title}</h2>{b.span ? <span className="band-span">{b.span}</span> : null}</div>
          <div className="band-body">{FACE[b.kind](b)}</div>
        </section>
      ))}
    </div>
  )
}

/** One block alone, in its kind's shape and with everything it holds: its face, its charts and rows, then its own table. */
export function BlockAlone({ bands, id, block, whole }: { bands: Band[]; id: string; block: Block | undefined; whole: (b: Block) => ReactNode }) {
  const b = bands.find(x => x.cards.some(c => c.id === id))
  const c = b?.cards.find(x => x.id === id)
  if (!b || !c) return null
  const face = faceOf(b, c)
  // What the kind's shape shows already is not drawn again under it: a build's and a debt's rows are its table's.
  const rest = !face ? c : b.kind === 'health' ? { ...c, exceptions: [] } : null
  return (
    <div className="bands band-alone" data-testid="band-alone">
      <div className="band-body">{!face ? b.kind === 'now' && !c.flow ? moment(c) : FACE[b.kind]({ ...b, cards: [c] }) : (
        <div className="band-card">
          <BlockHead kind={b.kind} c={c} />
          {b.kind === 'now' ? null : <AloneNumber b={b} c={c} />}
          <KindFace face={face} />
          {b.kind === 'now' ? missing(c) : null}
        </div>
      )}</div>
      {c.flow || (b.kind === 'debt' && !face) || unread(c) || !rest ? null : <CardMore c={rest} />}
      {block && block.rows.length && block.columns.length > 2 && face?.kind !== 'stations' && b.kind !== 'debt' && b.kind !== 'build' ? whole(block) : null}
    </div>
  )
}

/** A block's face alone. What stands still in the band's other blocks is on the same board. */
export function faceOf(b: Band, c: CardSummary): CardSummary['face'] {
  if (unread(c) || c.face?.kind !== 'stations') return unread(c) ? undefined : c.face
  const still = b.cards.flatMap(o => (o !== c && o.face?.kind === 'stations' ? o.face.runs.filter(r => r.state === 'stopped') : []))
  return { ...c.face, runs: [...c.face.runs, ...still] }
}

/** The number over a face: a share and what it counts, a plan's, or what is left. */
export function AloneNumber({ b, c }: { b: Band; c: CardSummary }) {
  if (b.kind === 'health' && c.gauge) return <p className="band-share" data-tone={gradeOf(c.gauge).key}><b>{shareText(c.gauge)}</b><span>{fracText(c.gauge)}</span><span className="band-goal">{BLOCK_GOAL.get(c.id)}</span></p>
  if (b.kind === 'build') return <p className="band-count"><b>{c.legend ? c.main.value : 'No round'}</b>{c.legend ? c.main.unit : 'no finish date · '}{c.say}</p>
  return <p className="band-count"><b>{owedOf(c)}</b>left · goal: {BLOCK_GOAL.get(c.id) ?? 'none set'}</p>
}

/** A Now block with no steps, alone: its number and its sentence. */
export const moment = (c: CardSummary) => (
  <div className="band-card">
    <BlockHead kind="now" c={c} />
    {unread(c) ? notRead(c) : <><span className="band-count"><b {...(c.main.tone === 'you' ? { 'data-tone': 'you' } : {})}>{c.main.value}</b>{c.main.unit}{c.main.aside ? `, ${c.main.aside}` : ''}</span><span className="band-goal">{c.say}</span></>}
  </div>
)

const notRead = (c: CardSummary) => <p key={c.id} className="band-none"><a href={c.href}>{c.name}</a>: {c.reading ? 'reading' : c.say}</p>

/** What a Now card could not read, the sources that gave one reason together. */
export function missing(c: CardSummary) {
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
      {b.cards[0] ? <BlockHead kind="now" c={b.cards[0]} /> : null}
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
          <BlockHead kind="health" c={c} />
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
    if (unread(c)) return <div key={c.id} className="band-card"><BlockHead kind="build" c={c} />{notRead(c)}</div>
    if (!c.legend) return <a key={c.id} className="band-card" href={c.href}><BlockHead kind="build" c={c} /><span className="band-count"><b>No round</b></span><span className="band-goal">The whole line: {c.say}</span></a>
    const steps = stepsOf(c)
    const doing = c.table?.rows.find(r => r.under == null && !r.group)
    return (
      <a key={c.id} className="band-card" href={c.href}>
        <BlockHead kind="build" c={c} />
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
    if (unread(c)) return <div key={c.id} className="band-card"><BlockHead kind="debt" c={c} />{notRead(c)}</div>
    const rows = (c.table?.rows ?? []).filter(r => !r.group)
    return (
      <div key={c.id} className="band-card band-list">
        <BlockHead kind="debt" c={c} />
        <a href={c.href} className="band-count"><b {...(rows.length ? {} : { 'data-tone': 'done' })}>{rows.length}</b>left · goal: {BLOCK_GOAL.get(c.id) ?? 'none set'}</a>
        <ul>{rows.map(r => <li key={r.id} title={r.cells[0]?.title}><span>{r.cells[0]?.text}</span><em>{r.cells.at(-1)?.text}</em></li>)}</ul>
      </div>
    )
  })}</>
}

/** A card with nothing of its kind's shape to draw: its number and its sentence. */
export const plainFace = (b: Band) => <>{b.cards.map(c => <div key={c.id} className="band-card"><BlockHead kind={b.kind} c={c} />{unread(c) ? notRead(c) : <><span className="band-count"><b {...(c.main.tone === 'you' ? { 'data-tone': 'you' } : {})}>{c.main.value}</b>{c.main.unit}</span><span className="band-goal">{c.say}</span></>}</div>)}</>
/** Whether the card has what its kind's shape is drawn from. */
export const shaped = (kind: BandKind, c: CardSummary) => (kind === 'now' ? c.flow != null : kind === 'health' ? c.gauge != null : kind === 'build' ? c.legend != null : kind === 'debt' ? c.table != null : false)
export const FACE: Record<BandKind, (b: Band) => ReactNode> = { now, health, build, debt, history: plainFace }
