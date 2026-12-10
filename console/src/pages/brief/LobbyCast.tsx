import { useCallback, useEffect, useMemo, useState } from 'react'
import { UI_PRESETS } from './blockRegistry'
import { briefCards } from './briefCards'
import { type BriefSources, buildBlocks } from './briefModel'
import { parseBriefHash } from './briefSpec'
import { briefPlan } from './briefText'
import type { CardSummary, CastFact, KindFace as Face } from './cards/cardTypes'
import { KIND_NAME, KindIcon, type LobbyKind } from './cards/KindMark'
import { KindFace } from './cards/KindFace'
import { factsOf, span } from './Cast'
import { useBriefSources } from './useBriefSources'
import './bands.css'
import './cast.css'

/*
 * The lobby by kind: one kind at a time over every domain. The number and the sentence are the kind's over all of
 * them; the domain that wants someone most is drawn large, in the kind's own shape, the same in every domain; the
 * others are a line each, a click from being the large one; the domains with nothing of this kind are named last.
 */

export const LOBBY_KINDS: readonly LobbyKind[] = ['now', 'health', 'build', 'debt', 'history']
export const lobbyKindHref = (k: LobbyKind | 'all') => `#brief${k === 'now' ? '' : `?kind=${k}`}`

/** Where each domain's Now is read and where it opens. */
const NOW_DOMAINS = [
  { id: 'ci', name: 'CI/CD', read: '#brief?b=ci-now@s,ci-stuck@s&line=3-4-verify-release-ci', open: '#brief?preset=ci&band=now' },
  { id: 'lines', name: 'Lines', read: '#brief?b=lines-now@s', open: '#brief?b=lines-now' },
  { id: 'you', name: 'Waiting on you', read: '#brief?b=needs-owner@s', open: '#brief?b=needs-owner' },
] as const
/** Summaries whose Now is above under another name. */
const NOW_HELD = new Set(['ci', 'station', 'approvals'])

type Board = Extract<Face, { kind: 'stations' }>
type DomainNow = { cards: CardSummary[]; why: string | null }

/** One domain's cards, read the way its own page reads them. Draws nothing. */
function DomainReader({ id, address, onRead }: { id: string; address: string; onRead: (id: string, d: DomainNow) => void }) {
  const spec = useMemo(() => parseBriefHash(address), [address])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const reads = useBriefSources(spec, plan)
  const ev = reads.sources.evaluation
  let d: DomainNow | null = null
  if (!reads.waiting && !reads.pending.size && ev !== undefined) {
    try { d = { cards: briefCards(spec, buildBlocks(spec, { ...reads.sources, evaluation: ev, prodRecords: null } as BriefSources))?.cards ?? [], why: null } }
    catch (e) { d = { cards: [], why: e instanceof Error ? e.message : String(e) } }
  }
  const key = d ? JSON.stringify(d) : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says the cards; the array is new every render
  useEffect(() => { if (d) onRead(id, d) }, [id, key, onRead])
  return null
}

/** A domain's one board: its cards' runs, at the first card's stations. */
export function boardOf(cards: readonly CardSummary[]): Board | null {
  const faces = cards.flatMap(c => (c.face?.kind === 'stations' ? [c.face] : []))
  return faces[0] ? { ...faces[0], runs: faces.flatMap(f => f.runs) } : null
}
const count = (b: Board | null, s: Board['runs'][number]['state']) => b?.runs.filter(r => r.state === s).length ?? 0
const worst = (b: Board | null) => [count(b, 'stopped'), Math.max(0, ...(b?.runs ?? []).filter(r => r.state === 'stopped').map(r => r.seconds ?? 0)), count(b, 'moving')]

/** The domains, the one that wants someone most first: the most stopped, then the longest, then the most moving. */
export function byWorst<T extends { board: Board | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => { const x = worst(a.board), y = worst(b.board); return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]! })
}

export function LobbyStrip({ kind, stopped }: { kind: LobbyKind | 'all'; stopped: number }) {
  return (
    <nav className="cast-strip lobby-strip" aria-label="Kinds">
      {LOBBY_KINDS.map(k => (
        <a key={k} href={lobbyKindHref(k)} aria-label={KIND_NAME[k]} {...(k === kind ? { 'aria-current': 'true' as const } : {})}>
          <KindIcon kind={k} /><span className="cast-nm">{KIND_NAME[k]}</span>
          {k === 'now' && k !== kind && stopped ? <span className="cast-dot"><i aria-hidden="true" /><span>{stopped} stopped</span></span> : null}
        </a>
      ))}
      <a className="lobby-all" href={lobbyKindHref('all')} {...(kind === 'all' ? { 'aria-current': 'true' as const } : {})}>All pages</a>
    </nav>
  )
}

