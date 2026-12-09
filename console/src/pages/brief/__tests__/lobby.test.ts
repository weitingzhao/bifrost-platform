import { describe, expect, it } from 'vitest'
import type { RegisteredPreset } from '../blockRegistry'
import type { CardSummary } from '../cards/cardTypes'
import { parseBriefHash } from '../briefSpec'
import { type TileCard, askLobby, bucketOf, conclusionAddress, conclusionOf, filterGroups, lobbyGroups, lobbyText, lobbyTotals, totalCards } from '../lobby'

/*
 * The lobby (Brief spec S6, S7, 3a; bifrost-ui VISUAL-LANGUAGE, Lobby). Source: Owner 12-08 「广场一字排开……也没有对这些
 * summary 来进行一个分类」. Each case below fails on the flat lobby it replaced (one grid, no groups, no lights).
 */

const preset = (id: string, group: RegisteredPreset['group'], blocks: string[], line = `${id}-seat`): RegisteredPreset =>
  ({ id, name: id[0]!.toUpperCase() + id.slice(1), answers: `what ${id} answers`, url: `#brief?preset=${id}&line=<line>`, owner: line, line, blocks, group })

const card = (id: string, over: Partial<CardSummary>): TileCard => ({
  kind: 'card',
  card: { id, name: id, scope: '', at: null, every: '', href: `#brief?b=${id}`, source: 'system', size: 's', exceptions: [], main: { value: '1', unit: '' }, say: `${id} says`, state: 'clear', ...over } as CardSummary,
})

const PRESETS = [
  preset('plan', 'whole', ['plan-conclusion', 'plan-items']),
  preset('architecture', 'whole', ['ci-conclusion', 'bus-conclusion']),
  preset('bus', 'interface', ['bus-conclusion']),
  preset('ci', 'interface', ['ci-conclusion']),
  preset('map', 'interface', ['map-conclusion']),
  preset('foundation', 'interface', ['foundation-conclusion', 'plan-conclusion']),
  preset('sdk', 'cross', ['widget-inventory']),
]

describe('lobby groups', () => {
  it('draws the four groups in order and keeps an empty one', () => {
    const g = lobbyGroups(new Map(), null, PRESETS)
    expect(g.map(x => x.group)).toEqual(['whole', 'domain', 'interface', 'cross'])
    expect(g.map(x => x.tiles.length)).toEqual([2, 0, 4, 1])
    expect(g[1]!.empty).toBe('no business summary yet')
  })

  it('puts the reddest first: a lit tile, then one that wants a look, then a clear one, then none', () => {
    const cards = new Map<string, TileCard>([
      ['bus', card('bus-conclusion', { state: 'clear' })],
      ['ci', card('ci-conclusion', { state: 'watch' })],
      ['map', card('map-conclusion', { state: 'watch', main: { value: '2', unit: '', tone: 'you' } })],
      ['foundation', { kind: 'unread', why: 'evaluation 503' }],
    ])
    const inter = lobbyGroups(cards, null, PRESETS)[2]!
    expect(inter.tiles.map(t => t.preset.id)).toEqual(['map', 'ci', 'bus', 'foundation'])
    expect(inter.you).toBe(1)
    // Positive control: with no lights the same tiles fall back to their names.
    expect(lobbyGroups(new Map(), null, PRESETS)[2]!.tiles.map(t => t.preset.id)).toEqual(['bus', 'ci', 'foundation', 'map'])
  })

  it('takes a page\'s own conclusion first and lets a page of several say it gathers them', () => {
    const [foundation, architecture, sdk] = ['foundation', 'architecture', 'sdk'].map(id => PRESETS.find(p => p.id === id)!)
    expect(conclusionOf(foundation!)).toBe('foundation-conclusion')
    expect(conclusionOf(architecture!)).toBeNull()
    expect(conclusionOf(sdk!)).toBeNull()
    const whole = lobbyGroups(new Map(), null, PRESETS)[0]!
    expect(whole.tiles.find(t => t.preset.id === 'architecture')!.card).toEqual({ kind: 'gathers', n: 2 })
    expect(lobbyGroups(new Map(), null, PRESETS)[3]!.tiles[0]!.card).toEqual({ kind: 'none' })
  })

  it('reads a tile at the lobby\'s line', () => {
    expect(conclusionAddress(PRESETS[2]!, '10-cockpit')).toBe('#brief?b=bus-conclusion@s&line=10-cockpit')
    expect(conclusionAddress(PRESETS[2]!, null)).toBe('#brief?b=bus-conclusion@s&line=bus-seat')
  })
})

