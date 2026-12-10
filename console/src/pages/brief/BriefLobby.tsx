import { useCallback, useEffect, useMemo, useState } from 'react'
import { OwnSummaries } from './SummaryEditor'
import { useBriefPages } from './useBriefPages'
import { BriefHead } from './BriefHead'
import { useBriefHead } from './useBriefHead'
import { CLASS_IDS, type RegisteredPreset, UI_PRESETS } from './blockRegistry'
import { parseBriefHash } from './briefSpec'
import { briefPlan } from './briefText'
import { useBriefSources } from './useBriefSources'
import { CARD_STATE_WORD } from './cards/cardTypes'
import { type Bucket, GATHERS_SAY, askLobby, lobbyText, type LobbyTile, type TileCard, conclusionAddress, conclusionOf, filterGroups, lobbyGroups, lobbyTotals, presetAddress, totalCards } from './lobby'
import { tileCardOf } from './lobbyRead'
import { type GoalRead, goalOf, goalPresets, goalTile, lobbyGoal } from './lobbyGoal'
import { SummaryGoalView } from './SummaryGoalView'
import { LOBBY_DOMAINS } from './lobbyDomains'
import { LobbyFrame, lobbyAddress } from './LobbyFrame'
import { useLobbyData } from './lobbyData'
import type { LobbyKind } from './cards/KindMark'
import './brief.css'

/*
 * The lobby (Owner 12-07; Brief spec S6, S7, 3a; bifrost-ui VISUAL-LANGUAGE, Lobby): every summary page as a tile, in
 * its group (whole, domain, interface, cross), each tile lit by its page's first *-conclusion card, the reddest first.
 * Opened at #brief with nothing after it and from the grid button at the top left of every brief page. The pages are
 * the registry's presets, so a preset added there shows here, in the group it names. The text face says the same
 * groups and tiles (lobby.lobbyText, W5).
 */

/** The line the lobby was opened from (#brief?line=…) and its face (as=text: what get_brief gives), kept as the hash
 *  changes. */
function useLobbyAddress(): { line: string | null; text: boolean; kind: LobbyKind | 'all'; dom: string | null } {
  const read = () => {
    const q = new URLSearchParams(location.hash.split('?')[1] ?? '')
    return { line: q.get('line'), text: q.get('as') === 'text', kind: (q.get('lead') === 'all' ? 'all' : CLASS_IDS.find(k => k === q.get('lead')) ?? 'now') as LobbyKind | 'all', dom: LOBBY_DOMAINS.find(d => d.id === q.get('at'))?.id ?? null }
  }
  const [at, setAt] = useState(read)
  useEffect(() => { const on = () => setAt(read()); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on) }, [])
  return at
}

/** The lobby's address on a face: the page, or the text an agent reads (get_brief with neither b nor preset). */
const lobbyHref = (line: string | null, text: boolean) => { const q = new URLSearchParams(); if (line) q.set('line', line); if (text) q.set('as', 'text'); const s = q.toString(); return `#brief${s ? `?${s}` : ''}` }

/** What a tile card says, as one key: a reader reports again only when it changed. */
const keyOf = (c: TileCard) => (c.kind === 'card' ? `card|${c.card.state}|${c.card.main.value}|${c.card.main.unit}|${c.card.main.tone ?? ''}|${c.card.say}` : c.kind === 'unread' ? `unread|${c.why}` : c.kind)

/** One preset's conclusion card, read through the engine the way its page reads it (useBriefSources) and worked out by
 *  the brief's own builder (tileCardOf). Draws nothing: it reports the card to the lobby. */
function TileReader({ preset, line, onCard }: { preset: RegisteredPreset; line: string | null; onCard: (id: string, c: TileCard) => void }) {
  const address = conclusionAddress(preset, line)!
  const spec = useMemo(() => parseBriefHash(address), [address])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const reads = useBriefSources(spec, plan)
  const ev = reads.sources.evaluation
  let card: TileCard = { kind: 'reading' }
  if (!reads.waiting && ev !== undefined) {
    try {
      card = tileCardOf(spec, { ...reads.sources, evaluation: ev })
    } catch (e) {
      card = { kind: 'unread', why: e instanceof Error ? e.message : String(e) }
    }
  }
  const key = keyOf(card)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says the card; the card object is new every render
  useEffect(() => { onCard(preset.id, card) }, [preset.id, key, onCard])
  return null
}

