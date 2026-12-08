import type { PlanWaits } from './waitGraph'
import { NoteComposer } from '@bifrost/ui/communication'
import { postOwnerNote } from '@/api/agentMessages'
import { PlatformAuthContext } from '@/hooks/platformAuthContext'
import { IDLE_KINDS, IDLE_LABEL, threadLead } from './teamIdle'
import { type HandedOut, HANDOFF_WINDOW, costTotal } from './handedOut'
import { Fragment, createContext, useContext, useState } from 'react'
import { Activity, AgentNote, DayBars, DeliveryRhythm, RoundTrack, StageBars, GoalRows as PlanGoalRows, MetricGrid, MetricTile, PlanChip, PlanRow, PlanRows, Section as SectionCard, SectionPage, SegmentBar, type PlanState, type Segment } from '@bifrost/ui'
import { FLOW_WORD, RECENT_HOURS } from './liveActivity'
import { type PlanRhythm, type PlanStages, clockText, clockTicks } from './deliveryStages'
import type { PlanRounds } from './planRounds'
import type { NotMoving } from './notMoving'
import type { Block } from './briefCells'
import { NoteView } from './BriefNoteView'
import { noteLines } from './briefNotes'
import { PLAN_SECTIONS, SECTION_INFO, type PlanSectionId } from './planView'
import { EFFECT_WORDS, OBSERVE_RULE, effectOf } from './closeWords'
import { briefHash } from './briefSpec'
import type { LinePlanView, LinesPlanView, PlanAsk, PlanBar, PlanDay, PlanDeps, PlanGoalRow, PlanItem, PlanMeasure, PlanView } from './planView'
import { defineBlocks } from './blockRegistry'
import { Chart } from './cards/Cards'

/** The registered blocks this module draws (console/ui-blocks.json). Its other sections (now, push, tiles, stages,
 *  in-progress, recent, not-started, done) are drawn as the full forms of the cards' blocks (planCards FULL_FORM). */
defineBlocks('plan-rounds', 'plan-goal', 'plan-happening', 'plan-idle', 'plan-rhythm', 'plan-needs-you', 'plan-candidates', 'plan-verifying', 'plan-handed-out', 'plan-debt', 'plan-decisions', 'plan-changed')

/*
 * The plan blocks drawn for a person, in the progress-page standard's sections (v1, 2026-12-04): the same sections in
 * the same order for every line, one with nothing in it still titled and saying none or not measured. The numbers are
 * the block's (the system's); the line's own words are marked. This file lays them out and divides only to size a bar.
 */

// The ledger's states in the five plan words of @bifrost/ui (SEG_LABEL says the same in words).
const SEG_STATE: Record<string, PlanState> = { ok: 'done', pending: 'progress', boundary: 'waiting', warn: 'overdue', unknown: 'idle' }
const segmentsOf = (bar: PlanBar): Segment[] => bar.segs.map(s => ({ state: SEG_STATE[s.state] ?? 'idle', value: s.count }))
const ITEM_STATE: Record<string, PlanState> = { done: 'done', 'in progress': 'progress', waiting: 'waiting', overdue: 'overdue', 'not started': 'idle' }

function Bar({ bar, compact = false }: { bar: PlanBar; compact?: boolean }) {
  return <SegmentBar className="plan-bar" segments={segmentsOf(bar)} size={compact ? 'mini' : 'md'} legend={!compact} />
}

function Tile({ label, value, of, tone }: { label: string; value: string; of?: string; tone?: 'down' | 'up' }) {
  return (
    <div className="plan-tile" {...(tone ? { 'data-tone': tone } : {})}>
      <span className="plan-tile-num">{value}</span>
      <span className="plan-tile-label">{label}{of ? <span className="plan-aside"> · {of}</span> : null}</span>
    </div>
  )
}

/** Where the sections are drawn: the line's address (for "only this section"), whether each section is its own card
 *  (an address that names sections) or sits on the whole page's cards, and whether one section is shown alone. */
const Frame = createContext<{ base: string | null; card: boolean; alone: boolean }>({ base: null, card: false, alone: false })

/** The parts of Now a full form asks for (plan-unanswered, plan-closing, plan-note each its own); null: all of Now. */
export type NowPartId = 'unanswered' | 'closing' | 'note'
export const NowOnly = createContext<ReadonlySet<NowPartId> | null>(null)

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** A section of the standard: its name, its count after it, and a link to it alone. The wrapper carries the section's
 *  id so notes placed after a section stay its next sibling. */
function Section({ name, count, children, id }: { id?: PlanSectionId | 'deps'; name: string; count?: string | number; children: React.ReactNode }) {
  const f = useContext(Frame)
  const own = id != null && id !== 'deps' ? id : null
  const aloneHref = f.base && own && !f.alone ? `${f.base}&part=${own}` : null
  return (
    <div className="plan-section" data-plan-section={id}>
      <SectionCard id={`plan-${id ?? slug(name)}`} title={name} bare={!f.card} {...(count != null ? { meta: String(count) } : {})} {...(aloneHref ? { aloneHref } : {})}>
        {children}
      </SectionCard>
    </div>
  )
}

const None = ({ text = 'none' }: { text?: string }) => <p className="plan-none">{text}</p>

/** Counts by day from the ledger. The week in the header shows commits only; the section shows all three, each on
 *  its own row and scale over one line of dates (they count different things). */
function Days({ changed, compact = false }: { changed: { days: PlanDay[]; note: string }; compact?: boolean }) {
  // The why is in the block's notes under the drawing; here only that it is missing.
  if (!changed.days.length) return <None text="not measured (why below)" />
  const days = changed.days.map(d => ({
    key: d.day,
    label: d.day.slice(5),
    title: `${d.day}: ${d.commits} commits reached PROD · ${d.done} items done · ${d.written} ledger versions written`,
  }))
  if (compact) return <DayBars className="plan-days" label="Commits reached PROD" days={changed.days.map((d, i) => ({ ...days[i], value: d.commits }))} />
  return (
    <DayBars
      className="plan-days"
      label="By day"
      days={days}
      series={[
        { key: 'commits', label: 'commits reached PROD', values: changed.days.map(d => d.commits) },
        { key: 'done', label: 'items done', values: changed.days.map(d => d.done) },
        { key: 'written', label: 'ledger versions written', values: changed.days.map(d => d.written) },
      ]}
    />
  )
}

