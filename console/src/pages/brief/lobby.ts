import { PRESET_GROUPS, type PresetGroup, type RegisteredBlock, type RegisteredPreset, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { type SummaryGoal, summaryGoalText } from './summaryGoal'
import { CARD_STATE_WORD, type CardState, type CardSummary } from './cards/cardTypes'

/*
 * The lobby (Brief spec S6, S7, 3a): every summary page as a tile, in its group (whole, domain, interface, cross), each
 * tile lit by its page's first *-conclusion card and the reddest first. The page and the text face both draw from
 * lobbyGroups, so they say the same tiles in the same order with the same numbers (W5). The light is the card's own
 * (its number's colour): the lobby works nothing out.
 */

/** Each group's heading and what its pages are (bifrost-ui VISUAL-LANGUAGE, Widgets, Lobby). */
export const GROUP_WORDS: Record<PresetGroup, { title: string; about: string; empty: string }> = {
  whole: { title: 'Whole project', about: 'Every line at once: the plan and the architecture.', empty: 'no whole-project summary yet' },
  domain: { title: 'Business domains', about: 'One business domain each.', empty: 'no business summary yet' },
  interface: { title: 'Interface lines', about: 'The lines the others stand on: map, compute, station, audit, bus, foundation.', empty: 'no interface summary yet' },
  cross: { title: 'Cross-cutting', about: 'What runs across every line: the SDK, what is owed, verification.', empty: 'no cross-cutting summary yet' },
}

/** A gathering page's sentence (TileCard gathers). */
export const GATHERS_SAY = 'every line\'s conclusion on one page'

/** The order of the lights within a group (Lists' state order); a tile with no state colour, one not read and one with
 *  no conclusion come after, in that order; the same light by name. */
const ORDER: readonly CardState[] = ['you', 'doing', 'waiting', 'idle', 'todo', 'done']

/** What a tile knows of its conclusion: the card, still reading, or none on that page; a page that gathers several
 *  lines' conclusions (preset=architecture) says how many it gathers, and its tile takes none of them as its own (the
 *  first would only repeat that line's tile). */
export type TileCard = { kind: 'card'; card: CardSummary } | { kind: 'reading' } | { kind: 'unread'; why: string } | { kind: 'none' } | { kind: 'gathers'; n: number }

export type LobbyTile = { preset: RegisteredPreset; href: string; conclusion: string | null; card: TileCard; /** The state some work is in, when the card's number says one. */ light: CardState | null; /** The tile's colour, its number's: a state's, or a verdict's (grade). */ colour: CardState | null; /** The words by the tile's dot: the verdict, else the state; null when the card has neither. */ word: string | null }
export type LobbyGroup = { group: PresetGroup; title: string; about: string; empty: string; tiles: LobbyTile[]; you: number }

/** Every *-conclusion block the page shows, in its order. */
export const conclusionsOf = (p: RegisteredPreset): string[] => p.blocks.filter(b => b.endsWith('-conclusion'))

/** The page's conclusion block (S7): its own (<preset>-conclusion), else its only one; none when it shows none, or
 *  several and none its own (it gathers them, see TileCard). preset=foundation shows the plan's too: its own leads. */
export const conclusionOf = (p: RegisteredPreset): string | null => {
  const c = conclusionsOf(p)
  return c.includes(`${p.id}-conclusion`) ? `${p.id}-conclusion` : c.length === 1 ? c[0]! : null
}

/** The line a preset's page opens at: the lobby's line where the page takes any line (<line>), else its own. */
const lineOf = (p: RegisteredPreset, line: string | null): string | null => (p.url.includes('<line>') ? line ?? p.line : new URLSearchParams(p.url.split('?')[1] ?? '').get('line'))

/** The preset's address: a page any line has opens at the lobby's line, else at the preset's own. */
export const presetAddress = (p: RegisteredPreset, line: string | null): string => p.url.replace('<line>', encodeURIComponent(line ?? p.line))

/** The address of the page's conclusion card alone, at the line the page opens at: what the tile reads. */
export function conclusionAddress(p: RegisteredPreset, line: string | null): string | null {
  const c = conclusionOf(p)
  if (!c) return null
  const at = lineOf(p, line)
  return `#brief?b=${c}@s${at ? `&line=${encodeURIComponent(at)}` : ''}`
}

/** A tile's light, colour and word (LobbyTile). A verdict's colour is no state: a Poor summary is red with nothing
 *  waiting on anyone (sdk-widget-shell/I43). A card that could not read its number has none of the three. */
export function lightOf(c: TileCard): Pick<LobbyTile, 'light' | 'colour' | 'word'> {
  const none = { light: null, colour: null, word: null }
  if (c.kind !== 'card' || c.card.state === 'unmeasured') return none
  const { tone, grade } = c.card.main
  const colour = tone && (ORDER as readonly string[]).includes(tone) ? (tone as CardState) : null
  if (grade) return { light: null, colour, word: grade }
  return colour ? { light: colour, colour, word: CARD_STATE_WORD[colour] } : none
}

function rank(t: LobbyTile): number {
  if (t.colour) return ORDER.indexOf(t.colour)
  // A card that wants a look (watch) with no state colour comes before the clear ones, right after the lit.
  if (t.card.kind === 'card') return t.card.card.state === 'unmeasured' ? ORDER.length + 1 : t.card.card.state === 'watch' ? ORDER.length - 0.5 : ORDER.length
  if (t.card.kind === 'gathers') return ORDER.length
  return t.card.kind === 'unread' ? ORDER.length + 1 : t.card.kind === 'reading' ? ORDER.length + 2 : ORDER.length + 3
}

/** The lobby's groups in PRESET_GROUPS order, an empty group kept (its emptiness says something), each group's tiles
 *  the reddest first. cards: each preset's conclusion as read; a preset with none is no conclusion. */
export function lobbyGroups(cards: ReadonlyMap<string, TileCard>, line: string | null, presets: readonly RegisteredPreset[] = UI_PRESETS): LobbyGroup[] {
  return PRESET_GROUPS.map(group => {
    const tiles = presets.filter(p => p.group === group).map(p => {
      const conclusion = conclusionOf(p)
      const n = conclusionsOf(p).length
      const card: TileCard = conclusion || p.goal ? cards.get(p.id) ?? { kind: 'reading' } : n ? { kind: 'gathers', n } : { kind: 'none' }
      return { preset: p, href: presetAddress(p, line), conclusion, card, ...lightOf(card) }
    }).sort((a, b) => rank(a) - rank(b) || a.preset.name.localeCompare(b.preset.name))
    return { group, ...GROUP_WORDS[group], tiles, you: tiles.filter(t => t.light === 'you').length }
  })
}

/** A tile as one line of the text face: its light, its number and its sentence, or why it has none. */
export function tileText(t: LobbyTile): string {
  const at = t.href.replace(/^#brief\?/, '')
  if (t.card.kind === 'none') return `${t.preset.name} (${at}): no conclusion`
  if (t.card.kind === 'gathers') return `${t.preset.name} (${at}): ${t.card.n} conclusions · ${GATHERS_SAY}`
  if (t.card.kind === 'reading') return `${t.preset.name} (${at}): not read yet`
  if (t.card.kind === 'unread') return `${t.preset.name} (${at}): not read · ${t.card.why}`
  const c = t.card.card
  if (c.state === 'unmeasured') return `${t.preset.name} (${at}): not read · ${c.say}`
  const light = t.word ? `${t.word} · ` : ''
  return `${t.preset.name} (${at}): ${light}${c.main.value}${c.main.unit ? ` ${c.main.unit}` : ''} · ${c.say}`
}

/** The lobby's text face: the same groups, tiles and order as the page. */
export function lobbyText(groups: readonly LobbyGroup[], goal: SummaryGoal | null = null, head = 'Summaries · every summary page, by group'): string {
  const totals = lobbyTotals(groups)
  const out = [head, ...(goal ? ['', summaryGoalText(goal), ''] : []), `Totals: ${totals.map(t => `${t.tiles.length} ${t.word}`).join(' · ')}`]
  for (const g of groups) {
    out.push('', `## ${g.title} (${g.tiles.length}${g.you ? ` · ${g.you} ${CARD_STATE_WORD.you}` : ''})`, g.about)
    if (!g.tiles.length) out.push(g.empty)
    for (const t of g.tiles) out.push(`- ${tileText(t)}`)
  }
  return out.join('\n')
}

/** The lobby's totals (Owner 12-08: the lobby, like a summary, says the whole at its top and filters by it): each tile
 *  falls in one bucket, its light when it has one, else how its conclusion stands (a verdict is all well or wants a look). Order: the lights in Lists' order,
 *  then wants a look, all well, not read, no conclusion of its own. */
export const BUCKETS = [...ORDER, 'look', 'clear', 'unread', 'reading', 'none'] as const
export type Bucket = (typeof BUCKETS)[number]
export const BUCKET_WORD: Record<Bucket, string> = { ...CARD_STATE_WORD, look: 'Wants a look', clear: 'All well', unread: 'Not read', reading: 'Still reading', none: 'No conclusion of its own' }

export function bucketOf(t: LobbyTile): Bucket {
  if (t.light) return t.light
  const c = t.card
  if (c.kind === 'card' && c.card.main.grade && c.card.state !== 'unmeasured') return t.colour === 'done' ? 'clear' : 'look'
  if (c.kind === 'card') return c.card.state === 'watch' ? 'look' : c.card.state === 'clear' ? 'clear' : 'unread'
  return c.kind === 'unread' ? 'unread' : c.kind === 'reading' ? 'reading' : 'none'
}

export type LobbyTotal = { bucket: Bucket; word: string; tiles: LobbyTile[] }

/** Every bucket that holds a tile, in BUCKETS order, with its tiles in the groups' order. */
export function lobbyTotals(groups: readonly LobbyGroup[]): LobbyTotal[] {
  const all = groups.flatMap(g => g.tiles)
  return BUCKETS.map(bucket => ({ bucket, word: BUCKET_WORD[bucket], tiles: all.filter(t => bucketOf(t) === bucket) })).filter(x => x.tiles.length)
}

/** The groups cut to one bucket: a group with none of it is left out; null keeps every group whole. */
export function filterGroups(groups: readonly LobbyGroup[], bucket: Bucket | null): LobbyGroup[] {
  if (!bucket) return [...groups]
  return groups.map(g => ({ ...g, tiles: g.tiles.filter(t => bucketOf(t) === bucket) })).filter(g => g.tiles.length)
}

/** The totals as the summary strip draws them: a card per bucket, its count in its light's colour. */
export function totalCards(totals: readonly LobbyTotal[]): CardSummary[] {
  const tone = (b: Bucket): CardSummary['main']['tone'] => ((ORDER as readonly string[]).includes(b) ? (b as CardState) : b === 'clear' ? 'done' : 'none')
  return totals.map(t => ({
    id: `lobby-${t.bucket}`, name: t.word, scope: '', at: null, every: '', href: '#brief', source: 'system', size: 's', exceptions: [], state: 'clear', chart: null,
    main: { value: String(t.tiles.length), unit: t.tiles.length === 1 ? 'summary' : 'summaries', tone: tone(t.bucket) },
    say: t.tiles.map(x => x.preset.name).join(', '),
  }) as CardSummary)
}

/** One answer of the lobby's ask box: a summary page or a block, and its address. */
export type AskHit = { kind: 'summary' | 'block'; id: string; name: string; answers: string; href: string }

/** The lobby's ask box (Brief spec 3a): the summaries and blocks whose name, answers or ways to ask hold the words, the
 *  same rule as GET /catalog/ui-blocks?ask= (catalog/blocks.go matches: one phrase, case ignored), read from the registry
 *  this page was built with (ZONE-2: the engine serves no registry read). Summaries first, then blocks, at most max. */
export function askLobby(words: string, line: string | null, blocks: readonly RegisteredBlock[] = UI_BLOCKS, presets: readonly RegisteredPreset[] = UI_PRESETS, max = 8): AskHit[] {
  const w = words.trim().toLowerCase()
  if (!w) return []
  const has = (...xs: (string | undefined)[]) => xs.some(x => (x ?? '').toLowerCase().includes(w))
  const at = (url: string, own: string) => url.replace('<line>', encodeURIComponent(line ?? own))
  const summaries: AskHit[] = presets.filter(p => has(p.name, p.answers)).map(p => ({ kind: 'summary', id: p.id, name: p.name, answers: p.answers, href: presetAddress(p, line) }))
  const found: AskHit[] = blocks.filter(b => has(b.name, b.answers, ...b.ask)).map(b => ({ kind: 'block', id: b.id, name: b.name, answers: b.answers, href: at(b.url, b.line) }))
  return [...summaries, ...found].slice(0, max)
}
