import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { SegmentControl } from '@bifrost/ui'
import type { LedgerLineDetail } from '@bifrost/ui/city/linesledger'
import { useEngineLive } from '@/api/engineLive'
import { fetchLineage } from '@/api/lineage'
import { useHashParam } from '@/lib/shell/useHashSection'
import { engineLedgersOn, ledgerLineQuery, ledgerLinesQuery } from '@/pages/shell/owner/OwnerLedgers'
import {
  buildTrace, COMMIT_STAGES, doneCount, held, ITEM_STAGES, open, pressing, STAGE_LABEL, tone,
  type CommitStage, type ItemStage, type Trace, type TraceAgent, type TraceCommit, type TraceDomain, type TraceItem,
} from './traceModel'
import './trace.css'

/*
 * Loop › Overview › Trace: the ledgers' items, the commits that name them and the hands behind those commits, seen
 * by plan, by agent or by domain. One deck of cards per view; the card in the middle opens below; every name in a
 * detail jumps to its own view. The view and the open card are in the address (trace=, id=), so a link opens them.
 */

export type Lens = 'plan' | 'agent' | 'domain'
const LINEAGE_DAYS = 14
const TONE_VAR = { fail: 'var(--color-lamp-red)', ok: 'var(--color-lamp-green)', accent: 'var(--color-info)', warn: 'var(--color-lamp-yellow)', unknown: 'var(--color-lamp-gray)' } as const