/** One row: the item and its Work key, commits on PROD, where it is stuck, due, changed; the rest opens under it. */
function Row({ it }: { it: PlanItem }) {
  const detail = [
    it.stateWhy ? <p key="why">{it.stateWhy}</p> : null,
    it.blockedSub ? <p key="sub">{it.blockedSub}</p> : null,
    it.deliveredBy.length ? <p key="by">delivered by {it.deliveredBy.map(d => `${d.line} (${d.items.join(', ')})`).join(' · ')}</p> : null,
    it.where ? <p key="where"><span className="plan-aside">Where it stands · the line's own words: </span>{it.where}</p> : null,
    ...it.unverified.map(u => <p key={`u-${u.task}`} className="plan-unverified"><span className="plan-aside">Not verified · {u.by}'s own words in delivering {u.task}: </span>{u.text}</p>),
  ].filter(Boolean)
  return (
    <PlanRow
      state={it.overdue ? 'overdue' : ITEM_STATE[it.state] ?? 'idle'}
      name={it.title}
      {...(it.stage || it.unverified.length || it.fromRound ? { chips: <>
        {it.fromRound ? <PlanChip tone="quiet" title={it.fromRound.title}>{it.fromRound.text}</PlanChip> : null}
        {it.unverified.length ? <PlanChip tone="warn" title="Its delivery says what it did not verify: open the row">unverified</PlanChip> : null}
        {it.stage ? <PlanChip tone={it.stage.late ? 'warn' : 'quiet'} {...(it.stage.title ? { title: it.stage.title } : {})}>{it.stage.text}</PlanChip> : null}
      </> } : {})}
      id={it.work.length ? it.work.join(', ') : it.id}
      progress={it.progress ? { done: it.progress.done, total: it.progress.total } : null}
      stuck={it.blocked ?? undefined}
      due={it.due ? (it.overdue ? `overdue · ${it.due}` : it.due) : undefined}
      overdue={it.overdue}
      changed={it.changed ? <span {...(it.changedTitle ? { title: it.changedTitle } : {})}>{it.changed}</span> : '–'}
      {...(it.activity ? { activity: <ItemActivityLine it={it} /> } : {})}
      {...(detail.length ? { detail: <>{detail}</> } : {})}
    />
  )
}

/** The line under an in-progress row: the doer and, by the flow, what it is doing, what it waits on and how long, or
 *  how long nothing moved. */
function ItemActivityLine({ it }: { it: PlanItem }) {
  const a = it.activity!, f = it.flow
  const what = f ? `${f.what}${f.kind === 'waiting' && f.ago ? ` · ${f.ago}` : ''}` : a.what
  const ago = f && f.kind !== 'doing' ? null : a.ago
  return <Activity state={a.state} what={f && f.kind === 'doing' ? a.what : what} title={f?.title ?? a.title} {...(a.who ? { who: a.who } : {})} {...(ago ? { ago } : {})} />
}

/** In progress split by the flow (doing, waiting, not moving), each its own group with its count. */
function FlowGroups({ items }: { items: PlanItem[] }) {
  if (!items.length) return <None />
  if (!items.some(i => i.flow)) return <Rows items={items} />
  return <>{(['doing', 'waiting', 'idle'] as const).map(k => {
    const these = items.filter(i => i.flow?.kind === k)
    return these.length ? <Fragment key={k}><h4 className="plan-sub" data-flow={k}>{FLOW_WORD[k][0].toUpperCase() + FLOW_WORD[k].slice(1)} <span className="plan-group-n">{these.length}</span></h4><Rows items={these} /></Fragment> : null
  })}</>
}

/** A group of rows. On a phone only the first three show, with "n more" to open the rest (layout §二). */
function Rows({ items }: { items: PlanItem[] }) {
  const [all, setAll] = useState(false)
  if (!items.length) return <None />
  const more = items.length - PHONE_FIRST
  return (
    <div className="plan-rowset" {...(all ? { 'data-all': '' } : {})}>
      <PlanRows>{items.map(it => <Row key={it.id + it.title} it={it} />)}</PlanRows>
      {more > 0 && !all ? <button type="button" className="plan-more-rows" onClick={() => setAll(true)}>{more} more</button> : null}
    </div>
  )
}

const PHONE_FIRST = 3

/** One measure: the main number, the second one, a bar on the bottom edge, and how it is measured behind the i. */
function Measure({ m }: { m: PlanMeasure }) {
  const segments: Segment[] | undefined = m.fill != null ? [{ state: m.id === 'done' || m.id === 'trust' ? 'done' : 'progress', value: m.fill }, { state: 'rest', value: Math.max(0, 1 - m.fill) }] : undefined
  return (
    <MetricTile
      className="plan-m"
      label={m.label}
      value={m.value}
      sub={m.sub}
      info={m.note}
      notMeasured={m.value === '–'}
      {...(segments ? { segments } : {})}
      {...(m.tone === 'down' ? { tone: 'bad' as const } : {})}
    />
  )
}

/** The goals as the plan's next layer: each one's share of the plan (a bar as wide as its share), its own bar, done
 *  and work-landed shares, stuck and on-the-Owner counts; a row opens that goal. */
function GoalRows({ rows, composition, selected, shortOf }: { rows: PlanGoalRow[]; composition: string | null; selected: string | null; shortOf: Map<string, string> }) {
  const goals = rows.filter(g => g.id !== 'no goal')
  const total = rows.reduce((n, g) => n + g.items, 0)
  const href = new Map(goals.map(g => [g.id, g.href]))
  return (
    <section className="plan-goalrows" data-plan-section="goals" aria-label="Goals of the plan">
      <PlanGoalRows
        total={total}
        selected={selected}
        onSelect={id => { const h = href.get(id); if (h) window.location.hash = h.replace(/^#/, '') }}
        goals={goals.map(g => ({
          id: g.id,
          // Its short name, as in the goal switch: the goal's whole words show only beside the picked goal.
          name: shortOf.get(g.id) ?? g.title,
          items: g.items,
          segments: segmentsOf(g.bar),
          readings: [
            { key: 'done', value: g.bar.percent == null ? '–' : `${g.bar.percent}%`, label: 'done' },
            { key: 'landed', value: g.bar.commits ? `${g.bar.commits.done} of ${g.bar.commits.total}` : '–', label: 'commits landed' },
            { key: 'stuck', value: g.stuck ?? '–', label: 'stuck', ...(g.stuck ? { tone: 'bad' as const } : {}) },
            { key: 'owner', value: g.onOwner, label: 'on you', ...(g.onOwner ? { tone: 'warn' as const } : { tone: 'mute' as const }) },
            ...(g.round ? [{ key: 'round', value: g.round, label: '', tone: 'mute' as const }] : []),
          ],
        }))}
      />
      {composition ? <p className="plan-aside plan-composition">Done, made of its goals: {composition}</p> : null}
    </section>
  )
}

/** What the plan depends on and what depends on it, from the ledger's fields; none said as none. */
function Deps({ d, waits }: { d: PlanDeps; waits: PlanWaits | null | undefined }) {
  const list = (xs: { item: string; on?: string; from?: string }[], arrow: string) => xs.length
    ? <ul className="plan-asks">{xs.map(x => <li key={x.item + (x.on ?? x.from)}><span className="plan-item-title">{x.item}</span><span className="plan-aside">{arrow} {x.on ?? x.from}</span></li>)}</ul>
    : <None />
  return (
    <Section id="deps" name="Depends on" count={d.within.length + d.outward.length + d.inward.length || undefined}>
      <h4 className="plan-sub">Within the line</h4>{list(d.within, 'blocked by')}
      <h4 className="plan-sub">On other lines</h4>{list(d.outward, 'on')}
      <h4 className="plan-sub">Handed to this line</h4>{list(d.inward, 'from')}
      <h4 className="plan-sub">Lines waiting on each other</h4>
      {waits == null ? <p className="plan-aside">not measured: the all-lines ledger was not read</p>
        : list(waits.pairs.map(p => ({ item: p.mine.join(', ') || '–', on: `${p.other} (${p.theirs.map(x => x.slice(x.lastIndexOf('/') + 1)).join(', ') || '–'})` })), 'and')}
      <p className="plan-aside">Above this plan: {d.up}</p>
    </Section>
  )
}

/** How far the work got by release stage (LANE-FACE2-STAGES): main, STG, PROD by item, the ledger's done share apart
 *  under a rule, and what the counts leave out, each said. */
function Stages({ st, done }: { st: PlanStages; done: { percent: number | null; of: string | null } }) {
  const pair = /(\d+) of (\d+)/.exec(done.of ?? '')
  const sub = (c: PlanStages['main'], what: string) => `${c.commits} of ${c.commitsOf} commits · ${c.short.length ? `short: ${c.short.join(', ')}` : what}`
  return (
    <Section id="stages" name="How far it got" count={st.main.of ? `${st.main.of} items with commits` : undefined}>
      {st.main.of ? (
        <StageBars
          label="Items by release stage"
          stages={[
            { key: 'main', label: 'At main', value: st.main.items, of: st.main.of, sub: sub(st.main, 'all on main') },
            { key: 'stg', label: 'At STG', value: st.stg.items, of: st.stg.of || null, sub: st.stg.of ? sub(st.stg, st.stg.lineageRead ? `of the ${st.stg.of} items that release` : 'STG beyond PROD not read') : 'no item here releases' },
            { key: 'prod', label: 'At PROD', value: st.prod.items, of: st.prod.of || null, sub: st.prod.of ? sub(st.prod, `of the ${st.prod.of} items that release`) : 'no item here releases' },
            { key: 'done', label: 'Done', value: pair ? Number(pair[1]) : 0, of: pair ? Number(pair[2]) : null, apart: true, sub: "the ledger's rule: all of it on PROD and the line says no more is to come" },
          ]}
          apart={[
            ...(st.noRelease.length ? [{ key: 'nr', count: st.noRelease.length, text: `release nothing: ${st.noRelease.join(', ')} change only files that take effect on main (counted at main, not in STG or PROD)` }] : []),
            ...(st.stepNotRead.length ? [{ key: 'snr', count: st.stepNotRead.length, text: `not judged at STG or PROD: ${st.stepNotRead.join(', ')} have a commit whose release step was not read (counted at main only)` }] : []),
            ...(st.noCommit.length ? [{ key: 'nc', count: st.noCommit.length, text: `have no commits: ${st.noCommit.join(', ')} are measured by the line's word, in no stage` }] : []),
            ...(st.notStarted.length ? [{ key: 'ns', count: st.notStarted.length, text: `not started: ${st.notStarted.join(', ')}` }] : []),
            ...(st.doneCut ? [{ key: 'cut', count: st.doneCut.served, text: `of ${st.doneCut.total} done items are served by the ledger and counted` }] : []),
          ]}
        />
      ) : <None text={`no item has a commit${st.noCommit.length + st.notStarted.length ? ` (${st.noCommit.length + st.notStarted.length} without)` : ''}`} />}
    </Section>
  )
}

/** Round 3 (LANE-FACE3-NOW): Now, what was sent and got no reply and what the round going on still lacks; the line's
 *  note sits under it as one part. Everything here is from the records but the note. */
const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })

/**
 * Now (task m_01M943ZF6F): what the system works out for the round at this moment, said as such on top (who, when, how
 * often); each part with one line on the question it answers and the order it is in; a part that is all zero folds to
 * one line. The line's own note sits under it, marked as the line's words with its age (LineNote).
 */
function NowPart({ v }: { v: LinePlanView }) {
  const only = useContext(NowOnly)
  const n = v.now
  if (!n) return null
  const c = n.closing
  const waiting = n.noReply.reduce((k, p) => k + p.rows.length, 0)
  const allQuiet = n.noReply.every(p => !p.rows.length && !p.reason)
  // Whether the round may close is the ledger's (ready_to_close), not counted here (I41).
  const ready = c.ledger?.ready ?? null
  const shows = (p: NowPartId) => !only || only.has(p)
  // The line's note alone (plan-note's full form): its own words, byline, when and whether the ledger moved since.
  if (only && !only.has('unanswered') && !only.has('closing'))
    return <Section id="now" name="Line's note">{v.lineNote ? <LineNote note={v.lineNote} /> : <None text="not read" />}</Section>
  return (
    <Section id="now" name={only ? (only.has('closing') && !only.has('unanswered') ? `${c.round ?? 'Round'} closes when` : only.has('unanswered') && !only.has('closing') ? 'No reply yet' : 'Now') : 'Now'} count={waiting && shows('unanswered') ? `${waiting} with no reply` : undefined}>
      <p className="plan-aside plan-now-what">Worked out by the system from the ledger, letters and commits, for {c.round ?? 'the line'}: computed {CT_TIME.format(new Date(c.at))} CT{c.everySeconds ? `, again every ${c.everySeconds} s while this page is open` : ''}. Nothing here is the line's own words.</p>
      {shows('unanswered') ? <>
      <h4 className="plan-sub">No reply yet <span className="plan-sys">system</span></h4>
      <p className="plan-aside plan-now-q">Did anything the line sent (tasks, asks) go unanswered?</p>
      {allQuiet ? <p className="plan-now-zero">None: {n.noReply.map(p => `${p.name} 0`).join(' · ')}</p> : (
        <ul className="plan-noreply">
          {n.noReply.map(p => (
            <li key={p.key} data-zero={!p.rows.length && !p.reason ? '' : undefined}>
              <b>{p.name}</b> <span className="plan-group-n">{p.reason ? 'not read' : p.rows.length}</span>
              {p.reason ? <span className="plan-aside"> · {p.reason}</span> : null}
              {p.rows.length ? <ul>{p.rows.map(r => <li key={r.id}>{r.what} <span className="plan-aside">· {r.to} · {r.waitedMinutes != null ? `${r.waitedMinutes} min` : '–'}{r.read ? ' · read' : ' · not read'} · <code>{r.id}</code></span></li>)}</ul> : null}
            </li>
          ))}
        </ul>
      )}
      </> : null}
      {c.round && shows('closing') ? <>
        {c.conditions.length ? <>
          <h4 className="plan-sub">{c.round} closes when <span className="plan-group-n">{ready == null ? 'ready to close: not served' : ready ? 'ready to close' : 'not ready to close'}</span> <span className="plan-sys">system</span></h4>
          <p className="plan-aside plan-now-q">Whether {c.round} may close, as the ledger reads it, and each condition's state · in the ledger's order</p>
          <ul className="plan-closing plan-conditions">{c.conditions.map(x => (
            <li key={x.id} data-status={x.status}><b>{x.title ?? x.id}</b> <code>{x.id}</code> <span className="plan-aside">· {x.status}{x.value != null ? ` · ${x.value}${x.target != null ? ` of ${x.target}` : ''}` : ''} · {x.reason}</span>{x.movedBy?.length ? <span className="plan-now-moved"> moved by {x.movedBy.join(', ')}</span> : null}</li>
          ))}</ul>
        </> : null}
        {c.conditions.length ? null : <p className="plan-aside">The round names no standard in the ledger: what it lacks is its open items.</p>}
      </> : null}
    </Section>
  )
}

/** What is moving now: the newest records, newest first; nothing new, nothing added (no motion of its own). */
function Happening({ v }: { v: LinePlanView }) {
  if (!v.now) return null
  const rows = v.recent.rows.slice(0, 12)
  return (
    <Section id="happening" name="Happening now" count={rows.length || undefined}>
      {rows.length ? (
        <ul className="plan-recent plan-happening">
          {rows.map((r, i) => <li key={`${r.at}-${i}`} data-kind={r.kind}><time dateTime={r.at} title={r.at}>{r.ago} ago</time><b title={r.who}>{r.who}</b><span className="plan-recent-line"><span className="plan-recent-item">{r.item}</span>{r.text}</span></li>)}
        </ul>
      ) : <None text={v.recent.reason ?? 'nothing in the last day'} />}
      {v.inProgress.length ? <>
        <h4 className="plan-sub">Each item now</h4>
        <ul className="plan-closing">{v.inProgress.map(i => <li key={i.id} data-flow={i.flow?.kind ?? 'none'}><b>{i.title}</b> <code>{i.id}</code> <span className="plan-aside">· {i.flow ? `${i.flow.kind === 'idle' ? 'not moving' : i.flow.kind} · ${i.flow.what}${i.flow.ago ? ` · ${i.flow.ago}` : ''}` : 'not measured'}</span></li>)}</ul>
      </> : null}
    </Section>
  )
}

/** Who of the line's team is idle and why, each reason as the coordination read gives it; zero counts are listed too. */
function Idle({ v }: { v: LinePlanView }) {
  const d = v.idle
  if (!d) return null
  return (
    <Section id="idle" name="Who is idle and why" count={d.rows.length || undefined}>
      <p className="plan-idle-legend">{IDLE_KINDS.map(k => <span key={k} data-kind={k} data-zero={d.counts[k] === 0 ? '' : undefined}><i className="plan-idle-ic" data-kind={k} />{IDLE_LABEL[k]} <b>{d.counts[k]}</b></span>)}</p>
      {d.rows.length ? (
        <ul className="plan-idle-rows">
          {d.rows.map(r => <li key={r.thread} data-kind={r.kind ?? 'unknown'}><i className="plan-idle-ic" data-kind={r.kind ?? 'unknown'} /><b title={r.thread}>{threadLead(r.thread, r.name)}</b> <span className="plan-idle-k">{r.label}</span> <span className="plan-aside">{[r.waitsOn ? `waits on ${r.waitsOn}` : null, `${r.openTasks} open task${r.openTasks === 1 ? '' : 's'}`, r.quietMinutes != null ? `quiet ${r.quietMinutes} min` : null, r.mail ? `${r.mail.unread} letter${r.mail.unread === 1 ? '' : 's'} unread, oldest ${r.mail.waitingMinutes} min` : null].filter(Boolean).join(' · ')}</span></li>)}
        </ul>
      ) : <None text={d.reason ?? 'none'} />}
      {d.mail ? <>
        <h4 className="plan-sub">Mail waiting unread <span className="plan-group-n">{d.mail.reason && !d.mail.rows.length ? 0 : d.mail.rows.length}</span> <span className="plan-sys">system</span></h4>
        {d.mail.rows.length ? (
          <ul className="plan-idle-rows plan-mail-rows">
            {d.mail.rows.map(m => <li key={m.thread} data-busy={m.busy ? '' : undefined}><b title={m.thread}>{threadLead(m.thread, m.name)}</b> <span className="plan-idle-k">{m.unread} unread · oldest {m.waitingMinutes} min</span> <span className="plan-aside">{m.label}</span></li>)}
          </ul>
        ) : <None text={d.mail.reason ?? 'none'} />}
      </> : null}
    </Section>
  )
}

const PUSH_ACTS = [
  { k: 'nudge', label: 'Nudge', hint: 'Is this still moving? A line back is enough.' },
  { k: 'why', label: 'Why', hint: 'Why is this not moving? Answer in one line.' },
  { k: 'first', label: 'Do this first', hint: 'Put this ahead of the rest of your queue.' },
  { k: 'notnow', label: 'Not now', hint: 'Set this aside for now; record the decision on the item.' },
  { k: 'say', label: 'Feedback', hint: '' },
] as const

/** Not moving, grouped by what holds it; each group's actions send a letter from the page (the Owner's sign-in), with the
 *  ids it is about on its first line. The page changes no ledger: Not now and Do this first are letters too. */
function Push({ v }: { v: LinePlanView }) {
  const p = v.push
  if (!p) return null
  return (
    <Section id="push" name="Not moving" count={p.groups.length || undefined}>
      <PushGroups p={p} />
    </Section>
  )
}

/** The not-moving groups with their actions (Nudge, Why, Do this first, Not now, Feedback): the plan drawing's Not moving
 *  and the items' full form both draw them (task m_01M947C1CQ, round 3). */
export function PushGroups({ p, compact = false }: { p: NotMoving; compact?: boolean }) {
  // Outside the sign-in provider (a test, a static render) nobody may write.
  const canAdmin = useContext(PlatformAuthContext)?.canAdmin ?? false
  const [open, setOpen] = useState<{ group: string; act: string } | null>(null)
  const [sent, setSent] = useState<Record<string, { act: string; at: string; id: string }[]>>({})
  return (
    <>
      {p.groups.length ? p.groups.map(g => (
        <article key={g.key} className="plan-push-group">
          <h4 className="plan-sub">{g.title} <span className="plan-group-n">{g.rows.length}</span></h4>
          <p className="plan-aside">{g.cause}</p>
          <p className="plan-push-root"><PlanChip>start here</PlanChip> <b>{g.root.name ?? g.root.who ?? 'nobody named'}</b> · {g.root.what}</p>
          {compact ? <p className="plan-aside">{g.rows.map(r => r.id).join(', ')}</p> : <ul className="plan-round-items">{g.rows.map(r => <li key={r.id}><b>{r.text}</b> <code>{r.id}</code>{r.sub ? <span className="plan-aside"> · {r.sub}</span> : null}</li>)}</ul>}
          {canAdmin && g.root.who ? (
            <div className="plan-push-acts">
              {PUSH_ACTS.map(a => <button key={a.k} type="button" aria-pressed={open?.group === g.key && open.act === a.k} onClick={() => setOpen({ group: g.key, act: a.k })}>{a.label}</button>)}
            </div>
          ) : <p className="plan-aside">{g.root.who ? 'Sign in as admin (top right) to write from here.' : 'No one to write to.'}</p>}
          {open?.group === g.key && g.root.who ? (() => {
            const a = PUSH_ACTS.find(x => x.k === open.act)!
            const to = g.root.who!
            return (
              <div className="plan-push-compose">
                {a.hint ? <p className="plan-aside">Suggested: {a.hint}</p> : null}
                <NoteComposer to={to} name={to} onNote={async (t, text) => {
                  const res = await postOwnerNote(t, `about: ${g.about.join(', ')} · ${a.label}\n${text.trim() || a.hint}`)
                  if (res.ok) setSent(s => ({ ...s, [g.key]: [{ act: a.label, at: new Date().toISOString(), id: res.messageId }, ...(s[g.key] ?? [])] }))
                  return res
                }} />
              </div>
            )
          })() : null}
          {(sent[g.key] ?? []).map(x => <p key={x.id} className="plan-push-sent"><b>{x.act}</b> sent {new Date(x.at).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })} CT · <code>{x.id}</code></p>)}
        </article>
      )) : <None text="nothing is stuck" />}
      {!compact && p.waitingNotStuck.length ? (
        <details className="plan-push-waiting"><summary>Waiting, not stuck <span className="plan-group-n">{p.waitingNotStuck.length}</span></summary>
          <ul className="plan-round-items">{p.waitingNotStuck.map(r => <li key={r.id}><b>{r.text}</b> <code>{r.id}</code>{r.sub ? <span className="plan-aside"> · {r.sub}</span> : null}</li>)}</ul>
        </details>
      ) : null}
    </>
  )
}