/** One summary's opening (BRIEF-SPEC 5q), read the way its page reads it. Draws nothing. */
function GoalReader({ preset, line, onGoal }: { preset: RegisteredPreset; line: string | null; onGoal: (id: string, g: GoalRead) => void }) {
  const address = presetAddress(preset, line)
  const spec = useMemo(() => parseBriefHash(address), [address])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const reads = useBriefSources(spec, plan)
  const ev = reads.sources.evaluation
  let goal: GoalRead = { kind: 'reading' }
  // Until every read answers, its count would be short of the page's.
  if (!reads.waiting && !reads.pending.size && ev !== undefined) {
    try {
      goal = goalOf(preset, spec, { ...reads.sources, evaluation: ev })
    } catch (e) {
      goal = { kind: 'unread', why: e instanceof Error ? e.message : String(e) }
    }
  }
  const key = JSON.stringify(goal)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says the opening; the object is new every render
  useEffect(() => { onGoal(preset.id, goal) }, [preset.id, key, onGoal])
  return null
}

/** A tile: the page's name and its light, its conclusion's number and sentence; what the page answers on hover. */
function Tile({ t }: { t: LobbyTile }) {
  const c = t.card
  const card = c.kind === 'card' && c.card.state !== 'unmeasured' ? c.card : c.kind === 'gathers' ? { main: { value: String(c.n), unit: 'conclusions', tone: undefined }, say: GATHERS_SAY } : null
  const quiet = c.kind === 'none' ? 'no conclusion' : c.kind === 'reading' ? 'reading…' : c.kind === 'unread' ? 'not read' : card ? null : 'not read'
  const why = c.kind === 'unread' ? c.why : c.kind === 'card' && c.card.state === 'unmeasured' ? c.card.say : null
  return (
    <a className="lobby-tile" href={t.href} data-preset={t.preset.id} title={t.preset.answers} data-kind={c.kind} {...(c.kind === 'card' ? { 'data-state': c.card.state } : {})} {...(t.colour ? { 'data-light': t.colour } : {})} {...(quiet ? { 'data-quiet': c.kind } : {})}>
      <span className="lobby-tile-h">
        <b>{t.preset.name}</b>
      </span>
      {card ? (
        <>
          <span className="lobby-tile-num" {...(card.main.tone ? { 'data-tone': card.main.tone } : {})}>{card.main.value}{card.main.unit ? <small>{card.main.unit}</small> : null}</span>
          <span className="lobby-tile-say">{card.say}</span>
        </>
      ) : (
        <>
          <span className="lobby-tile-num" data-quiet="">–</span>
          <span className="lobby-tile-say" title={why ?? undefined}>{why ?? quiet}</span>
        </>
      )}
      <span className="lobby-tile-foot">
        {t.word ? <span className="lobby-light"><i aria-hidden="true" />{t.word}</span> : <span title="the seat this page is">{t.preset.line}</span>}
        <span className="lobby-tile-go">Open ›</span>
      </span>
    </a>
  )
}

/** The ask box above the groups (Brief spec 3a; VISUAL-LANGUAGE, Lobby: a full-width pill, not a tile): the words find
 *  the summary or the block that answers them; Enter opens the first. */
