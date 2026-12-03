import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { LetterRow } from '@bifrost/ui/communication'
import { useEngineLive } from '@/api/engineLive'
import { fetchSeatStatuses } from '@/api/seatStatus'
import { WORKFORCE_REFRESH_MS, fetchWorkforce } from '@/api/workforce'
import { engineLettersOn, fetchLetters, lettersQueryKey, lettersSince } from '@/domains/coordination/communication/letters'
import { useLiveInterval } from '@/domains/foundation/bus/liveRefresh'
import { useAgentThreads } from '@/hooks/useAgentThreads'
import { crewHref } from '@/lib/shell/inbox/inboxFromReads'
import { liveFrameOn, paneFrameOn } from '@/lib/shell/loopFrame'
import { ago } from '@/pages/shell/progress/attemptActionWords'
import {
  addressBook, chainOf, crewOf, initials, isAsk, isSystem, lettersOf, openAsk, pairCounts, partners,
  type Dept, type Person,
} from './crewModel'
import './crew.css'

/*
 * Crew as one page (LANE-UIDESIGN): the org on the left like a list of sessions (domains, each lead with the people
 * it brought in under it), and on the right the chosen person's desk: who and how they are now, what they are on,
 * their letters in and out, and who they work with. "Everyone" shows who writes to whom. Reads: workforce (people),
 * letters (7 days), agent threads (live turn), seat statuses (each line's own report).
 * In the live frame the frame's sidebar is the list (everyone on the roster is a row there), so the page is the desk
 * alone, full width, and follows the address the sidebar sets.
 */

const EVERYONE = '*'
const KIND: Record<string, string> = { owner: 'Seat', contract: 'Contract', temporary: 'Temporary', outside: 'Outside' }
const AWAKE: Record<string, [string, string]> = { awake: ['ok', 'Awake'], asleep: ['mute', 'Asleep'], unknown: ['warn', 'Not known'] }
const LIVE: Record<string, [string, string]> = {
  in_turn: ['ok', 'Working'], waiting_owner: ['warn', 'Waiting on you'], idle: ['mute', 'Idle'], silent: ['mute', 'Silent'],
  host_lost: ['warn', 'Host lost'], superseded: ['mute', 'Superseded'],
}
type Filter = 'all' | 'people' | 'system' | 'waiting'
const FILTERS: [Filter, string][] = [['all', 'All'], ['people', 'People'], ['system', 'System'], ['waiting', 'Waiting']]

function whoFromHash(): string | null {
  const q = window.location.hash.split('?')[1] ?? ''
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
  const engineLive = useEngineLive()
  const viaEngine = engineLettersOn(engineLive.data)
  const since = useMemo(() => lettersSince(), [])
  const wf = useQuery({ queryKey: ['catalog', 'workforce'], queryFn: ({ signal }) => fetchWorkforce(signal), refetchInterval: WORKFORCE_REFRESH_MS, retry: false })
  const letters = useQuery({ queryKey: [...lettersQueryKey(viaEngine), since], queryFn: ({ signal }) => fetchLetters(viaEngine, since, signal), refetchInterval: 60_000, retry: false, enabled: !engineLive.isLoading })
  const threads = useAgentThreads()
  const statusInterval = useLiveInterval(30_000)
  const statuses = useQuery({ queryKey: ['seat-statuses'], queryFn: fetchSeatStatuses, refetchInterval: statusInterval, retry: false })

  const allLetters = useMemo(() => letters.data?.letters ?? [], [letters.data])
  const depts = useMemo(() => (wf.data ? crewOf(wf.data, allLetters, threads.data?.threads ?? [], statuses.data ?? []) : []), [wf.data, allLetters, threads.data, statuses.data])
  const people = useMemo(() => depts.flatMap(d => d.people), [depts])
  const book = useMemo(() => addressBook(people), [people])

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

  if (wf.isError) return <p role="alert" className="crew-error">The crew could not be read: {wf.error instanceof Error ? wf.error.message : String(wf.error)}</p>
  if (!wf.data) return <p className="crew-loading">Reading the crew…</p>

  const readNotes = [
    letters.isError ? `Letters could not be read: ${letters.error instanceof Error ? letters.error.message : String(letters.error)}` : null,
    threads.isError ? 'Agent turns could not be read.' : null,
    statuses.isError ? 'Line reports could not be read.' : null,
  ].filter(Boolean) as string[]

  return (
    <div className="crew" data-desk={desk ? 'on' : 'off'} data-listed={listed ? 'frame' : undefined} data-testid="crew-page">
      {listed ? null : <Side depts={depts} who={who} choose={choose} letters={allLetters} book={book} />}
      <div className="crew-main">
        {readNotes.length > 0 && <p role="status" className="crew-note">{readNotes.join(' ')}</p>}
        {person
          ? <Desk key={person.seat} p={person} people={people} letters={allLetters} book={book} now={now} choose={choose} back={() => setDesk(false)} />
          : <Everyone people={people} letters={allLetters} book={book} now={now} choose={choose} back={() => setDesk(false)} readAt={wf.data.read_at} />}
      </div>
    </div>
  )
}