/*
 * The page's frame (LANE-PLAN-STRUCTURE, task m_01M93SWBZF): four layers, always all four, always in this order, and
 * what is higher holds what is lower. 1 Goal: Whole line and every goal, the same set whatever is picked; the picked
 * goal's words beside it. 2 Its rounds, inside it. 3 One line saying what the page counts. 4 The picked round's body,
 * the same two lists for every round. A control changes only what is under it.
 */
const lineHref = (line: string) => `#brief?b=line-plan&line=${encodeURIComponent(line)}`

/** Layer 1: the goal switch and the picked goal's words (Whole line: how many goals and where each stands). */
function GoalLayer({ v }: { v: LinePlanView }) {
  const picked = v.goalShown?.id ?? null
  return (
    <div className="plan-frame-goal" data-plan-section="goal">
      <span className="plan-frame-label">Goal</span>
      <nav className="plan-goals plan-frame-goals" aria-label="Goals">
        <a href={lineHref(v.line)} {...(picked ? {} : { 'aria-current': 'page' as const })}><b>Whole line</b></a>
        {v.goals.map(g => (
          <a key={g.id} href={g.href} {...(picked === g.id ? { 'aria-current': 'page' as const } : {})} title={`${g.title} · ${g.items} items${g.round ? ` · ${g.round}` : ''}`}>
            <b>{g.id}</b> <span className="plan-goal-short">{g.short}</span>
          </a>
        ))}
      </nav>
      {picked ? <p className="plan-goal-text" title={v.goal ?? undefined}>{v.goal ?? 'no words written for this goal'}</p> : (
        <p className="plan-aside plan-frame-whole">
          {v.goals.length ? `${v.goals.length} goal${v.goals.length > 1 ? 's' : ''}: ${v.goals.map(g => `${g.id}${g.round ? ` · ${g.round}` : ''}`).join('; ')}` : 'no goal written in the ledger'}
        </p>
      )}
    </div>
  )
}

