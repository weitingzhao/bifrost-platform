import { useEffect, type ReactNode } from 'react'
import type { Block } from './briefCells'
import { CLASSES, CLASS_BY_ID, type BandKind } from './blockRegistry'
import { type BriefSpec, briefHash } from './briefSpec'
import { type CardSummary, type CastFact, gradeOf } from './cards/cardTypes'
import { KIND_NAME, KindIcon, KindName, KindTexture } from './cards/KindMark'
import { type Band, AloneNumber, FACE, faceOf, missing, moment, nameOf, plainFace, shaped, tile } from './BandsView'
import { CardMore } from './cards/Cards'
import { KindFace } from './cards/KindFace'
import './cast.css'

/*
 * A page of kinds with one lead: the kind (or the block) the reader picked is drawn large, in its kind's own shape;
 * beside it only what helps judge it (Deciding) and the way to the other kinds (Elsewhere), each block still a click
 * away. Picking another makes it the lead. Trouble in another kind lights its dot and never takes the lead.
 */

/** What a kind's lead is judged with; named here when no block on the page answers it yet. */
const DECIDES: Record<BandKind, readonly string[]> = {
  now: ['Stuck', 'Waits on you'], health: ['What changed when it dropped', 'Who is fixing it'], build: ['What blocks it', 'Next up'], debt: ['Growing or shrinking', 'Oldest', 'Who is paying'], history: ['Not checked yet', 'What turned into debt'],
}

