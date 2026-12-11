import { type ReactNode, useEffect } from 'react'
import { UI_BLOCKS } from './blockRegistry'
import { CARD_STATE_WORD, type CardState } from './cards/cardTypes'
import { headTime } from './BriefHead'
import { type FullRow, type ItemsFull as ItemsFullValue, reachText } from './itemsFull'
import { ITEM_STATES, type PlanCardId } from './planCards'
import type { ItemReach } from './deliveryStages'
import { PushGroups } from './PlanDrawing'

/*
 * A plan block's full form: one head for every block (the way back to the plan, its name and scope, summary / full /
 * text, what it answers, whose numbers from which reads, when worked out and how often, in what order), then its rows.
 * plan-items draws its rows here; the other blocks are the plan drawing's sections under the same head.
 */

/** A read's path as a short word (the ledger, letters, commits, the map). */
function readWord(path: string): string {
  if (/ledger/.test(path)) return 'ledger'
  if (/lineage/.test(path)) return 'commits'
  if (/tasks|letters|mail/.test(path)) return 'letters'
  if (/workforce|seats/.test(path)) return 'map'
  if (/debt/.test(path)) return 'debt register'
  if (/notes/.test(path)) return "the line's note"
  return path.replace(/^\/api\/v1\//, '').split('/')[0] ?? path
}

export function FullHead({ id, name, scope, at, every, order, back, summary, text, pills }: {
  id: PlanCardId | PlanCardId[]
  name?: string
  scope: string
  at: number
  every: string
  order: string
  back: string
  summary: string
  text: string
  pills?: ReactNode
}) {
  const ids = Array.isArray(id) ? id : [id]
  const reg = ids.map(i => UI_BLOCKS.find(b => b.id === i)).filter(b => b != null)
  const title = name ?? reg.map(b => b.name).join(' · ')
  const reads = [...new Set(reg.flatMap(b => b.summary?.reads ?? b.reads ?? []).map(readWord))]
  const source = reg.some(b => b.id === 'plan-note') ? 'the line' : 'system'
  return (
    <header className="full-head" data-testid="full-head">
      <div className="full-head-top">
        <a className="full-back" href={back} title="Back to the Board, the same scope">← Board</a>
        <h2>{title}</h2>
        <span className="full-scope">{scope}</span>
        {pills}
        <nav className="full-faces" aria-label="Form">
          <a href={summary}>summary</a>
          <a aria-current="page">full</a>
          <a href={text}>text</a>
        </nav>
      </div>
      {reg.length === 1 ? <p className="full-answers">{reg[0]!.answers}</p> : null}
      {/* The Ask row, as on the brief head (10-cockpit/I39): how each block here is asked for, from the registry. */}
      {reg.some(b => b.ask.length) ? (
        <p className="brief-asks" data-testid="full-asks">
          <span className="brief-asks-h">Ask</span>
          {reg.filter(b => b.ask.length).map(b => <span key={b.id} className="brief-ask" data-ask={b.id}>{reg.length > 1 ? <b>{b.name}</b> : null}{b.ask.join(' · ')}</span>)}
        </p>
      ) : null}
      <p className="full-meta">
        <span>{source} · {reads.join(', ')}</span>
        <span>computed {headTime(at)} · every {every}</span>
        <span>{order}</span>
      </p>
    </header>
  )
}

function Reach({ r }: { r: ItemReach | null }) {
  const cell = (label: string, x: [number, number] | null) => {
    const fill = x == null ? 'none' : x[0] >= x[1] ? 'all' : x[0] > 0 ? 'some' : 'zero'
    return <i data-fill={fill} title={x ? `${label}: ${x[0]} of ${x[1]} commits` : `${label}: not judged`} />
  }
  if (!r) return <span className="full-reach" title="no commit names it yet"><span className="full-reach-cells"><i data-fill="none" /><i data-fill="none" /><i data-fill="none" /></span><span className="full-reach-n">–</span></span>
  const end = r.prod ?? r.main
  return (
    <span className="full-reach" title={reachText(r)}>
      <span className="full-reach-cells">{cell('main', r.main)}{cell('STG', r.stg)}{cell('PROD', r.prod)}</span>
      <span className="full-reach-n">{end[0]}/{end[1]}</span>
    </span>
  )
}

/** The items' full form: the state chips (each a group, all), then each group and its rows. */
/** What the old page's item tables said about a row and the row itself does not: opened under it. */
function RowMore({ m }: { m: FullRow['more'] }) {
  const parts: [string, string, string | null][] = [
    ['Work key', m.work.length ? m.work.join(', ') : 'none: no commit can say it moved', null],
    ['Stuck at', m.stuck ?? 'nothing waiting to release', m.stuckTitle],
    ['Next', m.next ?? 'the ledger names no wait', null],
    ['Due', m.due ? `${m.due}${m.overdue ? ' (past)' : ''}` : 'none', null],
    ['Changed', m.changed ?? '–', m.changedTitle],
  ]
  return (
    <details className="full-more">
      <summary>more</summary>
      <dl>{parts.map(([k, v, t]) => <div key={k}><dt>{k}</dt><dd title={t ?? undefined}>{v}</dd></div>)}</dl>
    </details>
  )
}

export function ItemsFull({ f, head, groupHref, row }: { f: ItemsFullValue; head: ReactNode; groupHref: (k: CardState | null) => string; row?: string | null }) {
  // row=: a card's chip opened this form on one item; its row is brought into view and marked (design review 12-06 B3).
  useEffect(() => {
    if (!row) return
    document.querySelector(`[data-item-row="${CSS.escape(row)}"]`)?.scrollIntoView({ block: 'center' })
  }, [row])
  return (
    <section className="full-form items-full" id="brief-plan-items" data-testid="items-full">
      {head}
      <nav className="full-chips" aria-label="Groups">
        {ITEM_STATES.map(k => (
          <a key={k} href={groupHref(k)} data-s={k} {...(f.group === k ? { 'aria-current': 'page' as const } : {})}><i />{CARD_STATE_WORD[k]} {f.counts[k]}</a>
        ))}
        <a href={groupHref(null)} {...(f.group == null ? { 'aria-current': 'page' as const } : {})}>all {f.total}</a>
      </nav>
      {f.groups.map(g => (
        <div key={g.anchor ?? g.key} className="full-group" data-s={g.mixed ? undefined : g.key} id={`items-${g.anchor ?? g.key}`}>
          <h3>{g.mixed ? null : <i />}{g.label} <b>{g.count}</b> <span>{g.say}</span></h3>
          {g.key === 'idle' && f.push?.groups.length ? <div className="full-acts" data-testid="full-acts"><PushGroups p={f.push} compact /></div> : null}
          {g.rows.length ? (
            <ul>
              {g.rows.map(r => (
                <li key={`${r.id}-${r.other ?? ''}`} data-item-row={r.id} {...(row && row === r.id ? { 'data-current': '' } : {})}>
                  <span className="full-row-what">
                    {r.title} <code>{r.id}</code>
                    {r.other ? <span className="full-tag">{r.other}'s item</span> : null}
                    {r.fromRound ? <span className="full-tag">↩ {r.fromRound}</span> : null}
                    {r.standards.length ? <span className="full-std">→ {r.standards.join(', ')}</span> : null}
                  </span>
                  <span className="full-row-who">{r.who ?? 'nobody named'}</span>
                  <Reach r={r.reach} />
                  <span className="full-row-sign">{r.sign || '–'}</span>
                  {r.more.due ? <span className="full-due" data-late={r.more.overdue ? '' : undefined} title={r.more.overdue ? 'past due' : 'due'}>due {r.more.due}</span> : null}
                  <RowMore m={r.more} />
                </li>
              ))}
            </ul>
          ) : <p className="full-none">none</p>}
          {g.unlisted ? <p className="full-none">+ {g.unlisted}</p> : null}
        </div>
      ))}
    </section>
  )
}
