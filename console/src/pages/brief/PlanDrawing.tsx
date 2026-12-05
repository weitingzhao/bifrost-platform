import { type HandedOut, HANDOFF_WINDOW } from './handedOut'
import { landedPercent } from './planView'
import { Fragment } from 'react'
import type { Block } from './briefCells'
import { NoteView } from './BriefNoteView'
import { PLAN_SECTIONS, type PlanSectionId } from './planView'
import type { LinePlanView, LinesPlanView, PlanAsk, PlanBar, PlanDay, PlanItem, PlanView } from './planView'

/*
 * The plan blocks drawn for a person, in the progress-page standard's sections (v1, 2026-12-04): the same sections in
 * the same order for every line, one with nothing in it still titled and saying none or not measured. The numbers are
 * the block's (the system's); the line's own words are marked. This file lays them out and divides only to size a bar.
 */

function Bar({ bar, compact = false }: { bar: PlanBar; compact?: boolean }) {
  const total = bar.segs.reduce((n, s) => n + s.count, 0)
  return (
    <div className={compact ? 'plan-bar plan-bar-compact' : 'plan-bar'}>
      <div className="plan-bar-track" role="img" aria-label={bar.segs.map(s => `${s.count} ${s.label}`).join(', ') || 'no items'}>
        {bar.segs.map(s => (
          <span key={s.state} className="plan-seg" data-state={s.state} style={{ flexGrow: s.count, flexBasis: 0 }} title={`${s.count} ${s.label}`}>
            {!compact && total > 0 && s.count / total >= 0.08 ? s.count : null}
          </span>
        ))}
      </div>
      {compact ? null : (
        <ul className="plan-legend">
          {bar.segs.map(s => <li key={s.state}><span className="plan-dot" data-state={s.state} />{s.label} <b>{s.count}</b></li>)}
        </ul>
      )}
    </div>
  )
}

function Tile({ label, value, of, tone }: { label: string; value: string; of?: string; tone?: 'down' | 'up' }) {
  return (
    <div className="plan-tile" {...(tone ? { 'data-tone': tone } : {})}>
      <span className="plan-tile-num">{value}</span>
      <span className="plan-tile-label">{label}{of ? <span className="plan-aside"> · {of}</span> : null}</span>
    </div>
  )
}

function Section({ name, count, children, id }: { id?: PlanSectionId; name: string; count?: string | number; children: React.ReactNode }) {
  return (
    <section className="plan-section" data-plan-section={id}>
      <h3>{name}{count != null ? <span className="plan-group-n"> {count}</span> : null}</h3>
      {children}
    </section>
  )
}

const None = ({ text = 'none' }: { text?: string }) => <p className="plan-none">{text}</p>