/** Layer 2: the picked goal's rounds on one track, each card with what the round aims at; else why there are none. */
function RoundLayer({ v }: { v: LinePlanView }) {
  const r = v.rounds
  const picked = v.goalShown?.id ?? null
  const lineRuns = v.goals.some(g => g.round != null)
  return (
    <div className="plan-frame-rounds" data-plan-section="rounds">
      <span className="plan-frame-label">{picked ? `Rounds of ${picked}` : 'Rounds'}</span>
      {r ? (
        <RoundTrack
          label={picked ? `Rounds of ${picked}` : 'Rounds over several goals'}
          picked={r.picked}
          links={r.links}
          rounds={r.cards.map(c => ({
            key: c.id, when: c.when, tag: c.tag, href: c.href,
            name: c.id === 'next' ? c.title : <><small className="plan-aim">This round aims at</small> {c.title}</>,
            ...(c.dates ? { dates: c.dates } : {}),
            ...(c.main ? { main: c.main } : {}),
            ...(c.bar.length ? { bar: c.bar } : {}),
            lines: c.lines, step: { label: c.step.label, ...(c.step.sub ? { sub: c.step.sub } : {}) },
          }))}
        />
      ) : <p className="plan-none">{picked ? `${picked} is not run in rounds` : lineRuns ? 'pick a goal to see its rounds' : 'this line is not run in rounds'}</p>}
    </div>
  )
}