function AskBox({ line }: { line: string | null }) {
  const [words, setWords] = useState('')
  const hits = askLobby(words, line)
  return (
    <div className="lobby-ask">
      <input
        className="lobby-ask-in" type="search" value={words} placeholder="Ask: what do you want to know? (e.g. CI, mailboxes, off the map)" aria-label="Ask which summary or block answers it"
        onChange={e => setWords(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && hits[0]) window.location.hash = hits[0].href.replace(/^#/, '') ; if (e.key === 'Escape') setWords('') }}
      />
      {words.trim() ? (
        hits.length ? (
          <ul className="lobby-ask-hits">
            {hits.map(h => (
              <li key={`${h.kind}:${h.id}`}><a href={h.href}><span className="lobby-ask-kind">{h.kind}</span><b>{h.name}</b><span className="lobby-ask-ans">{h.answers}</span></a></li>
            ))}
          </ul>
        ) : <p className="lobby-ask-none">No summary or block answers that yet.</p>
      ) : null}
    </div>
  )
}

/** The lobby: one class at a time over every domain, or every page (lead=all). */
export function BriefLobby() {
  const { text, kind, dom } = useLobbyAddress()
  return text || kind === 'all' ? <EveryPage /> : <ClassLobby kind={kind} dom={dom} />
}

function ClassLobby({ kind, dom }: { kind: LobbyKind; dom: string | null }) {
  const { data, readers } = useLobbyData()
  return (
    <main className="brief brief-lobby" data-testid="brief-lobby" data-wide="">
      {readers}
      <LobbyFrame kind={kind} dom={dom} data={data} />
    </main>
  )
}

function EveryPage() {
  // Opened from a line's page, the lobby carries that line's seat and the agent sitting it, the same head as there.
  const { line, text } = useLobbyAddress()
  const head = useBriefHead({ kind: { level: 'lobby', name: 'Summaries' }, line })
  // The user's own summaries (BRIEF-SPEC 5f): a group of their own at the top, with the way to make one.
  const user = useBriefPages()
  const [cards, setCards] = useState<ReadonlyMap<string, TileCard>>(new Map())
  const onCard = useCallback((id: string, c: TileCard) => setCards(m => new Map(m).set(id, c)), [])
  const [goals, setGoals] = useState<ReadonlyMap<string, GoalRead>>(new Map())
  const onGoal = useCallback((id: string, g: GoalRead) => setGoals(m => new Map(m).set(id, g)), [])
  const withGoal = goalPresets()
  const opening = lobbyGoal(goals, line)
  const goalReaders = withGoal.map(p => <GoalReader key={`goal|${p.id}|${line ?? ''}`} preset={p} line={line} onGoal={onGoal} />)
  const all = lobbyGroups(new Map([...cards, ...withGoal.map(p => [p.id, goalTile(p, goals.get(p.id))] as const)]), line)
  // The totals at the top, drawn as a summary's strip (Owner 12-08): a tile picks its bucket alone, All shows every one.
  const totals = lobbyTotals(all)
  const [picked, setPicked] = useState<string | null>(null)
  const bucket = picked && totals.some(t => `lobby-${t.bucket}` === picked) ? (picked.slice('lobby-'.length) as Bucket) : null
  const groups = filterGroups(all, bucket)
  const readers = UI_PRESETS.filter(p => conclusionOf(p) && !p.goal)
  const reading = readers.some(p => (cards.get(p.id)?.kind ?? 'reading') === 'reading') || withGoal.some(p => (goals.get(p.id)?.kind ?? 'reading') === 'reading')
  // The agent's face (W5): the same groups, tiles and totals as text, once every tile has read.
  if (text)
    return (
      <main className="brief" data-testid="brief-lobby-text">
        {goalReaders}
        {readers.map(p => <TileReader key={`${p.id}|${line ?? ''}`} preset={p} line={line} onCard={onCard} />)}
        <p className="brief-as-head" data-testid="brief-as-head"><span className="brief-as-switch" role="group" aria-label="View"><a className="brief-as" href={lobbyHref(line, false)} title="The same view drawn for a person">Page</a><span className="brief-as" aria-current="page">Agent view</span></span><span>what get_brief gives with neither b nor preset</span></p>
        <pre className="brief-text" data-testid="brief-text">{reading ? 'reading the system…' : lobbyText(all, opening)}</pre>
      </main>
    )
  return (
    <main className="brief brief-lobby" data-testid="brief-lobby" data-wide="">
      {/* The same head as every brief page, at the top level (Owner 12-07): the level chip, the account on the right. */}
      <BriefHead
        title="Every summary page, by group: how each stands"
        of={head}
        text={lobbyHref(line, true)}
        // The way into the Ops Console (Owner 12-08): the Console is the same app at no hash.
        scope={<a className="lobby-console" href="#" title="Open the Ops Console">Ops Console ›</a>}
        summary={totalCards(totals)}
        picked={bucket ? picked : null}
        onPick={setPicked}
      />
      <p className="lobby-none"><a href={lobbyAddress('now', null)}>Every domain, one kind at a time ›</a></p>
      <AskBox line={line} />
      {goalReaders}
      {opening && !bucket ? <SummaryGoalView s={opening} /> : null}
      {bucket ? null : <OwnSummaries user={user} />}
      {readers.map(p => <TileReader key={`${p.id}|${line ?? ''}`} preset={p} line={line} onCard={onCard} />)}
      {groups.map(g => (
        <section key={g.group} className="lobby-group" data-group={g.group} aria-labelledby={`lobby-${g.group}`}>
          <h2 className="lobby-group-h" id={`lobby-${g.group}`} title={g.about}>
            {g.title}<span className="lobby-count">{g.tiles.length}</span>
            {g.you ? <span className="lobby-you"><i aria-hidden="true" />{g.you} {CARD_STATE_WORD.you.toLowerCase()}</span> : null}
          </h2>
          {g.tiles.length ? (
            <div className="lobby-tiles">{g.tiles.map(t => <Tile key={t.preset.id} t={t} />)}</div>
          ) : (
            <p className="lobby-empty">{g.empty}</p>
          )}
        </section>
      ))}
    </main>
  )
}
