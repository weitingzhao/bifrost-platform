import { usageOf, type ThreadsRead } from './usageModel'
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { LetterRow } from '@bifrost/ui/communication'
import { ModelTag } from '@bifrost/ui'
import { isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { crewHref } from '@/lib/shell/inbox/inboxFromReads'
import { askToSignIn } from '@/lib/shell/signIn'
import type { Workforce } from '@/api/workforce'
import { liveFrameOn, paneFrameOn } from '@/lib/shell/loopFrame'
import { ago } from '@/pages/shell/progress/attemptActionWords'
import {
  chainOf, initials, isAsk, isSystem, lettersOf, nameAt, openAsk, pairCounts, partners,
  type Dept, type Person,
} from './crewModel'
import { useCrew } from './useCrew'
import { useSaid } from './useSaid'
import { chatBlocks, markdown, toolsSummary, type ChatBlock, type Inline } from './saidChat'
import './crew.css'

// The seat card (plan, domain lights, what the card says it owns and keeps, reviews, letters) sits in the person's own
// page, beside or under the desk as the page's width allows; it was a rail of its own that opened over the page.
// Loaded lazily: the Crew list module imports this page.
const SeatCard = lazy(() => import('@/components/shell/live/CrewSidebar').then(m => ({ default: m.SeatCard })))

/*
 * Crew as one page (LANE-UIDESIGN): the org on the left like a list of sessions (domains, each lead with the people
 * it brought in under it), and on the right the chosen person's desk: who and how they are now, what they are on,
 * their letters in and out, and who they work with. "Everyone" shows who writes to whom. Reads: workforce (people),
 * letters (7 days), agent threads (live turn), seat statuses (each line's own report).
 * In the live frame the frame's sidebar holds this same org list (CrewRoster), so the page is the desk alone, full
 * width, and follows the address the sidebar sets.
 */

export const EVERYONE = '*'
const KIND: Record<string, string> = { owner: 'Seat', contract: 'Contract', temporary: 'Temporary', outside: 'Outside' }
const AWAKE: Record<string, [string, string]> = { awake: ['ok', 'Awake'], asleep: ['mute', 'Asleep'], unknown: ['warn', 'Not known'] }
const LIVE: Record<string, [string, string]> = {
  in_turn: ['ok', 'Working'], waiting_owner: ['warn', 'Waiting on you'], idle: ['mute', 'Idle'], silent: ['mute', 'Silent'],
  host_lost: ['warn', 'Host lost'], superseded: ['mute', 'Superseded'],
}
/** The mailbox by box: got from people, sent, asks open either way, notices from the platform. */
type Filter = 'inbox' | 'sent' | 'waiting' | 'system'
const FILTERS: [Filter, string][] = [['inbox', 'Inbox'], ['sent', 'Sent'], ['waiting', 'Waiting'], ['system', 'System']]

export function whoFromHash(hash = window.location.hash): string | null {
  const q = hash.split('?')[1] ?? ''
  return new URLSearchParams(q).get('who')
}
/** Live frame (not a pane beside, which has no sidebar): the sidebar lists the people. */
const sidebarLists = () => liveFrameOn() && !paneFrameOn()

function writeWho(seat: string | null) {
  if (sidebarLists()) {
    // A new address, not a replaced one: the sidebar follows it and Back returns to the last person.
    const href = crewHref(seat)
    if (window.location.hash !== href) window.location.hash = href.slice(1)
    return
  }
  const [path, q = ''] = window.location.hash.split('?')
  const p = new URLSearchParams(q)
  if (seat) p.set('who', seat)
  else p.delete('who')
  const s = p.toString()
  window.history.replaceState(null, '', `${path || '#crew'}${s ? '?' + s : ''}`)
}

function Avatar({ p, size = '' }: { p: Pick<Person, 'name' | 'awake'>; size?: '' | 's' | 'l' }) {
  return <span className={`crew-av ${size}`} data-tone={(AWAKE[p.awake.value] ?? AWAKE.unknown)[0]} aria-hidden="true"><b>{initials(p.name)}</b><i /></span>
}

export function CrewPage() {
  const now = Date.now()
  const { wf, letters, threads, statuses, allLetters, lettersUnread, depts, people, book, names } = useCrew()

  const [listed] = useState(sidebarLists)
  const [who, setWho] = useState<string>(() => whoFromHash() ?? EVERYONE)
  const [desk, setDesk] = useState(() => listed || whoFromHash() != null) // under 900 px: the list first, then the desk
  useEffect(() => {
    const on = () => setWho(whoFromHash() ?? EVERYONE)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const choose = (seat: string) => { setWho(seat); setDesk(true); writeWho(seat === EVERYONE ? null : seat) }
  const person = who === EVERYONE ? null : people.find(p => p.seat === who) ?? null

  if (wf.isError && isSignedOutError(wf.error)) return (
    <div className="crew-error" data-signed-out="on"><b>Sign in to see the crew.</b> <span>Who is on which line, and their letters, are read with your viewer token.</span> <button type="button" onClick={askToSignIn}>Sign in</button></div>
  )
  if (wf.isError) return <p role="alert" className="crew-error">The crew could not be read: {wf.error instanceof Error ? wf.error.message : String(wf.error)}</p>
  if (!wf.data) return <p className="crew-loading">Reading the crew…</p>

  // A read that failed leads the page; what the platform does not measure yet sits with the sources at the foot.
  // A failed read is never shown as zero or tucked away (LAW-8 二): the workforce read's own "not read" notes lead too.
  const wfNotes = splitWorkforceNotes(wf.data.notes ?? [])
  const ledgerUnread: LedgerRead = wfNotes.failed.some(n => /ledger/i.test(n)) ? 'error' : wfNotes.pending.some(n => /ledger/i.test(n)) ? 'late' : 'ok'
  const readErrors = [
    awakeUnread(people),
    ...wfNotes.failed,
    letters.isError ? `Letters could not be read: ${letters.error instanceof Error ? letters.error.message : String(letters.error)}` : null,
    threads.isError ? 'Agent turns could not be read.' : null,
    statuses.isError ? 'Line reports could not be read.' : null,
  ].filter(Boolean) as string[]
  const readNotes = wfNotes.read

  return (
    <div className="crew" data-desk={desk ? 'on' : 'off'} data-listed={listed ? 'frame' : undefined} data-testid="crew-page">
      {listed ? null : <CrewRoster depts={depts} who={who} choose={choose} letters={allLetters} unread={lettersUnread} book={book} />}
      <div className="crew-main">
        {readErrors.length > 0 && <div role="status" className="crew-note">{readErrors.map(n => <p key={n}>{n}</p>)}</div>}
        {wfNotes.pending.length > 0 && <div className="crew-note" data-pending="on">{wfNotes.pending.map(n => <p key={n}>{n}</p>)}</div>}
        {person
          ? <Desk key={person.seat} p={person} ledgerUnread={ledgerUnread} threadsRead={threads.isError ? 'error' : threads.data ? 'ok' : 'loading'} people={people} letters={allLetters} book={book} names={names} now={now} choose={choose} back={() => setDesk(false)} />
          : <Everyone people={people} letters={allLetters} unread={lettersUnread} book={book} names={names} now={now} choose={choose} back={() => setDesk(false)} readAt={wf.data.read_at} />}
        <Sources wf={wf.data} now={now} lettersRead={!lettersUnread} notes={readNotes} />
      </div>
    </div>
  )
}

/* ---------- left: the org as a list ---------- */

/** The org as a list: the Crew page's own left column, and in the live frame the sidebar's People on Crew. */
export function CrewRoster({ depts, who, choose, letters, unread = false, book }: { depts: Dept[]; who: string; choose: (s: string) => void; letters: LetterRow[]; unread?: boolean; book: Map<string, Person> }) {
  const [q, setQ] = useState('')
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const chosen = depts.flatMap(d => d.people).find(p => p.seat === who)
  const links = useMemo(() => new Map(chosen ? partners(chosen, letters, book).filter(r => r.who).map(r => [r.who!.seat, r.got + r.sent]) : []), [chosen, letters, book])
  const asks = letters.filter(openAsk).length
  const hit = (p: Person) => !q || `${p.name} ${p.seat} ${p.doing?.title ?? ''} ${p.status?.doing ?? ''}`.toLowerCase().includes(q.toLowerCase())
  return (
    <nav className="crew-side" aria-label="Crew">
      <input className="crew-q" type="search" value={q} onChange={e => setQ(e.currentTarget.value)} placeholder="Search people and work" aria-label="Search people and work" />
      <button type="button" className="crew-row crew-all" aria-current={who === EVERYONE} onClick={() => choose(EVERYONE)}>
        <span className="crew-av all" aria-hidden="true"><b>◎</b></span>
        <span className="crew-rt"><b>Everyone</b><small>Who writes to whom · {unread ? 'letters not read' : `${letters.length} letters in 7 days`}</small></span>
        {asks > 0 && <span className="crew-badge" title={`${asks} asks waiting for an answer`}>{asks}</span>}
      </button>
      {depts.map(d => {
        const shown = d.people.filter(hit)
        if (q && shown.length === 0) return null
        const open = !closed.has(d.id) || q !== ''
        return (
          <section key={d.id} className="crew-dept" data-hub={d.id === 'station' ? 'on' : undefined}>
            <button type="button" className="crew-dh" aria-expanded={open} onClick={() => setClosed(c => { const n = new Set(c); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n })}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span><b>{d.name}</b>{d.id === 'station' && <em>Coordinates</em>}
              <span className="crew-dn">{d.people.length ? `${d.people.every(p => p.awake.value === 'unknown') ? '?' : d.awake}/${d.people.length}` : 'No one'}</span>
            </button>
            {open && shown.map(p => {
              const n = links.get(p.seat)
              return (
                <button key={p.seat} type="button" className="crew-row" style={{ '--d': p.depth } as CSSProperties} aria-current={who === p.seat} onClick={() => choose(p.seat)}>
                  <Avatar p={p} />
                  <span className="crew-rt"><b>{p.name}</b><small>{p.doing?.title ?? p.status?.doing ?? p.job ?? (AWAKE[p.awake.value] ?? AWAKE.unknown)[1]}</small></span>
                  {n != null && <span className="crew-link" title={`${n} letters with ${chosen!.name}`}>↔ {n}</span>}
                  {p.asksWaiting.length > 0 && <span className="crew-badge" title={`${p.asksWaiting.length} asks waiting for an answer`}>{p.asksWaiting.length}</span>}
                </button>
              )
            })}
          </section>
        )
      })}
    </nav>
  )
}

/* ---------- right: one person's desk ---------- */

const EMPTY: Record<Filter, string> = {
  inbox: 'No letters from people in the last 7 days.', sent: 'Sent no letters in the last 7 days.',
  waiting: 'No asks open either way.', system: 'No platform notices in the last 7 days.',
}

/** Which box a letter is in, for this person: system notices only in System; an open ask in Waiting as well. */
export function inBox(f: Filter, l: LetterRow, mine: Set<string>, book: Map<string, Person>): boolean {
  const out = mine.has(l.from)
  const sys = isSystem(out ? l.to : l.from, book)
  if (f === 'system') return sys
  if (f === 'waiting') return openAsk(l)
  if (sys) return false
  return f === 'sent' ? out : !out
}

/** Read state as the mailbox keeps it: read_at is when the addressee acknowledged the letter. */
export function readWords(l: LetterRow, out: boolean, now: number): string {
  if (l.read_at) return out ? `Read by them ${ago(l.read_at, now)}` : `Read ${ago(l.read_at, now)}`
  return out ? 'Not read by them yet' : `Unread · ${ago(l.at, now)}`
}

/** Counts for the box buttons: [all, unread] for this person. */
function boxCounts(p: Person, letters: LetterRow[], book: Map<string, Person>): Record<Filter, [number, number]> {
  const mine = new Set([p.seat, p.thread, ...p.addresses].filter(Boolean) as string[])
  const rows = lettersOf(p, letters)
  const c = (f: Filter): [number, number] => { const r = rows.filter(l => inBox(f, l, mine, book)); return [r.length, r.filter(l => !l.read_at).length] }
  return { inbox: c('inbox'), sent: c('sent'), waiting: c('waiting'), system: c('system') }
}

function Thread({ p, letters, book, names, now, choose, filter, withSeat }: { p: Person; letters: LetterRow[]; book: Map<string, Person>; names?: Map<string, string>; now: number; choose: (s: string) => void; filter: Filter; withSeat: string | null }) {
  const box = useRef<HTMLDivElement>(null)
  const mine = new Set([p.seat, p.thread, ...p.addresses].filter(Boolean) as string[])
  let rows = lettersOf(p, letters)
  if (withSeat) rows = rows.filter(l => (book.get(mine.has(l.from) ? l.to : l.from)?.seat ?? '') === withSeat)
  rows = rows.filter(l => inBox(filter, l, mine, book))
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight }, [rows.length, filter, withSeat])
  if (rows.length === 0) return <p className="crew-none">{EMPTY[filter]}</p>
  return (
    <div className="crew-thread" ref={box}>
      {rows.map(l => {
        const out = mine.has(l.from)
        const other = out ? l.to : l.from
        const o = book.get(other)
        const sys = isSystem(other, book)
        const kind = l.type ?? l.kind
        return (
          <div key={l.message_id} className="crew-msg" data-out={out ? 'on' : undefined} data-sys={sys ? 'on' : undefined}>
            {!out && (o ? <button type="button" className="crew-who" onClick={() => choose(o.seat)} aria-label={`Open ${o.name}`}><Avatar p={o} size="s" /></button> : <span className="crew-av s sys" aria-hidden="true"><b>⚙</b></span>)}
            <div className="crew-bub">
              <header>
                {out && <span>To</span>}
                {o ? <button type="button" onClick={() => choose(o.seat)}>{o.name}</button> : <span className="crew-raw" title={sys ? undefined : other}>{sys ? 'System' : nameAt(other, book, names)}</span>}
                <span className="crew-t" data-kind={kind}>{kind}</span>
                <time dateTime={l.at} title={l.at}>{ago(l.at, now)}</time>
              </header>
              <p>{l.summary || l.text}</p>
              <span className="crew-rd" data-unread={l.read_at ? undefined : 'on'}>{readWords(l, out, now)}</span>
              {openAsk(l) && <span className="crew-w">{out ? 'No answer yet' : 'Waiting for an answer'} · {ago(l.at, now)}</span>}
              {isAsk(l) && l.answered_at && <span className="crew-ok">Answered {ago(l.answered_at, now)}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** The model and harness version the heartbeat reports at session and turn start (station, infra 6ddf38b3); absent until the platform keeps them. */
export const liveModel = (p: Person): { model?: string; harness_version?: string } => (p.live as { model?: string; harness_version?: string } | null) ?? {}

const HARNESS: Record<string, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', human: 'Person' }

/** The person's badge: harness, model and where it runs. A model the beats do not carry is said as not reported. */
function Badge({ p }: { p: Person }) {
  const h = (p.harness || p.live?.vendor || '').toLowerCase()
  const { model, harness_version: version } = liveModel(p)
  return (
    <span className="crew-badge" data-harness={h || undefined} title={[HARNESS[h] ?? h, model, p.live?.host ?? p.account].filter(Boolean).join(' · ')}>
      {h && h !== 'human' ? <ModelTag vendor={model ? undefined : h} model={model} size={14} /> : null}
      <b>{HARNESS[h] ?? (h || 'Harness not known')}{version ? ` ${version}` : ''}</b>
      {model ? null : <span>Model not reported</span>}
      {p.live?.host || p.account ? <span>{p.live?.host ?? p.account}</span> : null}
    </span>
  )
}

/** The session a person's stream is under: the beats' transcript id, else the desktop thread id. */
export const saidSession = (p: Person): string | null => p.live?.session || p.live?.thread || (p.thread ? p.thread.replace(/^thread:/, '') : null)

function Md({ text }: { text: string }) {
  const parts = (xs: Inline[]) => xs.map((x, i) => (x.t === 'b' ? <strong key={i}>{x.s}</strong> : x.t === 'code' ? <code key={i}>{x.s}</code> : <span key={i}>{x.s}</span>))
  return (
    <>
      {markdown(text).map((b, i) => (b.t === 'pre' ? <pre key={i}>{b.s}</pre>
        : b.t === 'p' ? <p key={i}>{parts(b.parts)}</p>
        : b.t === 'ul' ? <ul key={i}>{b.items.map((it, j) => <li key={j}>{parts(it)}</li>)}</ul>
        : <ol key={i}>{b.items.map((it, j) => <li key={j}>{parts(it)}</li>)}</ol>))}
    </>
  )
}

const Masked = ({ on }: { on: boolean }) => (on ? <span className="crew-said-red" title="Something that looked like a secret was masked before it left the machine">Masked</span> : null)

/** One run of tool calls, folded like the harness's chat: what was done in words; open it for each call and what came back. */
function Tools({ b }: { b: Extract<ChatBlock, { kind: 'tools' }> }) {
  const masked = b.steps.some(s => s.redacted)
  return (
    <details className="crew-said-tools">
      <summary><span>{toolsSummary(b.steps)}</span><Masked on={masked} /></summary>
      <ol>
        {b.steps.map((s, i) => (
          <li key={i}>
            <div><b>{toolsSummary([s])}</b>{s.input ? <code>{s.input}</code> : null}</div>
            {s.result ? <pre>{s.result}</pre> : null}
          </li>
        ))}
      </ol>
    </details>
  )
}

/** What the person's session is saying now, from the transcript stream (admin only, kept in memory), laid out like its chat. */
function Saying({ p, now }: { p: Person; now: number }) {
  const said = useSaid(saidSession(p))
  const blocks = useMemo(() => chatBlocks(said.lines), [said.lines])
  const box = useRef<HTMLDivElement>(null)
  // Follow new lines only while the reader is at the bottom; scrolled up to read, the view stays put.
  const atEnd = useRef(true)
  useEffect(() => { if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight }, [said.lines.length])
  const onScroll = () => { const b = box.current; if (b) atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24 }
  const last = said.lines[said.lines.length - 1]
  return (
    <section className="crew-card crew-said" aria-label="Saying now">
      <h3>Saying now {said.demo ? <span className="crew-said-demo" title="Made-up lines, the same for everyone: not this person's session">Demo · not this person</span> : said.live ? <span className="crew-said-live">live</span> : null}{last ? <time className="crew-said-at" dateTime={last.at} title={last.at}>{ago(last.at, now)}</time> : null}</h3>
      {said.gap === 'forbidden' ? <p className="crew-none">Only an admin can read what agents say: a session can carry secrets.</p>
        : said.gap === 'not_heard' ? <p className="crew-none">Nothing heard from this session since the platform last started. It shows here when the session next writes.</p>
        : said.gap === 'error' ? <p className="crew-none">The stream could not be read: {said.message}</p>
        : blocks.length === 0 ? <p className="crew-none">{p.thread || p.live ? 'Listening…' : 'No session to listen to.'}</p>
        : (
          <div className="crew-said-chat" ref={box} onScroll={onScroll}>
            {blocks.map(b => (b.kind === 'tools' ? <Tools key={b.key} b={b} />
              : b.kind === 'typed' ? <div key={b.key} className="crew-said-typed" title={b.at}><Md text={b.text} /><Masked on={b.redacted} /></div>
              : <div key={b.key} className="crew-said-prose"><Md text={b.text} /><Masked on={b.redacted} /></div>))}
          </div>
        )}
      <p className="crew-foot">From the session's own transcript, masked before it left the machine. Kept in memory only: a platform restart starts it again from then.</p>
    </section>
  )
}

/** Tokens the person's session used, its client's own count at its last turn end (GET /api/v1/agent/threads usage). */
function Tokens({ p, now, read }: { p: Person; now: number; read: ThreadsRead }) {
  const u = usageOf(p.live, read)
  return <section className="crew-card crew-tokens" aria-label="Tokens used">
    <h3>Tokens used{u.state === 'read' ? <time className="crew-said-at" dateTime={u.at} title={u.at}>{ago(u.at, now)}</time> : null}</h3>
    {u.state === 'none' ? <p className="crew-none">{u.why}</p> : <>
      {u.rows.map(r => <div key={r.window} className="crew-tok">
        <span>{r.window}</span>
        {r.measured ? <dl>{r.cells.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : <p className="crew-none">Not measured</p>}
      </div>)}
      <p className="crew-foot">{u.limit}{u.account ? ` · account ${u.account}` : ' · account not on the roster'}</p>
    </>}
  </section>
}

function Desk({ p, ledgerUnread = 'ok', threadsRead = 'ok', people, letters, book, names, now, choose, back }: { p: Person; ledgerUnread?: LedgerRead; threadsRead?: ThreadsRead; people: Person[]; letters: LetterRow[]; book: Map<string, Person>; names?: Map<string, string>; now: number; choose: (s: string) => void; back: () => void }) {
  const [filter, setFilter] = useState<Filter>('inbox')
  const counts = boxCounts(p, letters, book)
  const [withSeat, setWithSeat] = useState<string | null>(null)
  const pr = partners(p, letters, book)
  const lead = p.invited_by ? people.find(x => x.seat === p.invited_by) : undefined
  const kids = people.filter(x => x.invited_by === p.seat)
  const [aw, awWord] = AWAKE[p.awake.value] ?? AWAKE.unknown
  const live = p.live ? LIVE[p.live.status] ?? ['mute', p.live.status] : null
  const s = p.status
  const max = pr[0] ? pr[0].got + pr[0].sent : 1
  return (
    <div className="crew-desk">
      <button type="button" className="crew-back" onClick={back}>‹ Crew</button>
      <header className="crew-head">
        <Avatar p={p} size="l" />
        <div className="crew-hid">
          <p className="crew-path"><span>Owner</span>{chainOf(p, people).map(x => <span key={x.seat}><i>›</i><button type="button" onClick={() => choose(x.seat)}>{x.name}</button></span>)}</p>
          <h2>{p.name}</h2>
          <p className="crew-chips">
            {live ? <span data-tone={live[0]} className="crew-live">{live[1]}{p.live!.status === 'in_turn' && p.live!.in_turn_seconds > 59 ? ` · ${Math.round(p.live!.in_turn_seconds / 60)} min` : ''}</span> : <span data-tone={aw}>{awWord}</span>}
            {p.live?.tool && <span className="crew-tool">{p.live.tool}</span>}
            <Badge p={p} />
            {p.waits_owner && (p.waits_owner.cards + p.waits_owner.questions) > 0 && <span data-tone="warn">Waits on you · {p.waits_owner.cards + p.waits_owner.questions}</span>}
          </p>
          <p className="crew-meta">{p.display_from && p.display_from !== 'roster' ? <span className="crew-unreg" title="The roster has no display name for this seat yet">Name not on the roster · </span> : null}{p.standing === 'task' ? 'Task' : KIND[p.kind] ?? p.kind}{p.domainId === 'outside' ? '' : ` of ${p.domainName}`}{p.account ? ` · ${p.account}` : ''} · <span className="mono">{p.seat}</span> · last sign {p.lastSign ? ago(p.lastSign, now) : 'never recorded'}{p.awake.unread ? ` · ${p.awake.unread} unread` : ''}</p>
        </div>
      </header>

      {s ? (
        <section className="crew-mission" aria-label="What they are on">
          <div className="crew-goal">
            <span>Goal</span><b>{s.goal || '–'}</b>
            {Number.isFinite(s.percent) && <><div className="crew-pbar" role="progressbar" aria-label="Goal progress" aria-valuenow={s.percent} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(0, Math.min(100, s.percent))}%` }} /></div><small>{s.percent}% · {s.percent_basis || 'their own report'}</small></>}
            <small>Reported {ago(s.at, now)}{s.stale ? ' · stale' : ''}</small>
          </div>
          <ol className="crew-steps">
            <li data-now="on"><span>Doing</span><b>{s.doing || '–'}</b>{p.doing && <small>{p.doing.id} · {ago(p.doing.updated_at, now)}</small>}</li>
            <li><span>Next</span><b>{s.next || '–'}</b></li>
            <li data-block={s.waiting_on || p.asksOut.length ? 'on' : undefined}><span>Waiting on</span><b>{s.waiting_on || (p.asksOut.length ? p.asksOut.map(l => nameAt(l.to, book, names)).join(', ') : 'Nothing')}</b></li>
            <li data-block={p.asksWaiting.length ? 'on' : undefined}><span>Waiting for them</span><b>{p.asksWaiting.length ? `${p.asksWaiting.length} ask${p.asksWaiting.length > 1 ? 's' : ''} · ${[...new Set(p.asksWaiting.map(l => nameAt(l.from, book, names)))].join(', ')}` : 'Nothing'}</b></li>
          </ol>
        </section>
      ) : (
        <section className="crew-mission empty" aria-label="Working on">
          <span>Working on</span>
          <b>{p.doing ? p.doing.title : p.job ?? (ledgerUnread === 'error' ? 'Ledger not read: open work unknown.' : ledgerUnread === 'late' ? 'Ledger not read yet: open work fills in on the next rebuild.' : 'Nothing open on its ledger.')}</b>
          <small>{p.doing ? `${p.doing.id} · updated ${ago(p.doing.updated_at, now)} · from its ledger` : p.job ? 'The job it was brought in for' : 'Its ledger has no open item, and it has sent no status.'}</small>
        </section>
      )}

      <div className="crew-cols">
        <Saying p={p} now={now} />
        <section className="crew-card crew-convo">
          <h3>Mailbox · 7 days</h3>
          <p className="crew-sub">Letters the lines send each other through the platform mailbox, not their chat.</p>
          <div className="crew-fbar" role="group" aria-label="Box">
            {FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label} <small>{counts[k][0]}{k !== 'sent' && counts[k][1] ? ` · ${counts[k][1]} unread` : ''}</small></button>)}
            {withSeat && <button type="button" className="crew-with" onClick={() => setWithSeat(null)}>With {book.get(withSeat)?.name ?? withSeat} ✕</button>}
          </div>
          <Thread p={p} letters={letters} book={book} names={names} now={now} choose={choose} filter={filter} withSeat={withSeat} />
        </section>
        <div className="crew-rail">
          <section className="crew-card">
            <h3>Works with · {pr.length}</h3>
            {pr.length === 0 ? <p className="crew-none">No letters with people in 7 days.</p> : (
              <ul className="crew-pairs">
                {pr.slice(0, 10).map(r => (
                  <li key={r.address}>
                    <button type="button" aria-pressed={withSeat === (r.who?.seat ?? r.address)} onClick={() => setWithSeat(w => (w === (r.who?.seat ?? r.address) ? null : r.who?.seat ?? r.address))}>
                      {r.who ? <Avatar p={r.who} size="s" /> : <span className="crew-av s" aria-hidden="true"><b>?</b></span>}
                      <span className="crew-pn">{r.who?.name ?? nameAt(r.address, book, names)}<small>{r.who?.domainName ?? 'Not on the roster'}</small></span>
                      <span className="crew-io" title={`${r.got} received · ${r.sent} sent`}>↙{r.got} ↗{r.sent}</span>
                      <i style={{ '--w': `${Math.round(((r.got + r.sent) / max) * 100)}%` } as CSSProperties} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="crew-foot">Tap a person to see only the letters between the two.</p>
            <div className="crew-org">
              {p.reports_to !== undefined || p.reports_to_from ? <div><span>Reports to</span>{(() => { const r = p.reports_to ? people.find(x => x.seat === p.reports_to) : undefined
                return r ? <button type="button" onClick={() => choose(r.seat)}><Avatar p={r} size="s" />{r.name}{p.reports_to_from && p.reports_to_from !== 'roster' ? <small> · from {p.reports_to_from === 'works_for' ? 'works for' : 'who opened it'}</small> : null}</button> : <b>{p.reports_to ?? 'No one (top)'}</b> })()}</div> : null}
              <div><span>Brought in by</span>{lead ? <button type="button" onClick={() => choose(lead.seat)}><Avatar p={lead} size="s" />{lead.name}</button> : <b>{p.invited_by ?? 'Owner'}</b>}</div>
              <div><span>Brought in</span>{kids.length ? kids.map(k => <button key={k.seat} type="button" onClick={() => choose(k.seat)}><Avatar p={k} size="s" />{k.name}</button>) : <b>No one</b>}</div>
            </div>
          </section>
          <Tokens p={p} now={now} read={threadsRead} />
          <section className="crew-card">
            <h3>Charter and job</h3>
            <dl className="crew-dl">
              <dt>Charter</dt><dd>{s?.charter ?? 'Not stated'}</dd>
              <dt>Job</dt><dd>{p.job ?? p.doing?.title ?? 'None on the ledger'}</dd>
              <dt>Since</dt><dd>{p.since ? ago(p.since, now) : 'Not recorded'}</dd>
            </dl>
          </section>
        </div>
      </div>
      {/* Full width under the two columns: in the 300px rail it ran about 2700px tall beside an empty page. */}
      <Suspense fallback={null}><SeatCard seat={p.seat} /></Suspense>
    </div>
  )
}

/** Whether the ledgers behind a person's open work were read: ok, failed, or not yet (a cold rebuild after a start). */
export type LedgerRead = 'ok' | 'error' | 'late'

/**
 * The workforce read's notes in three kinds. failed: a source could not be read (leads the page as a read error).
 * pending: a source was not read within the rebuild's wait, so a field is null until the next rebuild (the platform's
 * first rebuild after a start; the people and who is awake are read all the same), said as not read yet, not as a
 * failure and not as zero. read: what is not measured, with the sources at the foot.
 */
export function splitWorkforceNotes(notes: readonly string[]): { failed: string[]; pending: string[]; read: string[] } {
  const out = { failed: [] as string[], pending: [] as string[], read: [] as string[] }
  for (const n of notes) {
    const late = /^(.+?) (?:was|were) not read within [^:]+: (.+?) is null until the next rebuild\.?$/i.exec(n.trim())
    if (late) out.pending.push(`${late[1][0].toUpperCase()}${late[1].slice(1)}: not read yet, ${late[2]} fills in on the next rebuild.`)
    else if (/not read|could not/i.test(n)) out.failed.push(n)
    else out.read.push(n)
  }
  return out
}

/**
 * Whether people are awake comes from the workforce read's sources (beats, reads, commits); where some failed, the
 * people they left Not known are said as not read, with the sources, not shown as a quiet Not known (STG 2026-12-03).
 */
export function awakeUnread(people: readonly Person[]): string | null {
  const hit = people.filter(p => p.awake.value === 'unknown' && (p.awake.sources_failed?.length ?? 0) > 0)
  if (hit.length === 0) return null
  const sources = [...new Set(hit.flatMap(p => p.awake.sources_failed ?? []))].sort()
  return `Whether ${hit.length} ${hit.length === 1 ? 'person is' : 'people are'} awake could not be read: ${sources.join(', ')} failed.`
}

/* ---------- Everyone: who writes to whom ---------- */

/** unread: the letters were not read (none held), so nothing about letters is said as none; the read error is in the page's notes. */
function Everyone({ people, letters, unread = false, book, names, now, choose, back, readAt }: { people: Person[]; letters: LetterRow[]; unread?: boolean; book: Map<string, Person>; names?: Map<string, string>; now: number; choose: (s: string) => void; back: () => void; readAt: string }) {
  const none = (text: string) => <p className="crew-none">{unread ? 'Letters not read.' : text}</p>
  const pairs = pairCounts(letters, book)
  const inGraph = people.filter(p => pairs.some(x => x.a === p.seat || x.b === p.seat))
  const W = 520, H = 400, C = { x: W / 2, y: H / 2 }, R = 150
  const pos = new Map(inGraph.map((p, i) => { const a = -Math.PI / 2 + (i / Math.max(1, inGraph.length)) * Math.PI * 2; return [p.seat, { x: C.x + R * Math.cos(a), y: C.y + R * Math.sin(a), c: Math.cos(a) }] }))
  const top = pairs[0]?.n ?? 1
  const waits = letters.filter(openAsk).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const awake = people.filter(p => p.awake.value === 'awake').length
  const notKnown = people.filter(p => p.awake.value === 'unknown').length
  const awakeText = notKnown && notKnown === people.length ? 'awake not known' : notKnown ? `${awake} awake · ${notKnown} not known` : `${awake} awake`
  return (
    <div className="crew-desk">
      <button type="button" className="crew-back" onClick={back}>‹ Crew</button>
      <header className="crew-head">
        <span className="crew-av l all" aria-hidden="true"><b>◎</b></span>
        <div className="crew-hid"><h2>Everyone</h2><p className="crew-meta">{people.length} people · {awakeText} · {unread ? 'letters not read' : `${letters.length} letters in 7 days`} · read {ago(readAt, now)}</p></div>
      </header>
      <div className="crew-cols">
        <section className="crew-card">
          <h3>Who writes to whom · 7 days</h3>
          {pairs.length === 0 ? none('No letters between people in 7 days.') : (
            <svg className="crew-net" viewBox={`-90 0 ${W + 180} ${H}`} role="img" aria-label="Letters between people: a thicker line is more letters">
              {pairs.map(x => { const a = pos.get(x.a)!, b = pos.get(x.b)!; return <path key={`${x.a}|${x.b}`} d={`M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${C.x} ${C.y} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`} strokeWidth={1 + (x.n / top) * 5} className="crew-e" /> })}
              {inGraph.map(p => { const at = pos.get(p.seat)!; const lx = C.x + (R + 20) * ((at.x - C.x) / R), ly = C.y + (R + 20) * ((at.y - C.y) / R)
                return (
                  <g key={p.seat} className="crew-n" role="button" tabIndex={0} aria-label={p.name} onClick={() => choose(p.seat)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(p.seat) } }}>
                    <circle cx={at.x} cy={at.y} r={14} data-tone={(AWAKE[p.awake.value] ?? AWAKE.unknown)[0]} />
                    <text x={at.x} y={at.y + 4} textAnchor="middle" className="crew-ni">{initials(p.name)}</text>
                    <text x={lx} y={ly + 4} textAnchor={at.c > 0.05 ? 'start' : at.c < -0.05 ? 'end' : 'middle'} className="crew-nl">{p.name}</text>
                  </g>
                ) })}
            </svg>
          )}
          <p className="crew-foot">A thicker line is more letters. Tap a person to open their desk. System notices are left out.</p>
        </section>
        <div className="crew-rail">
          <section className="crew-card">
            <h3>Asks waiting · {unread ? '–' : waits.length}</h3>
            {waits.length === 0 ? none('None.') : (
              <ul className="crew-asks">
                {waits.slice(0, 20).map(l => { const f = book.get(l.from), t = book.get(l.to)
                  return <li key={l.message_id}><b>{f ? <button type="button" onClick={() => choose(f.seat)}>{f.name}</button> : <span title={l.from}>{nameAt(l.from, book, names)}</span>} → {t ? <button type="button" onClick={() => choose(t.seat)}>{t.name}</button> : <span title={l.to}>{nameAt(l.to, book, names)}</span>}</b><small>{l.summary || l.text}</small><small>{ago(l.at, now)}</small></li> })}
              </ul>
            )}
          </section>
          <section className="crew-card">
            <h3>Busiest pairs</h3>
            {pairs.length === 0 ? none('None.') : (
              <ul className="crew-asks">{pairs.slice(0, 8).map(x => <li key={`${x.a}|${x.b}`}><b><button type="button" onClick={() => choose(x.a)}>{book.get(x.a)?.name ?? x.a}</button> ↔ <button type="button" onClick={() => choose(x.b)}>{book.get(x.b)?.name ?? x.b}</button></b><small>{x.n} letters</small></li>)}</ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

/* ---------- where it comes from ---------- */

/** Every number on the page from its source, and what is not collected (LAW-8): said once, under the desk. */
function Sources({ wf, now, lettersRead, notes }: { wf: Workforce; now: number; lettersRead: boolean; notes: string[] }) {
  const r = wf.roster
  return (
    <details className="crew-src">
      <summary>Where this comes from · read {ago(wf.read_at, now)}{notes.length ? ` · ${notes.length} not measured` : ''}</summary>
      {notes.length ? <ul className="crew-src-notes" aria-label="Not measured or not read">{notes.map(n => <li key={n}>{n}</li>)}</ul> : null}
      <dl className="crew-dl">
        <dt>People and departments</dt><dd>{r ? <>The roster <span className="mono">{r.path}</span> in {r.repo} at <span className="mono">{r.commit.slice(0, 8)}</span></> : 'The roster (source not given)'}</dd>
        <dt>Names</dt><dd>The session title each thread reports in its heartbeat; else the roster's seat name</dd>
        <dt>Awake</dt><dd>The newest of heartbeat, mail read and commit within {wf.rule.awake_within_minutes || '–'} minutes</dd>
        <dt>Working on</dt><dd>The open item on each line's ledger</dd>
        <dt>Mailbox</dt><dd>{lettersRead ? 'The platform mailbox, last 7 days; read is when the addressee acknowledged' : 'The platform mailbox: not read this time'}</dd>
        <dt>Not collected</dt><dd>The sessions' own chat: only the Owner's words are kept</dd>
      </dl>
    </details>
  )
}