/** Layer 4's head: the picked round's items, the same two lists for a past round and the round going on. */
function RoundBody({ r }: { r: PlanRounds }) {
  if (!r.pickedView) return null
  return (
    <div className="plan-round-body">
      {r.pickedView.groups.map(g => (
        <Fragment key={g.key}>
          <h4 className="plan-sub">{g.name} <span className="plan-group-n">{g.items.length - (g.others ?? 0)}</span>{g.others ? <span className="plan-aside"> + {g.others} from other lines, not counted</span> : null}</h4>
          {g.items.length ? <RoundList items={g.items} /> : <None />}
        </Fragment>
      ))}
    </div>
  )
}

/** One of a round's two lists. On a phone only the first three show, with "n more" (as Rows), so Now, which the frame
 *  sits above, is not pushed a screenful of round items down. */
function RoundList({ items }: { items: NonNullable<PlanRounds['pickedView']>['groups'][number]['items'] }) {
  const [all, setAll] = useState(false)
  const more = items.length - PHONE_FIRST
  return (
    <>
      <ul className="plan-round-items plan-round-list" {...(all ? { 'data-all': '' } : {})}>
        {items.map(it => <li key={it.id}><b>{it.title}</b> <code>{it.id}</code>{it.note ? <PlanChip>{it.note}</PlanChip> : null}{it.why ? <span className="plan-aside plan-round-why"> · {it.why}</span> : null}</li>)}
      </ul>
      {more > 0 && !all ? <button type="button" className="plan-more-rows" onClick={() => setAll(true)}>{more} more</button> : null}
    </>
  )
}

/** Shipped items waiting on a reading, by when it is due (the ledger's order): by time from shipping, not by round. */
/** Observations' tracking list (task m_01M9557W4D): every standard of the goal's (line's) rounds, one row each with
 *  its target, its value now, its due date, its state in closeWords' words and the round that delivered it, each row
 *  linking to the items that deliver it. Grouped by due date (overdue first), by round or by state; the same whichever
 *  round the page shows. */
function ObservationsList({ v }: { v: LinePlanView }) {
  const [by, setBy] = useState<'due' | 'round' | 'state'>('due')
  const obs = v.observations ?? null
  const now = Date.now()
  if (!obs) return <Section id="verifying" name="Observations" count="not measured"><None text="no rounds here: no standard to observe" /></Section>
  const rows = obs.map(c => ({ c, e: effectOf(c, now) }))
  const dueAt = (r: typeof rows[number]) => (r.e.due ? Date.parse(r.e.due) : Infinity)
  const sorted = [...rows].sort((a, b) => (a.e.kind === 'overdue' ? 0 : 1) - (b.e.kind === 'overdue' ? 0 : 1) || (a.e.kind === 'not shipped yet' ? 1 : 0) - (b.e.kind === 'not shipped yet' ? 1 : 0) || dueAt(a) - dueAt(b))
  const keyOf = (r: typeof rows[number]) => by === 'round' ? r.c.round : by === 'state' ? r.e.kind : r.e.kind === 'overdue' ? 'overdue' : r.e.kind === 'not shipped yet' ? 'not shipped yet' : r.e.due ? (dueAt(r) - now <= 7 * 86_400_000 ? 'due within 7 days' : 'due later') : 'no due date'
  const groups = [...new Set(sorted.map(keyOf))].map(k => ({ k, rs: sorted.filter(r => keyOf(r) === k) }))
  const itemHref = (id: string) => briefHash({ blocks: [], full: ['plan-items'], pipeline: null, days: 7, line: v.line, goal: v.goalShown?.id ?? null, row: id })
  const delivered = rows.filter(r => r.e.kind !== 'not shipped yet')
  return (
    <Section id="verifying" name="Observations" count={`${delivered.filter(r => r.e.kind === 'met').length} of ${delivered.length} met`}>
      <p className="plan-aside">{OBSERVE_RULE}</p>
      <nav className="plan-cards-pills" aria-label="Group observations">
        {(['due', 'round', 'state'] as const).map(k => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}>by {k}</button>)}
      </nav>
      {groups.map(g => (
        <Fragment key={g.k}>
          <h4 className="plan-sub">{g.k} <span className="plan-group-n">{g.rs.length}</span></h4>
          <ul className="plan-round-items plan-observations">
            {g.rs.map(({ c, e }) => (
              <li key={c.id} id={`obs-${c.id}`} data-effect={e.kind}>
                <b>{c.title ?? c.id}</b> <code>{c.id}</code>
                <span className="plan-aside"> · {e.text}{c.target != null ? ` · target ${c.target}` : ''}{c.value != null ? ` · now ${c.value}` : ''} · {e.due ? `due ${new Date(e.due).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })}` : 'no due date'} · {e.kind === 'not shipped yet' ? `named in ${c.round}` : `shipped in ${c.round}`}</span>
                {c.facts?.length ? <span className="plan-now-moved"> delivered by {c.facts.map((f, i) => <Fragment key={f.id}>{i ? ', ' : ''}<a href={itemHref(f.id)} title={f.title}>{f.line ? `${f.line}/` : ''}{f.id}</a></Fragment>)}</span> : <span className="plan-aside"> · no item names it</span>}
              </li>
            ))}
          </ul>
        </Fragment>
      ))}
      <p className="plan-aside">{EFFECT_WORDS.map(w => `${w.word}: ${w.means}`).join(' · ')}</p>
    </Section>
  )
}

/** Open items in no round yet, under a goal a round covers: what the next round may take. Not in any round's numbers. */
function Candidates({ r }: { r: PlanRounds }) {
  return (
    <Section id="candidates" name="Candidates" count={r.candidates.length || undefined}>
      {r.candidates.length ? (
        <ul className="plan-round-items">
          {r.candidates.map(c => <li key={c.id}><b>{c.title}</b> <code>{c.id}</code>{c.ahead && r.aheadOf ? <> <span className="plan-ahead" title={`no round holds it and it already has ${c.ahead}`}>ahead of {r.aheadOf}</span></> : null}</li>)}
        </ul>
      ) : <None text="none: every open item under the rounds' goals is in a round" />}
    </Section>
  )
}