/* ---------- left: the org as a list ---------- */

function Side({ depts, who, choose, letters, book }: { depts: Dept[]; who: string; choose: (s: string) => void; letters: LetterRow[]; book: Map<string, Person> }) {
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
        <span className="crew-rt"><b>Everyone</b><small>Who writes to whom · {letters.length} letters in 7 days</small></span>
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
              <span className="crew-dn">{d.people.length ? `${d.awake}/${d.people.length}` : 'No one'}</span>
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

function Thread({ p, letters, book, now, choose, filter, withSeat }: { p: Person; letters: LetterRow[]; book: Map<string, Person>; now: number; choose: (s: string) => void; filter: Filter; withSeat: string | null }) {
  const box = useRef<HTMLDivElement>(null)
  const mine = new Set([p.seat, p.thread, ...p.addresses].filter(Boolean) as string[])
  let rows = lettersOf(p, letters)
  if (withSeat) rows = rows.filter(l => (book.get(mine.has(l.from) ? l.to : l.from)?.seat ?? '') === withSeat)
  if (filter === 'people') rows = rows.filter(l => !isSystem(mine.has(l.from) ? l.to : l.from, book))
  if (filter === 'system') rows = rows.filter(l => isSystem(mine.has(l.from) ? l.to : l.from, book))
  if (filter === 'waiting') rows = rows.filter(openAsk)
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight }, [rows.length, filter, withSeat])
  if (rows.length === 0) return <p className="crew-none">No letters here in the last 7 days.</p>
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
                {o ? <button type="button" onClick={() => choose(o.seat)}>{o.name}</button> : <span className="crew-raw">{sys ? 'System' : other}</span>}
                <span className="crew-t" data-kind={kind}>{kind}</span>
                <time dateTime={l.at} title={l.at}>{ago(l.at, now)}</time>
              </header>
              <p>{l.summary || l.text}</p>
              {openAsk(l) && <span className="crew-w">{out ? 'No answer yet' : 'Waiting for an answer'} · {ago(l.at, now)}</span>}
              {isAsk(l) && l.answered_at && <span className="crew-ok">Answered {ago(l.answered_at, now)}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Desk({ p, people, letters, book, now, choose, back }: { p: Person; people: Person[]; letters: LetterRow[]; book: Map<string, Person>; now: number; choose: (s: string) => void; back: () => void }) {
  const [filter, setFilter] = useState<Filter>('all')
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
            {p.waits_owner && (p.waits_owner.cards + p.waits_owner.questions) > 0 && <span data-tone="warn">Waits on you · {p.waits_owner.cards + p.waits_owner.questions}</span>}
          </p>
          <p className="crew-meta">{KIND[p.kind] ?? p.kind} of {p.domainName}{p.account ? ` · ${p.account}` : ''} · <span className="mono">{p.seat}</span> · last sign {p.lastSign ? ago(p.lastSign, now) : 'never recorded'}{p.awake.unread ? ` · ${p.awake.unread} unread` : ''}</p>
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
            <li data-block={s.waiting_on || p.asksOut.length ? 'on' : undefined}><span>Waiting on</span><b>{s.waiting_on || (p.asksOut.length ? p.asksOut.map(l => book.get(l.to)?.name ?? l.to).join(', ') : 'Nothing')}</b></li>
            <li data-block={p.asksWaiting.length ? 'on' : undefined}><span>Waiting for them</span><b>{p.asksWaiting.length ? `${p.asksWaiting.length} ask${p.asksWaiting.length > 1 ? 's' : ''} · ${[...new Set(p.asksWaiting.map(l => book.get(l.from)?.name ?? l.from))].join(', ')}` : 'Nothing'}</b></li>
          </ol>
        </section>
      ) : (
        <section className="crew-mission empty"><b>{p.doing ? p.doing.title : 'No status reported.'}</b> <small>{p.job ?? (p.doing ? `${p.doing.id} · ${ago(p.doing.updated_at, now)}` : 'This line has not sent a status to the board.')}</small></section>
      )}

      <div className="crew-cols">
        <section className="crew-card crew-convo">
          <h3>Letters · 7 days</h3>
          <div className="crew-fbar" role="group" aria-label="Show">
            {FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>)}
            {withSeat && <button type="button" className="crew-with" onClick={() => setWithSeat(null)}>With {book.get(withSeat)?.name ?? withSeat} ✕</button>}
          </div>
          <Thread p={p} letters={letters} book={book} now={now} choose={choose} filter={filter} withSeat={withSeat} />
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
                      <span className="crew-pn">{r.who?.name ?? r.address}<small>{r.who?.domainName ?? 'Not on the roster'}</small></span>
                      <span className="crew-io" title={`${r.got} received · ${r.sent} sent`}>↙{r.got} ↗{r.sent}</span>
                      <i style={{ '--w': `${Math.round(((r.got + r.sent) / max) * 100)}%` } as CSSProperties} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="crew-foot">Tap a person to see only the letters between the two.</p>
            <div className="crew-org">
              <div><span>Brought in by</span>{lead ? <button type="button" onClick={() => choose(lead.seat)}><Avatar p={lead} size="s" />{lead.name}</button> : <b>{p.invited_by ?? 'Owner'}</b>}</div>
              <div><span>Brought in</span>{kids.length ? kids.map(k => <button key={k.seat} type="button" onClick={() => choose(k.seat)}><Avatar p={k} size="s" />{k.name}</button>) : <b>No one</b>}</div>
            </div>
          </section>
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
    </div>
  )
}