export const span = (s: number) => (s < 3600 ? `${Math.max(1, Math.floor(s / 60))}m` : s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)} d`)

/** The facts beside a lead of this kind, from its cards. */
export function factsOf(kind: BandKind, cards: readonly CardSummary[]): CastFact[] {
  const own = cards.flatMap(c => (c.reading ? [] : c.cast ?? []))
  if (kind === 'now') {
    const read = cards.filter(c => c.face?.kind === 'stations')
    const still = read.flatMap(c => (c.face?.kind === 'stations' ? c.face.runs.filter(r => r.state === 'stopped') : [])).sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0))
    const top = still[0]
    const stuck: CastFact[] = !read.length ? [] : [top ? { label: 'Stuck', value: still.length > 1 ? `${still.length}` : top.text, aside: still.length > 1 ? `longest ${top.text}, ${span(top.seconds ?? 0)}` : span(top.seconds ?? 0), tone: 'you' } : { label: 'Stuck', value: 'none' }]
    const needs = cards.find(c => c.id === 'ci-needs-owner')
    const you: CastFact[] = needs && !needs.reading && needs.state !== 'unmeasured' ? [{ label: 'Waits on you', value: /^[1-9]/.test(needs.main.value) ? needs.main.value : 'no cards', ...(!/^[1-9]/.test(needs.main.value) ? {} : { tone: 'you' as const, href: needs.href }) }] : []
    return [...stuck, ...you, ...own]
  }
  if (kind === 'debt') {
    const old = cards.flatMap(c => (c.face?.kind === 'ageing' ? c.face.rows : [])).sort((a, b) => b.seconds - a.seconds)[0]
    return [...(old ? [{ label: 'Oldest', value: old.text, aside: old.age, title: old.title ?? old.text }] : []), ...own]
  }
  if (kind === 'build') {
    const rows = cards.flatMap(c => (c.face?.kind === 'timeline' ? c.face.rows : []))
    const next = rows.find(r => r.state === 'todo')
    return [...(next ? [{ label: 'Next up', value: next.text, title: next.title ?? next.text }] : []), ...own]
  }
  return own
}

export function Deciding({ kind, cards }: { kind: BandKind; cards: readonly CardSummary[] }) {
  const facts = factsOf(kind, cards)
  const owed = DECIDES[kind].filter(l => !facts.some(f => f.label === l))
  return (
    <div className="cast-dec">
      <h3 className="cast-h">Deciding</h3>
      <div className="cast-dec-box">
        {facts.map(f => {
          const inner = <><small>{f.label}</small><span><b {...(f.tone ? { 'data-tone': f.tone } : /^no(ne| cards)$/.test(f.value) ? { 'data-none': '' } : {})}>{f.value}</b>{f.aside ? <em>{f.aside}</em> : null}</span></>
          return f.href ? <a key={f.label} className="cast-fact" href={f.href} title={f.title}>{inner}</a> : <div key={f.label} className="cast-fact" title={f.title}>{inner}</div>
        })}
        {owed.length ? <p className="cast-owed">No reading yet: {owed.map((o, i) => (i ? o[0]!.toLowerCase() + o.slice(1) : o)).join(', ')}</p> : null}
      </div>
    </div>
  )
}

/** What is wrong in a kind, in a word or two; null: nothing. */
export function troubleOf(b: Band): string | null {
  const still = b.cards.reduce((n, c) => n + (c.face?.kind === 'stations' ? c.face.runs.filter(r => r.state === 'stopped').length : 0), 0)
  if (still) return `${still} stopped`
  const low = b.cards.filter(c => c.gauge && gradeOf(c.gauge).key === 'you').length
  return low ? `${low} poor` : null
}

/** The kinds in one row, the lead's large; the others light a dot when something in them is wrong. */
export function KindStrip({ kinds, lead, href }: { kinds: { kind: BandKind; trouble: string | null }[]; lead: BandKind; href: (k: BandKind) => string }) {
  return (
    <nav className="cast-strip" aria-label="Kinds">
      {kinds.map(k => (
        <a key={k.kind} href={href(k.kind)} aria-label={`${KIND_NAME[k.kind]}${k.trouble ? `, ${k.trouble}` : ''}`} {...(k.kind === lead ? { 'aria-current': 'true' as const } : {})}>
          <KindIcon kind={k.kind} /><span className="cast-nm">{KIND_NAME[k.kind]}</span>
          {k.trouble && k.kind !== lead ? <span className="cast-dot"><i aria-hidden="true" /><span>{k.trouble}</span></span> : null}
        </a>
      ))}
    </nav>
  )
}

const leadKey = (preset: string | null | undefined) => `brief-lead:${preset ?? ''}`
const kept = (preset: string | null | undefined) => { try { return localStorage.getItem(leadKey(preset)) } catch { return null } }

/** What leads: the address, else what the reader last picked on this page, else the page's first kind. */
export function leadOf(bands: readonly Band[], spec: Pick<BriefSpec, 'band' | 'preset'>, last: string | null = kept(spec.preset)): { band: Band; card: CardSummary | undefined; whole: boolean } {
  const of = (k: string | null | undefined) => (k ? bands.find(b => b.kind === k || b.cards.some(c => c.id === k)) : undefined)
  const asked = of(spec.band)
  const band = asked ?? of(last) ?? bands[0]!
  const block = asked ? band.cards.find(c => c.id === spec.band) : undefined
  return { band, card: block ?? band.cards[0], whole: block != null }
}

export function CastView({ bands, unclassed = [], spec, built, whole }: { bands: Band[]; unclassed?: readonly CardSummary[]; spec: BriefSpec; built: readonly Block[] | null | undefined; whole: (b: Block) => ReactNode }) {
  const { band, card, whole: one } = leadOf(bands, spec)
  const to = (k: string | null) => briefHash({ ...spec, band: k, only: spec.only })
  useEffect(() => { if (spec.band) { try { localStorage.setItem(leadKey(spec.preset), band.kind) } catch { /* not kept */ } } }, [spec.band, spec.preset, band.kind])
  const others = bands.filter(b => b !== band)
  const kinds = CLASSES.map(c => { const b = bands.find(x => x.kind === c.id); return { kind: c.id, trouble: b ? troubleOf(b) : null } })
  const face = card ? faceOf(band, card) : undefined
  const block = built?.find(b => b.id === card?.id)
  // What Deciding says is not a row again under the lead.
  const rest = band.cards.filter(c => c !== card && !(band.kind === 'now' && (c.id === 'ci-needs-owner' || (c.face?.kind === 'stations' && c.flow?.every(l => l.bad)))))
  const more = !face ? card : band.kind === 'health' && card ? { ...card, exceptions: [] } : null
  return (
    <div className="cast bands" data-testid="cast" {...(spec.only ? { 'data-only': '' } : {})}>
      <KindStrip kinds={kinds} lead={band.kind} href={to} />
      <section className="cast-lead" aria-label={KIND_NAME[band.kind]}>
        <header className="cast-lead-h" data-kind={band.kind}>
          <KindName kind={band.kind} /><span className="cast-asks">{CLASS_BY_ID[band.kind].asks}</span><KindTexture kind={band.kind} />
          {others.length ? <a className="cast-only" href={briefHash({ ...spec, only: !spec.only })}>{spec.only ? 'Show the rest' : 'Only this'}</a> : null}
        </header>
        <div className="cast-body">
          {card ? <>
            <h2 className="cast-block"><a href={to(card.id)}>{nameOf(card)}</a>{one ? null : <a className="cast-detail" href={to(card.id)}>All detail ›</a>}</h2>
            {!face ? (band.kind === 'now' && !card.flow ? moment(card) : (shaped(band.kind, card) ? FACE[band.kind] : plainFace)({ ...band, cards: [card] })) : <>
              {band.kind === 'now' ? null : <AloneNumber b={band} c={card} />}
              <KindFace face={face} most={one ? undefined : 9} />
              {band.kind === 'now' ? missing(card) : null}
            </>}
          </> : null}
          {rest.length ? <div className="cast-rows">{rest.map(c => {
            const t = tile(band, c)
            return <a key={c.id} className="cast-row" href={to(c.id)} title={c.say}><span>{nameOf(c)}</span>{c.gauge ? <i className="band-bar" data-tone={gradeOf(c.gauge).key}><i style={{ width: `${c.gauge.of ? (c.gauge.good / c.gauge.of) * 100 : 0}%` }} /></i> : <i />}<span><b {...(t.tone ? { 'data-tone': t.tone } : {})}>{t.value}</b><em>{t.unit}</em></span></a>
          })}</div> : null}
        </div>
      </section>
      <aside className="cast-rail">
        <Deciding kind={band.kind} cards={band.cards} />
        {<nav className="cast-else" aria-label="Elsewhere">
          <h3 className="cast-h">Elsewhere</h3>
          {others.map(b => (
            <div key={b.kind} className="cast-set">
              <a className="cast-set-h" href={to(b.kind)}><KindName kind={b.kind} />{troubleOf(b) ? <span className="cast-dot"><i aria-hidden="true" /><span>{troubleOf(b)}</span></span> : null}</a>
              {b.cards.map(c => { const t = tile(b, c); return <a key={c.id} className="cast-set-b" href={to(c.id)} title={c.say}><span>{nameOf(c)}</span><span><b>{t.value}</b> {t.unit}</span></a> })}
            </div>
          ))}
          {CLASSES.filter(c => !bands.some(b => b.kind === c.id)).map(c => <div key={c.id} className="cast-set"><a className="cast-set-h" href={to(c.id)}><KindName kind={c.id} /></a></div>)}
        </nav>}
        {unclassed.length ? <nav className="cast-else" aria-label="Unclassed"><h3 className="cast-h">Unclassed</h3><div className="cast-set">{unclassed.map(c => <a key={c.id} className="cast-set-b" href={to(c.id)} title="Its line has not said what kind of question it answers"><span>{nameOf(c)}</span></a>)}</div></nav> : null}
      </aside>
      {one && card ? <div className="cast-more band-alone">
        {card.flow || (band.kind === 'debt' && !face) || !more || card.reading || card.state === 'unmeasured' ? null : <CardMore c={more} />}
        {block && block.rows.length && block.columns.length > 2 && face?.kind !== 'stations' && band.kind !== 'debt' && band.kind !== 'build' ? whole(block) : null}
      </div> : null}
    </div>
  )
}