function Rhythm({ r, last24 = null, days = [] }: { r: PlanRhythm; /** What moved in the last day and what waits on landing or release (design review 12-06 A4: the old page's line). */ last24?: string | null; /** Commits that reached PROD, a day each: the card's columns, at the head of its full form (design review 12-06 B13). */ days?: PlanDay[] }) {
  const now = r.to
  const foot = `${r.commits} commit${r.commits === 1 ? '' : 's'} reached PROD in ${r.releases} release${r.releases === 1 ? '' : 's'}${r.medianMinutes != null ? ` · commit to PROD median ${r.medianMinutes} min` : ''} · "main" is the commit's own time`
  return (
    <Section id="rhythm" name="Delivery rhythm" count={r.rows.length ? `last ${Math.round((r.to - r.from) / 3_600_000)}h` : undefined}>
      {last24 ? <p className="plan-aside plan-last24" data-testid="plan-last24">{last24}</p> : null}
      {days.length ? (
        <div className="plan-days" data-testid="plan-days">
          <h4 className="plan-sub">Commits to PROD, a day each <span className="plan-sys">system</span></h4>
          <Chart chart={{ kind: 'days', parts: days.map(d => ({ label: d.day.slice(5).replace('-', '/'), value: d.commits, title: `${d.day}: ${d.commits} commits reached PROD · ${d.done} items done` })) }} />
        </div>
      ) : null}
      {r.reason && !r.rows.some(x => x.runs.length) ? <None text={r.reason} /> : (
        <DeliveryRhythm
          label="Each item's commits through main, STG and PROD"
          from={r.from}
          to={r.to}
          ticks={clockTicks(r.from, r.to)}
          end={`now ${clockText(now, now)}`}
          rows={r.rows.map(x => {
            const n = x.runs.at(-1)
            return {
              key: x.id, name: x.title, id: x.id, state: x.state,
              runs: x.runs,
              ...(x.quiet ? { quiet: x.quiet } : {}),
              ...(x.runs.length ? { summary: <>{x.toProd} to PROD{x.offMain ? <span data-tone="warn"> · {x.offMain} not on main</span> : null}</> } : {}),
              ...(n ? { stops: [{ at: 'main' as const, text: clockText(n.main, now) }, ...(n.stg != null ? [{ at: 'stg' as const, text: clockText(n.stg, now) }] : []), ...(n.prod != null ? [{ at: 'prod' as const, text: clockText(n.prod, now) }] : [])] } : {}),
            }
          })}
          foot={foot}
        />
      )}
    </Section>
  )
}

/** The line's note: framed, signed and dated, whole and open (it is there because the page does not cover it); one
 *  button folds it. Its lines as they were written; a short line on its own, before more words, is a heading. */
function LineNote({ note }: { note: Exclude<LinePlanView['lineNote'], null> }) {
  if ('missing' in note) return <None text={`Line's note: none (${note.missing})`} />
  return (
    <AgentNote className="plan-line-note" by={note.byline} stale={note.stale} caveat={note.caveat} defaultOpen>
      {noteLines(note.text).map((l, i) => <p key={i} {...(l.heading ? { className: 'plan-note-h' } : {})}>{l.text}</p>)}
    </AgentNote>
  )
}


function Asks({ asks }: { asks: PlanAsk[] }) {
  if (!asks.length) return <None />
  return (
    <ul className="plan-asks">
      {asks.map(a => (
        <li key={a.ref + a.what} {...(a.red ? { 'data-tone': 'down' } : {})}>
          <span className="plan-item-title">{a.what}</span>
          <span className="plan-aside">{a.ref} · {a.state}{a.waited ? ` · waiting ${a.waited}` : ''}</span>
        </li>
      ))}
    </ul>
  )
}