/* ---------- Everyone: who writes to whom ---------- */

function Everyone({ people, letters, book, now, choose, back, readAt }: { people: Person[]; letters: LetterRow[]; book: Map<string, Person>; now: number; choose: (s: string) => void; back: () => void; readAt: string }) {
  const pairs = pairCounts(letters, book)
  const inGraph = people.filter(p => pairs.some(x => x.a === p.seat || x.b === p.seat))
  const W = 520, H = 400, C = { x: W / 2, y: H / 2 }, R = 150
  const pos = new Map(inGraph.map((p, i) => { const a = -Math.PI / 2 + (i / Math.max(1, inGraph.length)) * Math.PI * 2; return [p.seat, { x: C.x + R * Math.cos(a), y: C.y + R * Math.sin(a), c: Math.cos(a) }] }))
  const top = pairs[0]?.n ?? 1
  const waits = letters.filter(openAsk).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const awake = people.filter(p => p.awake.value === 'awake').length
  return (
    <div className="crew-desk">
      <button type="button" className="crew-back" onClick={back}>‹ Crew</button>
      <header className="crew-head">
        <span className="crew-av l all" aria-hidden="true"><b>◎</b></span>
        <div className="crew-hid"><h2>Everyone</h2><p className="crew-meta">{people.length} people · {awake} awake · {letters.length} letters in 7 days · read {ago(readAt, now)}</p></div>
      </header>
      <div className="crew-cols">
        <section className="crew-card">
          <h3>Who writes to whom · 7 days</h3>
          {pairs.length === 0 ? <p className="crew-none">No letters between people in 7 days.</p> : (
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
            <h3>Asks waiting · {waits.length}</h3>
            {waits.length === 0 ? <p className="crew-none">None.</p> : (
              <ul className="crew-asks">
                {waits.slice(0, 20).map(l => { const f = book.get(l.from), t = book.get(l.to)
                  return <li key={l.message_id}><b>{f ? <button type="button" onClick={() => choose(f.seat)}>{f.name}</button> : l.from} → {t ? <button type="button" onClick={() => choose(t.seat)}>{t.name}</button> : l.to}</b><small>{l.summary || l.text}</small><small>{ago(l.at, now)}</small></li> })}
              </ul>
            )}
          </section>
          <section className="crew-card">
            <h3>Busiest pairs</h3>
            {pairs.length === 0 ? <p className="crew-none">None.</p> : (
              <ul className="crew-asks">{pairs.slice(0, 8).map(x => <li key={`${x.a}|${x.b}`}><b><button type="button" onClick={() => choose(x.a)}>{book.get(x.a)?.name ?? x.a}</button> ↔ <button type="button" onClick={() => choose(x.b)}>{book.get(x.b)?.name ?? x.b}</button></b><small>{x.n} letters</small></li>)}</ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