describe('lobby totals and filter (Owner 12-08: the lobby says the whole at its top and filters by it, as a summary does)', () => {
  const cards = new Map<string, TileCard>([
    ['bus', card('bus-conclusion', { state: 'watch', main: { value: '9', unit: '', tone: 'waiting' } })],
    ['map', card('map-conclusion', { state: 'watch', main: { value: '2', unit: '', tone: 'waiting' } })],
    ['ci', card('ci-conclusion', { state: 'watch' })],
    ['plan', card('plan-conclusion', { state: 'clear' })],
    ['foundation', { kind: 'unread', why: 'evaluation 503' }],
  ])
  const groups = lobbyGroups(cards, null, PRESETS)

  it('puts every tile in one bucket and counts each bucket once', () => {
    const totals = lobbyTotals(groups)
    expect(totals.map(t => [t.bucket, t.tiles.map(x => x.preset.id)])).toEqual([
      ['waiting', ['bus', 'map']], ['look', ['ci']], ['clear', ['plan']], ['unread', ['foundation']], ['none', ['architecture', 'sdk']],
    ])
    expect(totals.reduce((n, t) => n + t.tiles.length, 0)).toBe(PRESETS.length)
  })

  it('tells a tile still reading from one not read', () => {
    const g = lobbyGroups(new Map(), null, PRESETS)
    expect(bucketOf(g[2]!.tiles.find(t => t.preset.id === 'bus')!)).toBe('reading')
    expect(bucketOf(groups[2]!.tiles.find(t => t.preset.id === 'foundation')!)).toBe('unread')
  })

  // 2026-12-09, the map's line: its Poor summary read Waiting on you in the lobby, with nothing waiting on the Owner; a
  // verdict borrows the state colours, and the lobby read the colour as a state.
  it('reads a verdict as its own word, in its colour and order, never as work waiting on someone', () => {
    const g = lobbyGroups(new Map<string, TileCard>([
      ['map', card('map-conclusion', { state: 'watch', main: { value: '0 / 4', unit: '', tone: 'you', grade: 'Poor' } })],
      ['bus', card('bus-conclusion', { state: 'clear', main: { value: '4 / 4', unit: '', tone: 'done', grade: 'Healthy' } })],
      ['ci', card('ci-conclusion', { state: 'watch', main: { value: '2', unit: '', tone: 'waiting' } })],
    ]), null, PRESETS).find(x => x.group === 'interface')!
    expect(g.tiles.slice(0, 3).map(t => [t.preset.id, t.word, t.colour, t.light, bucketOf(t)])).toEqual([
      ['map', 'Poor', 'you', null, 'look'], ['ci', 'Waiting on others', 'waiting', 'waiting', 'waiting'], ['bus', 'Healthy', 'done', null, 'clear']])
    expect(g.you).toBe(0)
  })

  it('cuts the groups to one bucket and leaves out a group with none of it', () => {
    expect(filterGroups(groups, 'waiting').map(g => [g.group, g.tiles.map(t => t.preset.id)])).toEqual([['interface', ['bus', 'map']]])
    // Positive control: no bucket keeps every group, the empty one too.
    expect(filterGroups(groups, null).map(g => g.group)).toEqual(['whole', 'domain', 'interface', 'cross'])
  })

  it('draws a bucket as a strip card, its count in its light', () => {
    const [waiting, , clear, unread] = totalCards(lobbyTotals(groups))
    expect([waiting!.id, waiting!.name, waiting!.main.value, waiting!.main.unit, waiting!.main.tone]).toEqual(['lobby-waiting', 'Waiting on others', '2', 'summaries', 'waiting'])
    expect(clear!.main.tone).toBe('done')
    expect([unread!.main.unit, unread!.main.tone, unread!.say]).toEqual(['summary', 'none', 'Foundation'])
  })
})

describe('lobby ask box (Brief spec 3a)', () => {
  const blocks = [
    { id: 'bus-unread', product: 'brief', kind: 'block', name: 'Unread mail', answers: 'Which mailboxes hold unread letters', ask: ['信箱怎么样'], ask_source: 'owner', url: '#brief?b=bus-unread&line=<line>', owner: 'bus', line: 'bus-seat', reads: [] },
    { id: 'ci-runs', product: 'brief', kind: 'block', name: 'Runs', answers: 'How many CI runs', ask: [], ask_source: 'guessed', url: '#brief?b=ci-runs', owner: 'ci', line: 'ci-seat', reads: [] },
  ] as never[]

  it('finds a summary by its name and a block by its way to ask, summaries first, as the registry route matches', () => {
    expect(askLobby('BUS', null, blocks, PRESETS).map(h => [h.kind, h.id, h.href])).toEqual([['summary', 'bus', '#brief?preset=bus&line=bus-seat']])
    expect(askLobby('信箱', '10-cockpit', blocks, PRESETS).map(h => [h.kind, h.id, h.href])).toEqual([['block', 'bus-unread', '#brief?b=bus-unread&line=10-cockpit']])
  })

  it('answers nothing for no words and for words nothing holds', () => {
    expect(askLobby('  ', null, blocks, PRESETS)).toEqual([])
    expect(askLobby('weather', null, blocks, PRESETS)).toEqual([])
  })
})

describe('lobby text face (W5)', () => {
  it('says the same groups, counts and order as the page', () => {
    const cards = new Map<string, TileCard>([['map', card('map-conclusion', { state: 'watch', main: { value: '2', unit: 'off the map', tone: 'you' } })]])
    const text = lobbyText(lobbyGroups(cards, null, PRESETS))
    expect(text.split('\n').filter(l => l.startsWith('## '))).toEqual(['## Whole project (2)', '## Business domains (0)', '## Interface lines (4 · 1 Waiting on you)', '## Cross-cutting (1)'])
    expect(text.split('\n')[1]).toBe('Totals: 1 Waiting on you · 4 Still reading · 2 No conclusion of its own')
    expect(text).toContain('no business summary yet')
    expect(text).toContain('Map (preset=map&line=map-seat): Waiting on you · 2 off the map · map-conclusion says')
    expect(text).toContain('Architecture (preset=architecture&line=architecture-seat): 2 conclusions')
    expect(text).toContain('Sdk (preset=sdk&line=sdk-seat): no conclusion')
  })

  it('is what #brief with nothing but line= and as= asks for', () => {
    expect(parseBriefHash('#brief').lobby).toBe(true)
    expect(parseBriefHash('#brief?line=10-cockpit&as=text').lobby).toBe(true)
    expect(parseBriefHash('#brief?preset=plan&line=10-cockpit').lobby).toBe(false)
  })
})