function Days({ changed }: { changed: { days: PlanDay[]; note: string } }) {
  // The why is in the block's notes under the drawing; here only that it is missing.
  if (!changed.days.length) return <None text="not measured (why below)" />
  const top = Math.max(1, ...changed.days.map(d => d.commits))
  return (
    <div className="plan-days">
      <div className="plan-aside">commits reached PROD · ✓ items done · ✎ versions written</div>
      <ol className="plan-days-row">
        {changed.days.map(d => (
          <li key={d.day} title={`${d.day}: ${d.commits} commits reached PROD · ${d.done} items done · ${d.written} ledger versions written`}>
            <span className="plan-day-bar"><span style={{ height: `${(d.commits / top) * 100}%` }} /></span>
            <span className="plan-day-n">{d.commits}</span>
            <span className="plan-day-sub">{d.done ? `✓${d.done}` : ' '}{d.written ? ` ✎${d.written}` : ''}</span>
            <span className="plan-day-date">{d.day.slice(5)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Progress({ p }: { p: PlanItem['progress'] }) {
  if (!p) return <span className="plan-aside">–</span>
  return (
    <span className="plan-mini" title={`${p.done} of ${p.total} commits on PROD`}>
      <span className="plan-mini-track"><span style={{ width: `${(p.done / p.total) * 100}%` }} /></span>
      <span className="plan-mini-n">{p.done} of {p.total} on PROD</span>
    </span>
  )
}

/** One In progress row: Item (Work key) · Progress · Where it stands (the line's words, folded) · Blocked on · Due · Changed. */
function Row({ it }: { it: PlanItem }) {
  return (
    <li className="plan-row" data-state={it.state.replace(' ', '-')}>
      <div className="plan-row-item">
        <span className="plan-item-title">{it.title}</span>
        <span className="plan-item-key">{it.work.length ? it.work.join(', ') : it.id}{it.stateWhy ? <span className="plan-aside"> · {it.stateWhy}</span> : null}</span>
        {it.stage ? <span className="plan-aside plan-stage" {...(it.stage.late ? { 'data-tone': 'down' } : {})}>{it.stage.text}</span> : null}
        {it.deliveredBy.length ? <span className="plan-aside plan-delivered">delivered by {it.deliveredBy.map(d => `${d.line} (${d.items.join(', ')})`).join(' · ')}</span> : null}
        {it.where ? (
          <details className="plan-where"><summary>Where it stands <span className="plan-aside">· the line's own words</span></summary><p>{it.where}</p></details>
        ) : null}
      </div>
      <div className="plan-row-progress" {...(it.progress ? {} : { 'data-empty': '' })}><Progress p={it.progress} /></div>
      <div className="plan-row-blocked" {...(it.red && it.blocked ? { 'data-tone': 'down' } : {})} {...(it.blocked ? {} : { 'data-empty': '' })}>
        {it.blocked ?? <span className="plan-aside">–</span>}
        {it.blockedSub ? <span className="plan-aside plan-block-sub">{it.blockedSub}</span> : null}
      </div>
      <div className="plan-row-due" {...(it.overdue ? { 'data-tone': 'down' } : {})} {...(it.due ? {} : { 'data-empty': '' })}>{it.due ? (it.overdue ? `overdue · ${it.due}` : it.due) : <span className="plan-aside">–</span>}</div>
      <div className="plan-row-changed" {...(it.changedTitle ? { title: it.changedTitle } : {})}>{it.changed ?? '–'}</div>
    </li>
  )
}

function Rows({ items }: { items: PlanItem[] }) {
  if (!items.length) return <None />
  return (
    <ul className="plan-rows">
      <li className="plan-row plan-row-head" aria-hidden><span>Item</span><span>Progress</span><span>Blocked on</span><span>Due</span><span>Changed</span></li>
      {items.map(it => <Row key={it.id + it.title} it={it} />)}
    </ul>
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

function Handoffs({ value }: { value: HandedOut }) {
  return (
    <Section id="handed-out" name="Handed out" count={value.count ?? undefined}>
      <p className="plan-aside">{HANDOFF_WINDOW}{value.count ? ` ${value.received} received, ${value.sent} sent.` : ''}</p>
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
              {t.cost ? <span className="plan-aside">{t.cost}</span> : null}
              {t.due ? <span {...(t.overdue ? { 'data-tone': 'down' } : {})}>{t.overdue ? 'overdue · ' : 'need by '}{t.due}</span> : null}
            </li>
          ))}</ul>
        </div>
      ))}
    </Section>
  )
}

function LinePlan({ v, sections, days }: { v: LinePlanView; sections?: Block['sections']; days: number }) {
  const t = v.tiles
  const ns = v.notStarted.noCommit.length + v.notStarted.noKey.length
  const content: Record<PlanSectionId, React.ReactNode> = {
    'goal': <>
      <div className="plan-goal" data-plan-section="goal">
        <span className="plan-goal-tag">{v.goalShown ? `Goal ${v.goalShown.id}` : 'Goal'} · the line's own words</span>
        <p className={v.goal ? 'plan-goal-text' : 'plan-goal-text plan-goal-none'}>{v.goal ?? 'none written in the ledger'}</p>
        {v.goals.length > 1 || v.goalShown ? (
          <nav className="plan-goals" aria-label="Goals">
            {v.goalShown ? <a href={v.goalShown.all}>All goals</a> : null}
            {v.goals.map(g => (
              <a key={g.id} href={g.href} {...(v.goalShown?.id === g.id ? { 'aria-current': 'page' as const } : {})} title={g.title}><b>{g.id}</b> {g.title} <span className="plan-aside">· {g.items}</span></a>
            ))}
          </nav>
        ) : null}
      </div>
    </>,
    'tiles': <div data-plan-section="tiles">
      <div className="plan-heroes">
        <div className="plan-hero" title="Items done, by the ledger's rule (items-v2): an item counts only when all of it is done">
          <span className="plan-hero-num">{v.bar.percent == null ? '–' : `${v.bar.percent}%`}</span>
          <span className="plan-hero-label">items done <span className="plan-aside">· {v.bar.percentOf}</span></span>
        </div>
        {v.bar.commits ? (
          <div className="plan-hero plan-hero-second" data-testid="plan-landed" title="Work landed: of every commit the items' Work keys name, how many have reached PROD (or were applied), done items or not">
            <span className="plan-hero-num">{landedPercent(v.bar.commits)}%</span>
            <span className="plan-hero-label">work landed <span className="plan-aside">· {v.bar.commits.done} of {v.bar.commits.total} commits on PROD</span></span>
          </div>
        ) : null}
      </div>
      <Bar bar={v.bar} />
      <div className="plan-tiles">
        <Tile label="Scope" value={String(t.scope)} of="items" />
        <Tile label="In progress" value={String(t.inProgress)} {...(t.overdue ? { of: `${t.overdue} overdue`, tone: 'down' as const } : {})} />
        <Tile label="Waiting" value={String(t.waiting)} {...(t.waitingOnYou ? { of: `${t.waitingOnYou} on you`, tone: 'down' as const } : t.waitingOnYou == null ? { of: 'on you: not read' } : {})} />
        <Tile label="Not started" value={String(t.notStarted)} />
      </div>
      {v.stuck ? <p className="plan-aside plan-stuck">{v.stuck}</p> : null}
      {v.lineNote && !('missing' in v.lineNote) ? (
        <aside className="plan-line-note" aria-label="Line's note" title={v.lineNote.caveat}>
          <span className="plan-aside">{v.lineNote.byline}{v.lineNote.stale ? <span data-tone="down"> · older than the line's last change</span> : null}</span>
          <p>{v.lineNote.text}</p>
        </aside>
      ) : null}
      <details className="plan-more">
        <summary>How it is measured <span className="plan-aside">· standards met {t.standardsMet} of {t.standards} · measured by the system {v.measured.reading + v.measured.commits + v.measured.items} of {v.measured.reading + v.measured.commits + v.measured.items + v.measured.self + v.measured.none} open</span></summary>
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
    </div>,
    'needs-you': <>
      <Section id="needs-you" name="Needs you" count={v.needsYou.length || undefined}><Asks asks={v.needsYou} /></Section>
      {v.noCard.length ? <Section name="Says it waits on the Owner, no card" count={v.noCard.length}><Asks asks={v.noCard} /></Section> : null}
    </>,
    'in-progress': <>
      <Section id="in-progress" name="In progress" count={v.inProgress.length ? `${v.inProgressParts.inProgress} in progress · ${v.inProgressParts.waiting} waiting` : undefined}><Rows items={v.inProgress} /></Section>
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
    'handed-out': <Handoffs value={v.handedOut} />,
    'debt': <>
      <Section id="debt" name="Debt"><None text="not measured (why below)" /></Section>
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
  return (
    <div className="plan">
      <p className="plan-head plan-aside">{v.line}{v.goalShown ? ` · ${v.goalShown.id} only` : ''} · ledger last written {v.lastWrite ? new Date(v.lastWrite).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT' : '–'}</p>
      {PLAN_SECTIONS.filter(id => v.part == null || v.part.includes(id)).map(id => (
        <Fragment key={id}>
          {content[id]}
          {sections?.find(s => s.id === id)?.agentNotes?.map(note => <NoteView key={note.id} note={note} days={days} />)}
        </Fragment>
      ))}
    </div>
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

export function PlanDrawing({ plan, sections, days = 7 }: { plan: PlanView; sections?: Block['sections']; days?: number }) {
  return plan.kind === 'line' ? <LinePlan v={plan} sections={sections} days={days} /> : <LinesPlan v={plan} />
}