const words = (b: Board) => ([['stopped', count(b, 'stopped')], ['moving', count(b, 'moving')], ['waiting', count(b, 'waiting')]] as const).filter(([, n]) => n)

export function LobbyNow({ onStopped }: { onStopped: (n: number) => void }) {
  const [read, setRead] = useState<ReadonlyMap<string, DomainNow>>(new Map())
  const onRead = useCallback((id: string, d: DomainNow) => setRead(m => new Map(m).set(id, d)), [])
  const [picked, setPicked] = useState<string | null>(null)
  const rows = NOW_DOMAINS.map(d => ({ ...d, got: read.get(d.id) ?? null, board: boardOf(read.get(d.id)?.cards ?? []) }))
  const ready = rows.every(r => r.got)
  const first = ready ? byWorst(rows)[0]!.id : null
  // The lead is settled once, when every domain has read: it does not move under the reader.
  useEffect(() => { if (first && !picked) setPicked(first) }, [first, picked])
  const lead = rows.find(r => r.id === picked) ?? null
  const stuck = rows.flatMap(r => (r.board?.runs ?? []).filter(x => x.state === 'stopped').map(x => ({ ...x, domain: r.name }))).sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0))
  useEffect(() => { onStopped(stuck.length) }, [stuck.length, onStopped])
  const moving = rows.reduce((n, r) => n + count(r.board, 'moving'), 0)
  const facts: CastFact[] = factsOf('now', rows.flatMap(r => r.got?.cards ?? [])).filter(f => f.label !== 'Stuck')
  const rest = UI_PRESETS.filter(p => !NOW_HELD.has(p.id)).map(p => p.name)
  return (
    <>
      {NOW_DOMAINS.map(d => <DomainReader key={d.id} id={d.id} address={d.read} onRead={onRead} />)}
      {!lead ? <p className="band-none">Reading the system</p> : <>
        <p className="lobby-now">
          <b {...(stuck.length ? { 'data-tone': 'you' } : {})}>{stuck.length || moving}</b><span className="lobby-now-unit">{stuck.length ? 'stopped' : 'moving'}</span>
          <span className="lobby-now-say">{stuck.length ? `${moving} moving` : 'Nothing is stuck'}</span>
        </p>
        <div className="cast bands" data-lobby="">
          <div className="lobby-now-main">
            <section className="cast-lead" aria-label={lead.name}>
              <header className="cast-lead-h"><span className="kind-name">{lead.name}</span><a className="cast-only" href={lead.open}>Open ›</a></header>
              <div className="cast-body">{lead.board ? <KindFace face={lead.board} most={9} /> : <p className="band-none">Not read: {lead.got?.why ?? lead.got?.cards[0]?.say ?? 'no card'}</p>}</div>
            </section>
            {rows.filter(r => r !== lead).map(r => (
              <button key={r.id} type="button" className="cast-row lobby-row" onClick={() => setPicked(r.id)}>
                <span>{r.name}</span><i />
                <span>{!r.board ? <em>not read</em> : words(r.board).length ? words(r.board).map(([k, n]) => <span key={k} className="lobby-n"><b {...(k === 'stopped' ? { 'data-tone': 'you' } : {})}>{n}</b><em>{r.board!.words?.[k] ?? k}</em></span>) : <em>{r.board.none ?? 'nothing'}</em>}</span>
              </button>
            ))}
            <p className="lobby-none">No Now yet: {rest.join(', ')}</p>
          </div>
          <aside className="cast-rail"><div className="cast-dec"><h3 className="cast-h">Deciding</h3><div className="cast-dec-box">
            {stuck.length ? <div className="cast-fact"><small>Stuck</small>{stuck.slice(0, 4).map(x => <span key={x.id} className="cast-stuck" title={x.title}><b>{x.text}</b><em>{x.domain}</em><em data-tone="you">{span(x.seconds ?? 0)}</em></span>)}</div> : null}
            {facts.map(f => <div key={f.label} className="cast-fact" title={f.title}><small>{f.label}</small><span><b {...(f.tone ? { 'data-tone': f.tone } : /^no(ne| cards)$/.test(f.value) ? { 'data-none': '' } : {})}>{f.value}</b>{f.aside ? <em>{f.aside}</em> : null}</span></div>)}
          </div></div></aside>
        </div>
      </>}
    </>
  )
}