/** Sets keys in the address's query, keeping the rest; null removes a key. */
export function hashWith(hash: string, set: Record<string, string | null>): string {
  const [route, query = ''] = hash.replace(/^#/, '').split('?')
  const q = new URLSearchParams(query)
  for (const [k, v] of Object.entries(set)) { if (v == null) q.delete(k); else q.set(k, v) }
  const s = q.toString()
  return `#${route}${s ? `?${s}` : ''}`
}
/** Moves in the address; a card picked by scrolling replaces the entry instead of adding one per swipe. */
const go = (set: Record<string, string | null>, replace = false) => {
  const next = hashWith(window.location.hash, set)
  if (!replace) { window.location.hash = next; return }
  window.history.replaceState(window.history.state, '', next)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

const clock = (at: string) => at ? new Date(at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '–'
const ago = (at: string, now: number) => {
  const h = (now - Date.parse(at)) / 3600e3
  return !at || Number.isNaN(h) ? '–' : h < 1 ? 'under 1 h' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const shortSession = (s: string) => s.replace(/^local_/, '').slice(0, 8)

/** One bar, one tap: Now, or the trace by plans, agents or domains (trace= in the address). */
const PICKS: { id: 'now' | Lens; label: string }[] = [{ id: 'now', label: 'Now' }, { id: 'plan', label: 'Plans' }, { id: 'agent', label: 'Agents' }, { id: 'domain', label: 'Domains' }]
export const lensOf = (v: string | null): Lens | null => v === 'plan' || v === 'agent' || v === 'domain' ? v : null

export function TraceSwitch({ lens }: { lens: Lens | null }) {
  return <SegmentControl ariaLabel="View" className="trace-switch" value={lens ?? 'now'}
    options={PICKS.map(p => ({ value: p.id, label: p.label }))}
    onChange={v => go({ trace: v === 'now' ? null : v, id: null })} />
}

export function useTrace(): { trace: Trace | null; loading: boolean; errors: string[]; computedAt: string } {
  const live = useEngineLive()
  const viaEngine = engineLedgersOn(live.data), ready = !live.isLoading
  const lines = useQuery(ledgerLinesQuery(viaEngine, ready))
  const ids = lines.data?.lines.map(l => l.id) ?? []
  const details = useQueries({ queries: ids.map(id => ledgerLineQuery(viaEngine, ready, id)) })
  const lineage = useQuery({ queryKey: ['lineage', 'trace', LINEAGE_DAYS], queryFn: () => fetchLineage(LINEAGE_DAYS), refetchInterval: 120_000, retry: false })
  const read = details.flatMap(d => d.data ? [d.data as LedgerLineDetail] : [])
  const failed = details.filter(d => d.error).length
  const trace = useMemo(() => lines.data ? buildTrace(lines.data.lines, read, lineage.data?.threads ?? []) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines.data, read.map(d => d.id).join(','), details.map(d => d.dataUpdatedAt).join(','), lineage.data])
  const errors = [
    lines.error ? `The lines' ledgers could not be read: ${(lines.error as Error).message}` : '',
    failed ? `${plural(failed, 'line')}' ledgers could not be read; their items are left out.` : '',
    lineage.error ? `Commit lineage could not be read: who made each commit is not known.` : '',
  ].filter(Boolean)
  return { trace, loading: lines.isLoading || details.some(d => d.isLoading), errors, computedAt: lines.data?.computed_at ?? '' }
}

export function TraceView({ lens }: { lens: Lens }) {
  const idParam = useHashParam('id')
  const { trace, loading, errors } = useTrace()
  const now = Date.now()
  const cards = useMemo(() => trace ? cardsOf(trace, lens) : [], [trace, lens])
  const picked = cards.find(c => c.id === idParam) ?? (trace ? firstOf(trace, lens, cards) : undefined)

  return <section aria-label="Trace" className="trace flex flex-col gap-4">
    {errors.map(e => <p key={e} role="alert" className="m-0 text-sm text-[var(--color-lamp-red)]">{e}</p>)}
    {!trace ? <p className="m-0 text-sm text-muted-foreground">{loading ? 'Reading the ledgers…' : 'Nothing to trace.'}</p>
      : !cards.length ? <p className="m-0 text-sm text-muted-foreground">{lens === 'agent' ? `No commit in the last ${LINEAGE_DAYS} days names a ledger item, so no agent can be traced yet.` : 'No ledger items yet.'}</p>
      : <>
        <p className="m-0 text-sm text-muted-foreground">{HINT[lens]} Swipe the cards or tap a dot; the card in the middle opens below.</p>
        <Deck cards={cards} picked={picked?.id ?? ''} onPick={id => go({ id }, true)} />
        <div className="trace-detail" key={`${lens}:${picked?.id}`}>
          {picked && (lens === 'plan' ? <PlanDetail item={trace.items.find(i => i.id === picked.id)!} trace={trace} now={now} />
            : lens === 'agent' ? <AgentDetail agent={trace.agents.find(a => a.id === picked.id)!} now={now} />
            : <DomainDetail domain={trace.domains.find(d => d.id === picked.id)!} trace={trace} now={now} />)}
        </div>
        <p className="m-0 text-xs text-muted-foreground">{SOURCE[lens]}</p>
      </>}
  </section>
}

const HINT: Record<Lens, string> = {
  plan: 'One card per ledger item, oldest on the left.',
  agent: `One card per agent whose commits in the last ${LINEAGE_DAYS} days name a ledger item.`,
  domain: 'One card per domain the ledgers file lines under.',
}
const SOURCE: Record<Lens, string> = {
  plan: 'Items and their states from the lines\' ledgers (computed by the platform); each commit\'s stage from the ledger\'s evidence; who made it from commit lineage.',
  agent: `Agents from commit lineage (Claude-Session trailer, last ${LINEAGE_DAYS} days), joined to the ledger items their commits name; home line from the ledger's thread.`,
  domain: 'Domains and lines from the lines\' ledgers; people are the agents whose commits name the domain\'s items.',
}

/* ---------- cards ---------- */

/* Each kind of card has its own face, so its shape says plan, agent or domain before the words do; colour stays the state:
   a plan is a ring of how much of it is on PROD, an agent a round badge with its initials, a domain a plot of its lines. */
const KIND: Record<Lens, { word: string; icon: ReactNode }> = {
  plan: { word: 'Plan', icon: <><path d="M3 13c3 0 3-10 6-10s3 10 6 10" /><circle cx="3" cy="13" r="1.6" /><circle cx="15" cy="13" r="1.6" /></> },
  agent: { word: 'Agent', icon: <><circle cx="9" cy="6" r="3" /><path d="M3 16c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /></> },
  domain: { word: 'Domain', icon: <>{[[2.5, 2.5], [10, 2.5], [2.5, 10], [10, 10]].map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="5.5" height="5.5" rx="1.3" />)}</> },
}
const KindTag = ({ kind }: { kind: Lens }) => <span className="trace-kind" data-kind={kind}><svg viewBox="0 0 18 18" aria-hidden="true">{KIND[kind].icon}</svg>{KIND[kind].word}</span>
export const initials = (name: string) => name.split(/[\s/·_-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?'
const TILES = 9

function Face({ c }: { c: Card }) {
  const p = { ['--p' as string]: c.total ? Math.round(c.done / c.total * 100) : 0 }
  if (c.kind === 'agent') return <span className="trace-avatar" aria-hidden="true" style={p}><b>{initials(c.name)}</b><small>{c.done}/{c.total}</small></span>
  if (c.kind === 'domain') return <span className="trace-tiles" aria-hidden="true">
    {Array.from({ length: TILES }, (_, k) => { const t = c.tiles?.[k]; return <i key={k} data-free={t ? undefined : true} style={t ? { ['--t' as string]: TONE_VAR[t] } : undefined} /> })}
  </span>
  return <span className="trace-ring" aria-hidden="true" style={p}><b>{c.done}<small>/{c.total}</small></b></span>
}

type Card = { kind: Lens; tiles?: Card['tone'][]; id: string; name: string; top: string; tone: keyof typeof TONE_VAR; done: number; total: number; rows: { dots: ReactNode; label: string; aside?: string }[]; foot: string; state: string }

function cardsOf(t: Trace, lens: Lens): Card[] {
  if (lens === 'plan') return [...t.items].sort((a, b) => Date.parse(a.since) - Date.parse(b.since)).map(i => {
    const onProd = i.commits.filter(c => c.stage === 'prod').length
    return { kind: 'plan', id: i.id, name: i.title, top: `${i.domain} · ${i.id}`, tone: itemTone(i), done: onProd, total: i.commits.length,
      rows: i.commits.length ? i.commits.slice(0, 8).map(c => ({ dots: <CommitDots c={c} />, label: c.subject ?? `${c.repo} ${c.sha.slice(0, 7)}`, aside: c.repo.replace(/^bifrost-/, '') }))
        : [{ dots: null, label: i.waitingOn ? `Waits on ${i.waitingOn}` : i.reason }],
      foot: i.commits.length ? `${onProd} of ${i.commits.length} on PROD` : 'no commit yet', state: i.held ? (i.status === 'boundary' ? 'waits' : 'failed') : STAGE_LABEL[i.stage].toLowerCase() }
  })
  if (lens === 'agent') return t.agents.map(a => ({
    kind: 'agent', id: a.id, name: a.name, top: `${a.domain ?? 'no home domain'} · ${shortSession(a.id)}`, tone: tone(a.items), done: doneCount(a.items), total: a.items.length,
    rows: [...open(a.items), ...a.items.filter(i => i.stage === 'done')].map(i => ({ dots: <ItemDots i={i} />, label: i.title, aside: i.line })),
    foot: plural(a.commits.length, 'commit'), state: held(a.items).length ? `${held(a.items).length} held` : open(a.items).length ? `${open(a.items).length} open` : 'all done',
  }))
  return t.domains.map(d => ({
    kind: 'domain', tiles: d.lines.map(l => tone(d.items.filter(i => i.line === l.id))), id: d.id, name: d.id, top: `${plural(d.lines.length, 'line')} · ${plural(d.agents.length, 'agent')}`, tone: tone(d.items), done: doneCount(d.items), total: d.items.length,
    rows: [...open(d.items), ...d.items.filter(i => i.stage === 'done')].map(i => ({ dots: <ItemDots i={i} />, label: i.title, aside: i.line })),
    foot: `${open(d.items).length} open`, state: !d.items.length ? 'no items' : held(d.items).length ? `${held(d.items).length} held` : open(d.items).length ? 'moving' : 'all done',
  }))
}

function firstOf(t: Trace, lens: Lens, cards: Card[]): Card | undefined {
  const id = lens === 'plan' ? cards[cards.length - 1]?.id
    : lens === 'agent' ? pressing(t.agents, a => a.items)?.id
    : pressing(t.domains, d => d.items)?.id
  return cards.find(c => c.id === id)
}

const itemTone = (i: TraceItem): Card['tone'] => i.status === 'fail' ? 'fail' : i.status === 'boundary' || i.status === 'warn' ? 'warn' : i.stage === 'done' ? 'ok' : i.status === 'unknown' ? 'unknown' : 'accent'

function ItemDots({ i }: { i: TraceItem }) {
  const at = ITEM_STAGES.indexOf(i.stage)
  return <span className="trace-dots" aria-hidden="true">{ITEM_STAGES.slice(0, 4).map((s, k) => <i key={s} data-s={i.stage === 'done' || k < at ? 'past' : k === at ? (i.held ? 'held' : 'now') : undefined} />)}</span>
}
function CommitDots({ c }: { c: TraceCommit }) {
  const at = COMMIT_STAGES.indexOf(c.stage)
  return <span className="trace-dots" aria-hidden="true">{COMMIT_STAGES.map((s, k) => <i key={s} data-s={k < at || c.stage === 'prod' ? 'past' : k === at ? 'now' : undefined} />)}</span>
}

function Deck({ cards, picked, onPick }: { cards: Card[]; picked: string; onPick: (id: string) => void }) {
  const gal = useRef<HTMLDivElement>(null)
  const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const tilt = () => {
    const g = gal.current; if (!g) return
    const mid = g.scrollLeft + g.clientWidth / 2
    g.querySelectorAll<HTMLElement>('.trace-card').forEach(c => {
      const d = Math.max(-2, Math.min(2, (c.offsetLeft + c.offsetWidth / 2 - mid) / (c.offsetWidth + 16)))
      c.style.setProperty('--d', d.toFixed(3)); c.style.setProperty('--a', Math.abs(d).toFixed(3))
    })
  }
  const centre = (id: string, smooth: boolean) => {
    const g = gal.current, c = g && [...g.querySelectorAll<HTMLElement>('.trace-card')].find(x => x.dataset.id === id)
    if (!g || !c) return
    if (typeof g.scrollTo === 'function') g.scrollTo({ left: c.offsetLeft - (g.clientWidth - c.offsetWidth) / 2, behavior: smooth && !still() ? 'smooth' : 'auto' })
    tilt()
  }
  useEffect(() => { centre(picked, false) }, [picked, cards.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const settle = useRef<number | undefined>(undefined)
  const onScroll = () => {
    requestAnimationFrame(tilt)
    window.clearTimeout(settle.current)
    settle.current = window.setTimeout(() => {
      const g = gal.current; if (!g) return
      const mid = g.scrollLeft + g.clientWidth / 2
      let best: HTMLElement | null = null, bd = Infinity
      g.querySelectorAll<HTMLElement>('.trace-card').forEach(c => { const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < bd) { bd = d; best = c } })
      const id = (best as HTMLElement | null)?.dataset.id
      if (id && id !== picked) onPick(id)
    }, 140)
  }
  const step = (k: number) => { const i = cards.findIndex(c => c.id === picked), j = Math.max(0, Math.min(cards.length - 1, i + k)); centre(cards[j].id, true) }
  return <>
    <div className="trace-deck">
      <div className="trace-gal" ref={gal} onScroll={onScroll} role="group" aria-label="Cards">
        {cards.map(c => <button key={c.id} type="button" className="trace-card" data-id={c.id} data-on={c.id === picked || undefined} aria-pressed={c.id === picked} aria-label={`${KIND[c.kind].word}: ${c.name}`}
          style={{ ['--c' as string]: TONE_VAR[c.tone] }} onClick={() => (c.id === picked ? document.querySelector('.trace-detail')?.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' }) : centre(c.id, true))}>
          <span className="trace-card-top"><KindTag kind={c.kind} /><small>{c.top}</small><b>{c.name}</b></span>
          <Face c={c} />
          <span className="trace-card-rows">
            {c.rows.slice(0, 7).map((r, k) => <span key={k} className="trace-card-row">{r.dots}<span>{r.label}</span>{r.aside && <em>{r.aside}</em>}</span>)}
            {c.rows.length > 7 && <span className="trace-card-row trace-more">+{c.rows.length - 7} more</span>}
          </span>
          <span className="trace-card-foot"><span>{c.foot}</span><span className="trace-state">{c.state}</span></span>
        </button>)}
      </div>
      <button type="button" className="trace-nav" data-side="prev" aria-label="Previous" onClick={() => step(-1)}>‹</button>
      <button type="button" className="trace-nav" data-side="next" aria-label="Next" onClick={() => step(1)}>›</button>
    </div>
    <div className="trace-dotsbar" role="group" aria-label="Pick a card">
      {cards.map(c => <button key={c.id} type="button" aria-label={c.name} data-on={c.id === picked || undefined} style={{ ['--c' as string]: TONE_VAR[c.tone] }} onClick={() => centre(c.id, true)} />)}
    </div>
  </>
}

/* ---------- details ---------- */

function Flow<S extends string>({ stages, label, count, heldAt }: { stages: readonly S[]; label: (s: S) => string; count: (s: S) => number; heldAt?: (s: S) => number }) {
  return <div className="trace-flow" role="list" aria-label="By stage">
    {stages.map((s, k) => <div key={s} className="contents">
      {k > 0 && <span className="trace-arrow" aria-hidden="true">›</span>}
      <div role="listitem" className="trace-stage" data-has={count(s) > 0 || undefined} data-held={(heldAt?.(s) ?? 0) > 0 || undefined}>
        <b>{count(s)}</b><small>{label(s)}</small>{(heldAt?.(s) ?? 0) > 0 && <em>{heldAt!(s)} held</em>}
      </div>
    </div>)}
  </div>
}
const itemFlow = (xs: readonly TraceItem[]) => <Flow stages={ITEM_STAGES} label={s => STAGE_LABEL[s]} count={(s: ItemStage) => xs.filter(i => i.stage === s).length} heldAt={(s: ItemStage) => xs.filter(i => i.stage === s && i.held).length} />

function Strip({ tone: t, title, children }: { tone: keyof typeof TONE_VAR; title: string; children?: ReactNode }) {
  return <div className="trace-strip" style={{ ['--c' as string]: TONE_VAR[t] }}><i aria-hidden="true" /><div><b>{title}</b>{children && <span>{children}</span>}</div></div>
}
function Group({ title, children, foot }: { title: string; children: ReactNode; foot?: string }) {
  return <div className="flex min-w-0 flex-col gap-2"><h3 className="m-0 text-sm font-semibold">{title}</h3><div className="trace-cells">{children}</div>{foot && <p className="m-0 text-xs text-muted-foreground">{foot}</p>}</div>
}
function Row({ title, sub, value, onClick }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; onClick?: () => void }) {
  const body = <><span className="trace-k"><span>{title}</span>{sub && <small>{sub}</small>}</span><span className="trace-v">{value}{onClick && <span aria-hidden="true" className="trace-chev">›</span>}</span></>
  return onClick ? <button type="button" className="trace-row" onClick={onClick}>{body}</button> : <div className="trace-row">{body}</div>
}
const jump = (lens: Lens, id: string) => () => { go({ trace: lens, id }); requestAnimationFrame(() => document.querySelector('.trace-switch')?.scrollIntoView({ block: 'start' })) }

function itemHead(i: TraceItem, now: number) {
  if (i.status === 'fail') return <Strip tone="fail" title="Failed">{i.reason}</Strip>
  if (i.status === 'boundary') return <Strip tone="warn" title={`Waits on ${i.waitingOn ?? 'someone'}`}>{`Since ${clock(i.since)}. ${i.reason}`}</Strip>
  if (i.stage === 'done') return <Strip tone="ok" title="Done">{i.reason}</Strip>
  return <Strip tone={i.status === 'unknown' ? 'unknown' : 'accent'} title={STAGE_LABEL[i.stage]}>{`${i.reason} · last move ${ago(i.lastAt, now)} ago`}</Strip>
}
function itemRow(i: TraceItem, now: number, withLine = true) {
  return <Row key={i.id} onClick={jump('plan', i.id)} title={<><ItemDots i={i} />{i.title}</>}
    sub={`${withLine ? `${i.line} · ` : ''}${i.held && i.waitingOn ? `waits on ${i.waitingOn} · ` : ''}${i.reason} · ${ago(i.lastAt, now)} ago`}
    value={<span className="trace-word" data-tone={itemTone(i)}>{i.held ? (i.status === 'boundary' ? 'waits' : 'failed') : STAGE_LABEL[i.stage]}</span>} />
}

function PlanDetail({ item: i, trace, now }: { item: TraceItem; trace: Trace; now: number }) {
  const hands = [...new Set(i.commits.map(c => c.session).filter((s): s is string => s != null))]
  const nameOf = (s: string) => trace.agents.find(a => a.id === s)?.name ?? shortSession(s)
  return <>
    <h2 className="m-0 text-xl font-semibold">{i.title}</h2>
    {itemHead(i, now)}
    <Flow stages={COMMIT_STAGES} label={s => STAGE_LABEL[s]} count={(s: CommitStage) => i.commits.filter(c => c.stage === s).length} />
    <div className="trace-cols">
      <div className="trace-main">
        <Group title={`Commits · ${i.commits.length}`} foot="Dots: in work › on main › on PROD, as the ledger's evidence reads them.">
          {i.commits.length ? [...i.commits].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map(c => <Row key={c.repo + c.sha}
            title={<><CommitDots c={c} />{c.subject ?? `${c.repo} ${c.sha.slice(0, 7)}`}</>}
            sub={<>{c.repo} · <span className="font-mono">{c.sha.slice(0, 8)}</span> · {clock(c.at)}{c.session ? ` · ${nameOf(c.session)}` : ' · hand not known'}</>}
            value={<span className="trace-word" data-tone={c.stage === 'prod' ? 'ok' : 'accent'}>{STAGE_LABEL[c.stage]}</span>}
            onClick={c.session ? jump('agent', c.session) : undefined} />) : <Row title="No commit names this item yet" />}
        </Group>
      </div>
      <div className="trace-side">
        <Group title="Item">
          <Row title="Id" value={<span className="font-mono">{i.id}</span>} />
          <Row title="Domain" value={i.domain} onClick={jump('domain', i.domain)} />
          <Row title="Line" value={i.line} />
          <Row title="Written" value={clock(i.since)} />
          <Row title="State" sub={i.reason} value={<span className="trace-word" data-tone={itemTone(i)}>{i.status}</span>} />
        </Group>
        <Group title={`Hands · ${hands.length}`}>{hands.length ? hands.map(s => <Row key={s} title={nameOf(s)} sub={plural(i.commits.filter(c => c.session === s).length, 'commit')} onClick={jump('agent', s)} />) : <Row title="Not known" sub="No commit here carries a session trailer in the lineage window." />}</Group>
      </div>
    </div>
  </>
}

function AgentDetail({ agent: a, now }: { agent: TraceAgent; now: number }) {
  const on = open(a.items), done = a.items.filter(i => i.stage === 'done'), waits = on.filter(i => i.held)
  const prod = a.commits.filter(c => c.stage === 'prod').length
  return <>
    <h2 className="m-0 text-xl font-semibold">{a.name}</h2>
    {waits.length ? <Strip tone="fail" title={`${plural(waits.length, 'item')} held`}>{waits.map(i => `${i.title}${i.waitingOn ? ` (waits on ${i.waitingOn})` : ''}`).join(' · ')}</Strip>
      : on.length ? <Strip tone="accent" title={`${on.length} open, ${done.length} done`}>{`Last commit ${ago(a.lastAt, now)} ago.`}</Strip>
      : <Strip tone="ok" title="Nothing open">{`All ${plural(done.length, 'item')} it touched are done.`}</Strip>}
    {itemFlow(a.items)}
    <div className="trace-cols">
      <div className="trace-main">
        <Group title={`Open · ${on.length}`}>{on.length ? on.map(i => itemRow(i, now)) : <Row title="Nothing open" />}</Group>
        <Group title={`${STAGE_LABEL.done} · ${done.length}`}>{done.length ? done.map(i => itemRow(i, now)) : <Row title="Nothing done yet" />}</Group>
      </div>
      <div className="trace-side">
        <Group title="Agent">
          <Row title="Session" value={<span className="font-mono">{shortSession(a.id)}</span>} />
          {a.domain ? <Row title="Domain" value={a.domain} onClick={jump('domain', a.domain)} /> : <Row title="Domain" value="not known" />}
          <Row title="Home line" value={a.home ?? 'none on the ledgers'} />
          <Row title={`Commits · ${LINEAGE_DAYS} d`} value={String(a.commits.length)} />
          <Row title="On PROD" value={`${prod} of ${a.commits.length}`} />
          <Row title="Last commit" value={`${ago(a.lastAt, now)} ago`} />
        </Group>
        <Group title="Waits on">{waits.length ? waits.map(i => <Row key={i.id} title={i.title} sub={i.line} value={i.waitingOn ?? i.status} onClick={jump('plan', i.id)} />) : <Row title="Nobody" sub="No item it works on waits on someone." />}</Group>
      </div>
    </div>
  </>
}

function DomainDetail({ domain: d, trace, now }: { domain: TraceDomain; trace: Trace; now: number }) {
  const on = open(d.items).sort((x, y) => Date.parse(x.lastAt) - Date.parse(y.lastAt)), hold = held(d.items)
  const agents = trace.agents.filter(a => d.agents.includes(a.id))
  return <>
    <h2 className="m-0 text-xl font-semibold">{d.id}</h2>
    {!d.items.length ? <Strip tone="warn" title="No items">{`${plural(d.lines.length, 'line')} here, nothing on their ledgers.`}</Strip>
      : hold.length ? <Strip tone="fail" title={`${plural(hold.length, 'item')} held`}>{hold.map(i => `${i.title}${i.waitingOn ? ` (waits on ${i.waitingOn})` : ''}`).join(' · ')}</Strip>
      : on.length ? <Strip tone="accent" title={`${on.length} open, ${doneCount(d.items)} done`}>{on[0] ? `Oldest move: ${on[0].title}, ${ago(on[0].lastAt, now)} ago.` : null}</Strip>
      : <Strip tone="ok" title="All items done" />}
    {itemFlow(d.items)}
    <div className="trace-cols">
      <div className="trace-main">
        <Group title={`Open · ${on.length}`} foot="Oldest move first.">{on.length ? on.map(i => itemRow(i, now)) : <Row title="None open" />}</Group>
      </div>
      <div className="trace-side">
        <Group title={`Lines · ${d.lines.length}`}>{d.lines.map(l => <Row key={l.id} title={l.id} sub={l.liveness?.reason} value={<span className="trace-word" data-tone={l.liveness?.lamp === 'ok' ? 'ok' : l.liveness?.lamp === 'fail' ? 'fail' : l.liveness?.lamp === 'warn' ? 'warn' : 'unknown'}>{`${d.items.filter(i => i.line === l.id && i.stage !== 'done').length} open`}</span>} />)}</Group>
        <Group title={`Agents · ${agents.length}`}>{agents.length ? agents.map(a => <Row key={a.id} title={a.name} sub={a.domain === d.id ? `${open(a.items).length} open` : `from ${a.domain ?? 'elsewhere'} · helping`} onClick={jump('agent', a.id)} />) : <Row title="No one" sub={`No commit in ${LINEAGE_DAYS} days names this domain's items.`} />}</Group>
      </div>
    </div>
  </>
}
