import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseBriefHash, briefHash } from '../briefSpec'
import { buildBlocks, type BriefSources } from '../briefModel'
import { briefCards, blocksBesideCards } from '../briefCards'
import type { HandedTask } from '../handedOut'
import { headParts } from '../headParts'
import { cardWidget } from '../widgets/card'

// 2026-12-05, task m_01M942Z29H (the station's page, station-page-spec v1): five blocks of the station's own and four
// services blocks, each as a card, read from the desk's tasks, every thread's unread mail, the roster and the hints.

const NOW = Date.parse('2026-12-05T23:47:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
const task = (id: string, state: string, min: number, from = 'thread:local_ui'): HandedTask => ({ task_id: id, from, to: 'roster:11-station', summary: `task ${id}`, spec: { task: `do ${id}` }, at: ago(min), state, need_by: null, overdue: false })

function sources(over: Partial<BriefSources> = {}): BriefSources {
  return {
    evaluation: { ok: true, data: { readings: [{ name: 'guard_blocks', value: 63, labels: { by_rule: 'owner 31, approval 10, push-main 10' } }] } },
    seats: { ok: true, data: [{ seat: '11-station', title: 'Station', thread: 'thread:local_station' }, { seat: '3-4-verify-release-ci', title: 'CI', thread: 'thread:local_ci' }] },
    stationTasks: { ok: true, data: { for: 'roster:11-station', tasks: [{ ...task('m_1', 'queued', 113), late: true }, task('m_2', 'claimed', 20), task('m_3', 'accepted', 900), task('m_4', 'returned', 800), task('m_5', 'delivered', 700)] } },
    stationAsks: { ok: true, data: { to: 'roster:11-station', since: ago(7 * 1440), asked: 6, answered: 5, unanswered: 1, reply_median_seconds: 600, open_oldest_seconds: 3600 } },
    allIdle: { ok: true, data: { unheard: [
      { thread: 'thread:local_station', unread: 3, oldest_at: ago(252), waiting_minutes: 252, busy: true },
      { thread: 'thread:local_ci', unread: 2, oldest_at: ago(1334), waiting_minutes: 1334 },
      { thread: 'thread:local_side', unread: 1, oldest_at: ago(90), waiting_minutes: 90 },
    ] } },
    guardHints: { ok: true, data: { days: 7, since: ago(7 * 1440), total: 5, first_recorded: '2026-12-05T22:09:24Z', kinds: [{ hint: 'ledger-unchanged', count: 4, sessions: 3, last: ago(10) }, { hint: 'progress-asked', count: 1, sessions: 1, last: ago(40) }] } },
    prodRecords: true,
    ...over,
  }
}

const cardsOf = (hash: string, src = sources()) => {
  const spec = parseBriefHash(hash)
  const built = buildBlocks(spec, src)
  return { spec, built, cards: briefCards(spec, built, NOW) }
}

describe('the station page', () => {
  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
  afterAll(() => { vi.useRealTimers() })

  it('preset=station asks for its fourteen cards and draws no table', () => {
    const { spec, built, cards } = cardsOf('#brief?preset=station&line=11-station')
    expect(spec.cards).toEqual(['station-conclusion', 'station-desk', 'station-doorbell', 'station-hints', 'station-lines', 'services-current', 'services-reach', 'services-gaps', 'station-law-text', 'services', 'services-can', 'services-lines', 'services-users', 'services-outcomes'])
    expect(spec.blocks).not.toContain('line-plan')
    expect(blocksBesideCards(spec, built)).toEqual([])
    expect(cards?.cards.map(c => c.id)).toEqual(spec.cards)
    // The address names the preset only: the blocks built to work the cards out are not written back.
    expect(briefHash(spec)).toBe('#brief?preset=station&line=11-station')
  })

  // 2026-12-06, PROD check of 5234d897: an address without line= titled the page "null · station".
  it('the head names the preset alone when the address names no line', () => {
    const { spec, built, cards } = cardsOf('#brief?preset=station')
    expect(headParts(spec, built, cards).title).not.toContain('null')
    const named = cardsOf('#brief?preset=station&line=11-station')
    expect(headParts(named.spec, named.built, named.cards).title).toBe('11-station · station')
  })

  it('the desk counts open tasks and the station thread\'s unread letters; a queued task past 30 min is the exception', () => {
    const desk = cardsOf('#brief?b=station-desk@s&line=11-station').cards!.cards[0]!
    expect(desk.main).toEqual({ value: '3', unit: 'open: 2 tasks, 1 ask · 3 letters unread' })
    expect(desk.say).toBe('1 task unread for 113 min')
    expect(desk.exceptions[0]!.key).toBe('idle') // red is only for what waits on the Owner (design review 12-05 #1)
    expect(desk.foot).toEqual(['returned 1 of 3 delivered', 'asked 6 in 7 d · answered 5 · unanswered 1 (oldest 60 min) · reply median 10 min'])
  })

  // m_01M9EJWW0P (12-09): late is the read's word; the page has no threshold of its own.
  it('the desk calls a task late only when the read does', () => {
    const desk = cardsOf('#brief?b=station-desk@s&line=11-station', sources({ stationTasks: { ok: true, data: { for: 'roster:11-station', tasks: [task('m_1', 'queued', 113)] } } })).cards!.cards[0]!
    expect(desk.say).toBe('1 open, oldest 113 min')
    expect(desk.exceptions).toEqual([])
  })

  // 2026-12-10: PROD's desk said 2 open, one of them handed by the station to another line.
  it('the desk leaves out a task the station handed to another line', () => {
    const out = { ...task('m_9', 'claimed', 1800, 'thread:local_station'), to: 'thread:local_ci' }
    const own = { ...task('m_8', 'claimed', 20), to: 'thread:local_station' }
    const s = sources({ stationTasks: { ok: true, data: { for: 'thread:local_station', tasks: [out, own] } } })
    expect(cardsOf('#brief?b=station-desk@s&line=11-station', s).cards!.cards[0]!.say).toBe('1 open, oldest 20 min')
  })

  it('the doorbell counts sessions with mail and no sign of life; a seated one is the exception, named by the roster', () => {
    const bell = cardsOf('#brief?b=station-doorbell@s&line=11-station').cards!.cards[0]!
    // One sits nowhere: said beside, so that this is the number Who is here gives.
    expect([bell.main.value, bell.say]).toEqual(['1', expect.stringMatching(/; 1 more in no seat$/)])
    expect(bell.exceptions.map(e => e.text)).toEqual(['CI: 2 unread'])
    expect(bell.chart?.kind).toBe('dots')
  })

  it('the conclusion adds the desk\'s tasks and letters, the oldest first; law text not measured is said, never 0', () => {
    const c = cardsOf('#brief?b=station-conclusion@s&line=11-station').cards!.cards[0]!
    expect(c.main.value).toBe('6')
    expect(c.say).toBe('2 tasks, 1 ask and 3 letters wait on the station; oldest 4 h 12 min')
    expect(c.notMeasured?.some(n => n.startsWith('law text'))).toBe(true)
    expect(c.size).toBe('hero')
  })

  // 2026-12-06 UI CoS task, then design re-review 6131e356: tasks, letters and sessions are no one whole, so no bar; each
  // is its own number side by side, and the law text not measured says so in its place, never 0.
  it('the conclusion puts tasks, letters, silent sessions and the law text side by side, with no bar', () => {
    const c = cardsOf('#brief?b=station-conclusion@s&line=11-station').cards!.cards[0]!
    expect(c.chart).toBeNull()
    expect(c.legend?.map(p => [p.label, p.shown ?? p.value])).toEqual([['tasks', 2], ['letters', 3], ['asks unanswered', 1], ['silent sessions', 1], ['law text', 'not measured']])
    // The conclusion format v1 (owner_said 2f575735): the Interface line first, from the map's capabilities; this
    // fixture reads none, so it says so (interfaceLine's own test covers the counted form).
    expect(c.side).toEqual(['Interface: not read'])
  })

  // 2026-12-06, letter m_01M951EGME (station page gap 2): the asks to the station come from letters-asks through the
  // engine. Positive case above (one unanswered ask joins the desk's and the conclusion's main number); negative
  // control: asks not read are said not measured and counted as nothing, never 0 asks.
  it('asks not read are said not measured on the desk and the conclusion, and add nothing to the main number', () => {
    const src = sources({ stationAsks: { ok: false, reason: 'engine does not serve letters-asks' } })
    const desk = cardsOf('#brief?b=station-desk@s&line=11-station', src).cards!.cards[0]!
    expect(desk.main.value).toBe('2')
    expect(desk.main.unit).toContain('asks not measured')
    const c = cardsOf('#brief?b=station-conclusion@s&line=11-station', src).cards!.cards[0]!
    expect(c.main.value).toBe('5')
    expect(c.legend?.find(p => p.label === 'asks unanswered')?.shown).toBe('not measured')
  })

  // 2026-12-07: capability_misses v3 (labels harness and line) counts from 12-08 00:00 CT; the card said not measured
  // whatever the reading held. Positive control: an uncovered window keeps the reading's own note, never 0.
  it("agents' misses counts the searches that found nothing, by harness and by line", () => {
    const miss = (harness: string, line: string, value: number) => ({ name: 'capability_misses', labels: { harness, line }, value, unit: 'count' })
    const src = sources({ evaluation: { ok: true, data: { readings: [miss('claude', 'ui', 3), miss('claude', 'no_seat', 2), miss('codex', 'ui', 1)] } } })
    const m = cardsOf('#brief?b=services-gaps@s&line=11-station', src).cards!.cards[0]!
    expect(m.main).toEqual({ value: '6', unit: 'searches found nothing' })
    expect(m.size).toBe('m')
    expect(m.say).toBe('claude 5 · codex 1')
    expect(m.exceptions?.map(e => [e.text, e.aside])).toEqual([['ui: 4', ''], ['no seat: 2', 'upper bound']])
    const early = sources({ evaluation: { ok: true, data: { readings: [{ name: 'capability_misses', value: null, unit: 'count', status: 'unmeasured', note: 'misses are recorded from 2026-12-08T06:00:00Z; this window starts earlier' }] } } })
    const e = cardsOf('#brief?b=services-gaps@s&line=11-station', early).cards!.cards[0]!
    expect(e.state).toBe('unmeasured')
    expect(e.say).toBe('misses are recorded from Dec 8, 00:00 CT; this window starts earlier')
  })

  // 2026-12-07: 8-3's per-line readings (line_guard_blocks, line_wall_blocks) and capability_misses say where each line
  // was stopped. no_seat is never a line: it is said apart, an upper bound, never dropped.
  it('station-lines says where each line was stopped, with what sits no seat apart', () => {
    const g = (line: string, value: number) => ({ name: 'line_guard_blocks', labels: { line, domain: line }, value, unit: 'count' })
    const w = (line: string, value: number, top_wall: string) => ({ name: 'line_wall_blocks', labels: { line, top_wall, share: '0' }, value, unit: 'count', note: 'the sessions of 560 commits were not read in time' })
    const src = sources({ evaluation: { ok: true, data: { readings: [
      g('station', 22), g('coordination', 11), g('ui', 9), g('no_seat', 4),
      w('ui', 39, 'ci_strict'), w('coordination', 9, 'ci_strict'), w('no_seat', 922, 'policy_covers'),
      { name: 'capability_misses', value: null, unit: 'count', status: 'unmeasured', note: 'misses are recorded from 2026-12-08T06:00:00Z; this window starts earlier' },
    ] } } })
    const card = cardsOf('#brief?b=station-lines@s&line=11-station', src).cards!.cards[0]!
    expect(card.main).toEqual({ value: '3', unit: 'lines stopped' })
    expect(card.say).toBe('ui most: 9 refused, 39 walls')
    expect(card.notMeasured).toContain('walls of no seat: 922 of 970')
    const [t] = buildBlocks(parseBriefHash('#brief?b=station-lines&line=11-station'), src)
    // This fixture's asks come from a server without by_from: that column is not measured, with why.
    expect(t.rows.map(r => r.map(x => x.text))).toEqual([
      ['ui', '9', '39', 'ci_strict', 'not measured', 'not measured'],
      ['station', '22', '0', '–', 'not measured', 'not measured'],
      ['coordination', '11', '9', 'ci_strict', 'not measured', 'not measured'],
      ['no seat', '4', '922', '–', '–', '–'],
    ])
    const asks = { ok: true as const, data: { to: 'roster:11-station', since: ago(7 * 1440), asked: 7, by_from: { ui: 4, plan: 2, unknown: 1 }, answered: 6, unanswered: 1, reply_median_seconds: 600, open_oldest_seconds: 3600 } }
    const [withAsks] = buildBlocks(parseBriefHash('#brief?b=station-lines&line=11-station'), { ...src, stationAsks: asks })
    expect(withAsks.rows.map(r => [r[0].text, r[5].text])).toEqual([['ui', '4'], ['station', '0'], ['coordination', '0'], ['plan', '2'], ['no seat', '1']])
    expect(t.notes?.join(' ')).toContain('922 of 970 sit no seat; the sessions of 560 commits were not read in time')
    expect(t.notes?.join(' ')).toContain('misses are recorded from Dec 8, 00:00 CT')
  })

  it('law text says not measured until its reading comes, and counts it when it does', () => {
    const none = cardsOf('#brief?b=station-law-text@s&line=11-station').cards!.cards[0]!
    expect(none.state).toBe('unmeasured')
    const src = sources({ evaluation: { ok: true, data: { readings: [{ name: 'law_scan_owner_law', value: 2 }] } } })
    const two = cardsOf('#brief?b=station-law-text@s&line=11-station', src).cards!.cards[0]!
    expect(two).toMatchObject({ main: { value: '2', unit: 'rows off the law' }, state: 'unmeasured' })
    // sdk-audit m_01M9JE1XN7: the scan says of how many, and the share of its goal is known.
    const of = cardsOf('#brief?b=station-law-text@s&line=11-station', sources({ evaluation: { ok: true, data: { readings: [{ name: 'law_scan_owner_law', value: 2, labels: { of: '50' } }] } } })).cards!.cards[0]!
    expect(cardWidget(of, 'health')).toMatchObject({ met: false, share: { good: 48, of: 50 } })
  })

  it('hints and refusals: refusals by rule from guard_blocks, hints from the hints read', () => {
    const h = cardsOf('#brief?b=station-hints@s&line=11-station').cards!.cards[0]!
    // The fixture's window starts Nov 28, before hints were first recorded on Dec 5 (11-station, 12-05 20:08 CT).
    expect(h.main).toEqual({ value: '51', unit: 'refusals · 5 hints · recorded since Dec 5' })
    expect(h.say).toBe('owner refused 31 times')
  })

  // 12-07 8-3 (platform cc58f4ff4): guard_hint_adoption_ratio says whether a hint was followed; a too_few row has no
  // value and its counts in the note, and is still counted.
  it('hints say how many were followed, too_few rows counted from the note', () => {
    const row = (hint: string, line: string, value: number | null, a: number, n: number) => ({ name: 'guard_hint_adoption_ratio', labels: { hint, line }, value, samples: n, status: value == null ? 'too_few' : 'ok', window: { from: '2026-12-01T06:00:00Z', to: '2026-12-08T06:00:00Z', days: 7 }, note: `${a} of ${n} hints adopted within 60 minutes` })
    const src = sources({ evaluation: { ok: true, data: { readings: [{ name: 'guard_blocks', value: 63, labels: { by_rule: 'owner 31, approval 10, push-main 10' } }, row('ledger-wait-overdue', 'ui', 0.889, 8, 9), row('ledger-wait-overdue', 'compute', null, 1, 1), row('ledger-work-unmatched', 'station', 1, 24, 24)] } } })
    const h = cardsOf('#brief?b=station-hints@s&line=11-station', src).cards!.cards[0]!
    expect(h.side).toEqual(['33/34 ledger hints followed'])
    expect(h.notMeasured ?? []).not.toContainEqual(expect.stringContaining('followed'))
  })

  it('hints without the adoption reading say it was not read', () => {
    const h = cardsOf('#brief?b=station-hints@s&line=11-station').cards!.cards[0]!
    expect(h.side).toBeUndefined()
    expect(h.notMeasured).toContain('whether a hint was followed: guard_hint_adoption_ratio not read')
  })

  // m_01M9E9YFHA (12-09): the window before by rule is the reading's, not two windows less this one.
  it.each([
    [{ prev_status: 'ok', prev: 12, prev_labels: { by_rule: 'owner 2, approval 10' } }, ['owner: 31, was 2', 'push-main: 10, was 0']],
    [{ prev_status: 'ok', prev: 48, prev_labels: { by_rule: 'owner 30, approval 8, push-main 10' } }, ['approval: 10, was 8', 'owner: 31, was 30']],
    [{ prev_status: 'ok', prev: 51 }, []],
    [{ prev_status: 'unmeasured', prev: null }, []],
    [{}, []],
  ])('lists the two rules that rose most over the window before, without judging them: %j', (was, want) => {
    const src = sources({ evaluation: { ok: true, data: { readings: [{ name: 'guard_blocks', value: 51, labels: { by_rule: 'owner 31, approval 10, push-main 10' }, ...was }] } } })
    const h = cardsOf('#brief?b=station-hints@s&line=11-station', src).cards!.cards[0]!
    expect(h.exceptions!.map(e => e.text)).toEqual(want)
    expect(h.state).toBe('clear')
  })

  it('b=station-desk without @s draws the desk\'s table', () => {
    const { spec, built } = cardsOf('#brief?b=station-desk&line=11-station')
    const shown = blocksBesideCards(spec, built)
    expect(shown.map(b => b.id)).toEqual(['station-desk'])
    expect(shown[0]!.rows.map(r => r[2]!.text)).toEqual(['queued', 'claimed'])
  })

  // 2026-12-05 design review of the station page, #2: a card that cannot be read folds into one Not measured row.
  it('a small card with no reading folds into the foot row, beside All clear', async () => {
    const { sizeOf } = await import('../cards/cardTypes')
    const law = cardsOf('#brief?b=station-law-text@s&line=11-station').cards!.cards[0]!
    expect(law.state).toBe('unmeasured')
    expect(sizeOf(law)).toBe('clear')
  })

  // 2026-12-05 note from 11-station: a seat that has ended is not counted on the doorbell.
  it('the doorbell leaves out an ended seat', () => {
    const src = sources({ seats: { ok: true, data: [{ seat: '11-station', title: 'Station', thread: 'thread:local_station' }, { seat: '3-4-verify-release-ci', title: 'CI', thread: 'thread:local_ci', ended: '2026-12-05' }] } })
    const bell = cardsOf('#brief?b=station-doorbell@s&line=11-station', src).cards!.cards[0]!
    expect(bell.exceptions).toEqual([])
  })

  // 2026-12-05 note from 11-station: hints were first recorded on Dec 5; a window before that is not a zero.
  // TD-619 (12-06): when the first record was is the route's first_recorded, not a date written in the page.
  it('hints before the first record say recording started', () => {
    const src = sources({ guardHints: { ok: true, data: { days: 1, since: '2026-12-04T05:00:00Z', total: 0, kinds: [], first_recorded: '2026-12-05T22:09:24Z' } } })
    const h = cardsOf('#brief?b=station-hints@s&line=11-station', src).cards!.cards[0]!
    expect(h.main.unit).toContain('recording started Dec 5')
  })
  it('takes the date from first_recorded, whatever day it is', () => {
    const src = sources({ guardHints: { ok: true, data: { days: 1, since: '2026-12-04T05:00:00Z', total: 0, kinds: [], first_recorded: '2026-12-08T15:00:00Z' } } })
    expect(cardsOf('#brief?b=station-hints@s&line=11-station', src).cards!.cards[0]!.main.unit).toContain('recording started Dec 8')
  })
  it('says no hint is recorded yet when first_recorded is null', () => {
    const src = sources({ guardHints: { ok: true, data: { days: 1, since: '2026-12-04T05:00:00Z', total: 0, kinds: [], first_recorded: null } } })
    expect(cardsOf('#brief?b=station-hints@s&line=11-station', src).cards!.cards[0]!.main.unit).toContain('no hint recorded yet')
  })
  // Negative control: an older server serves no first_recorded; a 0 is then read as it comes, no date made up.
  it('makes up no start date when first_recorded is not served', () => {
    const src = sources({ guardHints: { ok: true, data: { days: 1, since: '2026-12-04T05:00:00Z', total: 0, kinds: [] } } })
    expect(cardsOf('#brief?b=station-hints@s&line=11-station', src).cards!.cards[0]!.main.unit).not.toMatch(/recording started|recorded since/)
  })

  it('a read that failed says so on the card', () => {
    const c = cardsOf('#brief?b=station-desk@s&line=11-station', sources({ stationTasks: { ok: false, reason: 'HTTP 401' } })).cards!.cards[0]!
    expect(c.state).toBe('unmeasured')
    expect(c.say).toContain('HTTP 401')
  })
})