function Handoffs({ value, items = [] }: { value: HandedOut; items?: LinePlanView['handedItems'] }) {
  const n = (value.count ?? 0) + items.length
  return (
    <Section id="handed-out" name="Handed out" count={n || undefined}>
      {items.length ? <>
        <h4 className="plan-sub">Items handed to other lines <span className="plan-aside">· the ledger</span></h4>
        <ul className="plan-asks plan-handoffs">{items.map(h => <li key={h.id}><span className="plan-item-title">{h.title}</span><span className="plan-aside">{h.id} · to {h.to}{h.at ? ` · ${h.at}` : ''}</span></li>)}</ul>
        <h4 className="plan-sub">Task letters</h4>
      </> : null}
      <p className="plan-aside">{HANDOFF_WINDOW}{value.count ? ` ${value.received} received, ${value.sent} sent. Costs: ${costTotal(value.groups.flatMap(g => g.tasks)).text}.` : ''}</p>
      {value.caveat ? <p className="plan-aside">{value.caveat}</p> : null}
      {value.reason ? <None text={value.reason} /> : value.count === 0 ? <None /> : value.groups.map(g => (
        <div key={g.id}>
          <h4 className="plan-sub">{g.title}</h4>
          <ul className="plan-asks plan-handoffs">{g.tasks.map(t => (
            <li key={t.id}>
              <span className="plan-item-title">{t.what}</span>
              {t.detail !== t.what ? <details className="plan-where"><summary>Work order</summary><p>{t.detail}</p></details> : null}
              <span className="plan-aside">{t.id}{t.work ? ` · ${t.work}` : ''}</span>
              <span data-dir={t.dir}>{t.route} · {t.state} · age {t.age}</span>
              {t.peer ? <span className="plan-aside" title="The other side: whether its session is awake, and its newest sign">{t.peer}</span> : null}
              {t.cost ? <span className="plan-aside">{t.cost}</span> : null}
              {t.unverified ? <details className="plan-where"><summary className="plan-unverified-mark">Not verified · the deliverer's own words</summary><p>{t.unverified}</p></details> : null}
              {t.due ? <span {...(t.overdue ? { 'data-tone': 'down' } : {})}>{t.overdue ? 'overdue · ' : 'need by '}{t.due}</span> : null}
            </li>
          ))}</ul>
        </div>
      ))}
    </Section>
  )
}

const RECENT_FIRST = 8

/** The last day on the line, newest first: when, who, the item, and the system's sentence for what happened. */
function Recent({ value }: { value: LinePlanView['recent'] }) {
  const [all, setAll] = useState(false)
  const rows = all ? value.rows : value.rows.slice(0, RECENT_FIRST)
  return (
    <Section id="recent" name="Recent" count={value.rows.length ? `${value.rows.length} in the last ${RECENT_HOURS}h` : undefined}>
      {rows.length ? (
        <ul className="plan-recent">
          {rows.map((r, i) => (
            <li key={`${r.at}-${r.kind}-${i}`} data-kind={r.kind}>
              <time dateTime={r.at} title={r.at}>{r.ago} ago</time>
              <b title={r.who}>{r.who}</b>
              <span className="plan-recent-line"><span className="plan-recent-item">{r.item}</span>{r.more ? <details className="plan-recent-more"><summary>{r.text}</summary><ul>{r.more.map((m, j) => <li key={j}>{m}</li>)}</ul></details>
                : r.unverified ? <details className="plan-recent-more"><summary>{r.text} <span className="plan-unverified-mark">· unverified</span></summary><p className="plan-unverified"><span className="plan-aside">Not verified · {r.who}'s own words: </span>{r.unverified}</p></details> : r.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {value.rows.length > rows.length ? <button type="button" className="plan-more-rows plan-more-recent" onClick={() => setAll(true)}>{value.rows.length - rows.length} more</button> : null}
      {value.reason ? <None text={value.reason} /> : value.rows.length ? null : <None />}
    </Section>
  )
}

function LinePlan({ v, sections, days, headless = false }: { v: LinePlanView; sections?: Block['sections']; days: number; headless?: boolean }) {
  const t = v.tiles
  const ns = v.notStarted.noCommit.length + v.notStarted.noKey.length
  const heroes = <>
    <div className="plan-heroes">
      <div className="plan-hero" title="Items done, by the ledger's rule (items-v2): an item counts only when all of it is done">
        <span className="plan-hero-num">{v.bar.percent == null ? '–' : `${v.bar.percent}%`}</span>
        <span className="plan-hero-label">items done <span className="plan-aside">· {v.bar.percentOf}</span></span>
      </div>
      {v.bar.commits ? (
        <div className="plan-hero plan-hero-second" data-testid="plan-landed" title="Work landed: of every commit the items' Work keys name, how many have reached PROD (or were applied), done items or not">
          <span className="plan-hero-num">{v.bar.commits.done} of {v.bar.commits.total}</span>
          <span className="plan-hero-label">work landed <span className="plan-aside">· commits on PROD</span></span>
        </div>
      ) : null}
    </div>
    <Bar bar={v.bar} />
  </>
  const method = <div className="plan-method" data-plan-section="method">
      <details className="plan-more plan-method-more">
        <summary>How it is measured <span className="plan-aside">· standards {t.standards} · measured by the system {v.measured.reading + v.measured.commits + v.measured.items} of {v.measured.reading + v.measured.commits + v.measured.items + v.measured.self + v.measured.none} open</span></summary>
        {v.standards.length ? (
          <ul className="plan-standards">
            {v.standards.map(s => <li key={s.id} data-status={s.status ?? 'unknown'} title={`${s.id} ${s.title} · read by the system`}><b>{s.id}</b> {s.text}</li>)}
          </ul>
        ) : <p className="plan-aside">No standard written for {v.goalShown ? 'this goal' : 'this line'}.</p>}
        {v.bar.commits ? <p className="plan-commits"><b>{v.bar.commits.done}</b> of {v.bar.commits.total} commits on PROD <span className="plan-aside">· counted apart from the done share</span></p> : null}
        <p className="plan-commits" title="What says an open item landed (the ledger's measured_by): a standard's reading, its commits reaching PROD, only the line's own word, or nothing">
          Measured by the system <b>{v.measured.reading + v.measured.commits + v.measured.items}</b> of {v.measured.reading + v.measured.commits + v.measured.items + v.measured.self + v.measured.none} open <span className="plan-aside">· reading {v.measured.reading} · commits {v.measured.commits} · other lines' items {v.measured.items} · the line's own word {v.measured.self} · nothing {v.measured.none}</span>
        </p>
      </details>
  </div>
  const content: Record<PlanSectionId, React.ReactNode> = {
    'goal': <GoalLayer v={v} />,
    'rounds': <><RoundLayer v={v} />{v.rounds ? <RoundBody r={v.rounds} /> : null}</>,
    'now': <NowPart v={v} />,
    'happening': <Happening v={v} />,
    'idle': <Idle v={v} />,
    'push': <Push v={v} />,
    'candidates': v.rounds ? <Candidates r={v.rounds} /> : null,
    'backlog': <Section id="backlog" name="Backlog" count={v.backlog ? v.backlog.count || undefined : 'not measured'}>
      {!v.backlog ? <None text="the ledger serves no Backlog for this line" /> : v.backlog.items.length ? <Rows items={v.backlog.items} /> : <None />}
      {v.backlog?.unread.length ? <p className="plan-aside">{v.backlog.unread.length} named by the ledger, not among the open items read: {v.backlog.unread.join(', ')}</p> : null}
    </Section>,
    'scorecard': <Section id="scorecard" name="Scorecard" count={v.scorecard ? `${v.scorecard.filter(r => r.met === true).length} of ${v.scorecard.length} met` : 'not measured'}>
      {!v.scorecard ? <None text="the ledger serves no scorecard for this line" /> : v.scorecard.length ? (
        <ul className="plan-asks">{v.scorecard.map(r => (
          <li key={r.id} {...(r.met === false ? { 'data-tone': 'down' } : {})}>
            <span className="plan-item-title">{r.id} {r.title}</span>
            <span className="plan-aside">{[r.met === true ? 'met' : r.met === false ? 'not met' : 'no number yet', r.score == null ? null : `${r.score}${r.unit ? ` ${r.unit}` : ''}${r.target != null ? ` of ${r.target}${r.unit ? ` ${r.unit}` : ''}` : ''}`, r.source === 'self' ? "the line's word" : r.source].filter(Boolean).join(' · ')}</span>
          </li>
        ))}</ul>
      ) : <None />}
    </Section>,
    'verifying': <ObservationsList v={v} />,
    'stages': <Stages st={v.stages} done={{ percent: v.bar.percent, of: v.bar.percentOf }} />,
    'rhythm': <Rhythm r={v.rhythm} last24={v.stuck} days={v.changed.days} />,
    'tiles': <div data-plan-section="tiles">{heroes}<MetricGrid className="plan-measures">{v.measures.map(m => <Measure key={m.id} m={m} />)}</MetricGrid></div>,
    'needs-you': <>
      <Section id="needs-you" name="Needs you" count={v.needsYou.length || undefined}><Asks asks={v.needsYou} /></Section>
      {v.noCard.length ? <Section name="Says it waits on the Owner, no card" count={v.noCard.length}><Asks asks={v.noCard} /></Section> : null}
    </>,
    'in-progress': <>
      <Section id="in-progress" name="In progress" count={!v.inProgress.length ? undefined : v.inProgressParts.flow ? `${v.inProgressParts.flow.doing} doing · ${v.inProgressParts.flow.waiting} waiting · ${v.inProgressParts.flow.idle} not moving` : `${v.inProgressParts.inProgress} in progress · ${v.inProgressParts.waiting} waiting`}><FlowGroups items={v.inProgress} /></Section>
    </>,
    'not-started': <>
      <Section id="not-started" name="Not started" count={ns || undefined}>
        {ns ? null : <None />}
        {v.notStarted.noCommit.length ? <><h4 className="plan-sub">Not started · no commit yet <span className="plan-group-n">{v.notStarted.noCommit.length}</span></h4><Rows items={v.notStarted.noCommit} /></> : null}
        {v.notStarted.noKey.length ? <><h4 className="plan-sub">Not started · no Work key <span className="plan-group-n">{v.notStarted.noKey.length}</span></h4><Rows items={v.notStarted.noKey} /></> : null}
      </Section>
    </>,
    'done': <>
      <Section id="done" name="Done" count={v.done.total || undefined}>
        {v.done.items.length ? <Rows items={v.done.items} /> : <None />}
        {v.done.total > v.done.items.length ? <p className="plan-aside">the {v.done.items.length} most recent of {v.done.total}</p> : null}
      </Section>
    </>,
    'recent': <Recent value={v.recent} />,
    'handed-out': <Handoffs value={v.handedOut} items={v.handedItems} />,
    // Drawn in the whole page's side column itself (below); as a part, it is the plan-depends block's full form.
    'depends': <Deps d={v.deps} waits={v.waits} />,
    'debt': <>
      <Section id="debt" name="Debt" count={v.debt.count ?? undefined}>
        {v.debt.reason ? <None text={v.debt.reason} /> : v.debt.entries.length ? (
          <ul className="plan-asks">{v.debt.entries.map(d => (
            <li key={d.id} {...(d.priority === 'P0' || d.priority === 'P1' ? { 'data-tone': 'down' } : {})}>
              <span className="plan-item-title">{d.title}</span>
              <span className="plan-aside">{[d.id, d.priority, d.state].filter(Boolean).join(' · ')}</span>
              {d.fix ? <details className="plan-where"><summary>Fix · the register's words</summary><p>{d.fix}</p></details> : null}
            </li>
          ))}</ul>
        ) : <None />}
        {v.debt.oldest ? <p className="plan-aside">{v.debt.oldest}</p> : null}
      </Section>
    </>,
    'decisions': <>
      <Section id="decisions" name="Decisions" count={v.decisions.length || undefined}>
        {v.decisions.length ? <ul className="plan-asks">{v.decisions.map(d => <li key={d.title}><span className="plan-item-title">{d.title}</span><span className="plan-aside">{d.when ?? '–'} · the line's own words</span></li>)}</ul> : <None />}
      </Section>
    </>,
    'changed': <>
      <Section id="changed" name="What changed"><Days changed={v.changed} /></Section>
    </>,
  }
  const scopeLine = v.scope ? <p className="plan-frame-scope" data-plan-scope="">{v.scope.label}</p> : null
  const head = <p className="plan-head plan-aside">{v.line} · ledger last written {v.lastWrite ? new Date(v.lastWrite).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT' : '–'}</p>
  const notesOf = (id: PlanSectionId) => sections?.find(s => s.id === id)?.agentNotes?.map(note => <NoteView key={note.id} note={note} days={days} />)
  const whole = `#brief?b=line-plan&line=${encodeURIComponent(v.line)}${v.round ? `&round=${encodeURIComponent(v.round)}` : ''}${v.goalShown ? `&goal=${encodeURIComponent(v.goalShown.id)}` : ''}`
  // An address that names sections (part=) gets those alone, in the standard's order, each its own card. One section
  // alone gets a small page head: what it answers and the way back to the whole page.
  if (v.part != null) {
    const ids = PLAN_SECTIONS.filter(id => v.part!.includes(id))
    const drawn = ids.map(id => <Fragment key={id}>{content[id]}{id === 'tiles' ? method : null}{notesOf(id)}</Fragment>)
    const one = ids.length === 1 ? ids[0] : null
    return (
      <Frame.Provider value={{ base: whole, card: true, alone: one != null }}>
        <div className="plan plan-part">
          {headless ? drawn : one ? (
            <SectionPage topic={`Plan · ${v.line}${v.goalShown ? ` · ${v.goalShown.id}` : ''}`} title={SECTION_INFO[one].name} goal={SECTION_INFO[one].answers} wholeHref={whole}>
              {head}{scopeLine}{drawn}
            </SectionPage>
          ) : <>{head}{scopeLine}{drawn}</>}
        </div>
      </Frame.Provider>
    )
  }
  // The whole page (plan-page layout §二): goal, big numbers and the week on top; the goals; the eight measures; then
  // the items beside what needs the Owner, the line's note and the rest. The grid places them per width (brief.css).
  return (
    <Frame.Provider value={{ base: whole, card: false, alone: false }}>
    <div className="plan plan-page">
      {head}
      <section className="plan-rounds plan-frame" aria-label="Goal, its rounds, and what the page counts">
        <GoalLayer v={v} />
        <div className="plan-frame-sub">
          <RoundLayer v={v} />{notesOf('rounds')}
          {scopeLine}
          {v.rounds ? <RoundBody r={v.rounds} /> : null}
        </div>
      </section>
      <aside className="plan-note" aria-label="Now and the line's note">{content.now}{notesOf('now')}{v.lineNote && !('missing' in v.lineNote) ? <LineNote note={v.lineNote} /> : <Section name="Line's note">{v.lineNote ? <LineNote note={v.lineNote} /> : <None text="not read" />}</Section>}</aside>
      <header className="plan-top">
        <div className="plan-top-nums">{heroes}</div>
        <div className="plan-spark" aria-label="Last 7 days">{v.changed.days.length ? <Days changed={v.changed} compact /> : <None text="days not measured (why below)" />}</div>
      </header>
      {v.goalRows.length && !v.goalShown ? <GoalRows rows={v.goalRows} composition={v.composition} selected={null} shortOf={new Map(v.goals.map(g => [g.id, g.short]))} /> : null}
      <MetricGrid className="plan-measures">{v.measures.map(m => <Measure key={m.id} m={m} />)}</MetricGrid>
      <div className="plan-delivery">
        <div className="plan-stages">{content.stages}{notesOf('stages')}</div>
        <div className="plan-rhythm">{content.rhythm}{notesOf('rhythm')}</div>
      </div>
      <div className="plan-live">
        <div className="plan-happening-col">{content.happening}{notesOf('happening')}{content.push}{notesOf('push')}</div>
        <div className="plan-idle-col">{content.idle}{notesOf('idle')}</div>
      </div>
      <div className="plan-side">
        <div className="plan-needs">{content['needs-you']}{notesOf('needs-you')}</div>
        <div className="plan-rest">
          {content['handed-out']}{notesOf('handed-out')}
          <Deps d={v.deps} waits={v.waits} />
          {content.decisions}{notesOf('decisions')}
          {content.debt}{notesOf('debt')}
        </div>
      </div>
      <div className="plan-main">
        {v.stuck ? <p className="plan-aside plan-stuck">{v.stuck}</p> : null}
        {notesOf('goal')}{notesOf('tiles')}
        {content['in-progress']}{notesOf('in-progress')}
        {content.recent}{notesOf('recent')}
        {content['not-started']}{notesOf('not-started')}
        {v.rounds ? <>{content.candidates}{notesOf('candidates')}</> : null}
        {v.observations ? <>{content.verifying}{notesOf('verifying')}</> : null}
        {content.done}{notesOf('done')}
      </div>
      <footer className="plan-foot">{method}{notesOf('changed')}</footer>
    </div>
    </Frame.Provider>
  )
}

function LinesPlan({ v }: { v: LinesPlanView }) {
  return (
    <div className="plan">
      <Section name="Goal">
        <p className={v.goal ? 'plan-goal-text' : 'plan-goal-text plan-goal-none'}>{v.goal ?? 'none — the ledger keeps a goal for each line, not for the project'}</p>
      </Section>
      <div className="plan-tiles">
        <Tile label="Done" value={v.total.percent == null ? '–' : `${v.total.percent}%`} of={v.total.percentOf} />
        <Tile label="Waiting on you" value={String(v.lines.reduce((n, l) => n + (l.waiting ?? 0), 0))} {...(v.lines.some(l => l.waiting) ? { tone: 'down' as const } : {})} />
        <Tile label="Overdue" value={String(v.lines.reduce((n, l) => n + l.overdue, 0))} {...(v.lines.some(l => l.overdue) ? { tone: 'down' as const } : {})} />
        <Tile label="Lines" value={String(v.lines.length)} />
      </div>
      <Bar bar={v.total} />
      {v.total.commits ? <p className="plan-commits"><b>{v.total.commits.done}</b> of {v.total.commits.total} commits on PROD <span className="plan-aside">· counted apart from the done share</span></p> : null}
      <ul className="plan-lines">
        {v.lines.map(l => (
          <li key={l.id}>
            <a href={l.href} className="plan-line">
              <span className="plan-line-head">
                <b>{l.id}</b>
                <span className="plan-line-marks">
                  {l.waiting ? <span data-tone="down">{l.waiting} waiting on you</span> : null}
                  {l.overdue ? <span data-tone="down">{l.overdue} overdue</span> : null}
                  <span className="plan-line-pct">{l.bar.percent == null ? '–' : `${l.bar.percent}%`}</span>
                </span>
              </span>
              <span className="plan-line-goal">{l.goal ?? <span className="plan-aside">no goal written</span>}</span>
              <Bar bar={l.bar} compact />
              <span className="plan-aside">ledger written {l.lastWrite ?? '–'}</span>
            </a>
          </li>
        ))}
      </ul>
      {v.changed ? <Section name="What changed"><Days changed={v.changed} /></Section> : null}
    </div>
  )
}

/** headless: a block's full form head (FullForm.FullHead) stands above, so the part drawn says no head of its own. */
export function PlanDrawing({ plan, sections, days = 7, headless = false }: { plan: PlanView; sections?: Block['sections']; days?: number; headless?: boolean }) {
  return plan.kind === 'line' ? <LinePlan v={plan} sections={sections} days={days} headless={headless} /> : <LinesPlan v={plan} />
}
