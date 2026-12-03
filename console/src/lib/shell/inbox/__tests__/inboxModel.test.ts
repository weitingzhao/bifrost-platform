// LANE-UIDESIGN shell v5 (2026-12-03): the sidebar is a stack of sections over one list of live things; these pin
// how a stack fills (claims, Moving/Recent as the rest, archive, pins, scopes) and the archive rule.
import { describe, expect, it } from 'vitest'
import { NOW, SECTION_CAP, canArchive, capOf, defaultStack, fillStack, pagesOf, section, sectionName, sourcesLeft, waitsIn, type InboxItem } from '../inboxModel'

const t = (id: string, o: Partial<InboxItem>): InboxItem => ({ id, kind: 'work', scope: 'plan', stage: 'moving', title: id, sub: '', at: '2026-12-03T10:00:00Z', tone: '', ...o })
const ITEMS = [
  t('card:1', { kind: 'card', scope: 'work', stage: 'need', tone: 'warn', at: '2026-12-03T12:00:00Z' }),
  t('alert:1', { kind: 'alert', scope: 'platform', stage: 'need', tone: 'fail', at: '2026-12-03T12:05:00Z' }),
  t('line:ui', { kind: 'line', scope: 'crew', stage: 'moving', tone: 'run' }),
  t('line:audit', { kind: 'line', scope: 'crew', stage: 'asleep' }),
  t('release:1', { kind: 'release', scope: 'work', stage: 'moving', tone: 'run' }),
  t('work:1', { kind: 'work', scope: 'plan', stage: 'moving' }),
  t('card:old', { kind: 'card', scope: 'work', stage: 'done', tone: 'ok' }),
]
const viewer = (pins: string[] = [], archived: string[] = []) => ({ pinned: new Set(pins), archived: new Set(archived) })
const byName = (xs: ReturnType<typeof fillStack>) => Object.fromEntries(xs.map(x => [x.name, x.items.map(i => i.id)]))

describe('fillStack', () => {
  it('fills Now newest first, Working now only those in a turn', () => {
    const got = byName(fillStack(defaultStack(NOW), ITEMS, NOW, viewer()))
    expect(got['Needs you']).toEqual(['alert:1', 'card:1'])
    expect(got['Working now']).toEqual(['line:ui'])
    expect(got.Releasing).toEqual(['release:1'])
    expect(got.Done).toEqual(['card:old'])
  })
  it('lists in Moving only what no other section claims', () => {
    const got = byName(fillStack(defaultStack('work'), ITEMS, 'work', viewer()))
    expect(got['Needs you']).toEqual(['card:1'])
    expect(got.Moving).toEqual(['release:1'])
    const pinned = byName(fillStack(defaultStack('work'), ITEMS, 'work', viewer(['release:1'])))
    expect(pinned.Pinned).toEqual(['release:1'])
    expect(pinned.Moving).toEqual([])
  })
  it('leaves archived things out and reads another scope when a section says so', () => {
    const stack = [section('cards', { mode: 'all', from: 'work' })]
    expect(byName(fillStack(stack, ITEMS, 'crew', viewer([], ['card:old'])))['Decisions, all · Work']).toEqual(['card:1'])
  })
  it('lists the scope pages from the Loop menu', () => {
    const pages = fillStack(defaultStack('crew'), ITEMS, 'crew', viewer()).find(x => x.section.src === 'pages')!
    expect(pages.pages).toBe(pagesOf('crew'))
    expect(pages.total).toBeGreaterThan(0)
  })
})

describe('rules', () => {
  it('counts what waits per scope, archives only finished things, offers sources not in the stack', () => {
    expect(waitsIn(ITEMS, NOW)).toHaveLength(2)
    expect(waitsIn(ITEMS, 'platform').map(x => x.id)).toEqual(['alert:1'])
    expect(canArchive(ITEMS[0])).toBe(false)
    expect(canArchive(ITEMS[6])).toBe(true)
    expect(sourcesLeft(defaultStack(NOW))).toEqual(expect.arrayContaining(['alerts', 'laws', 'cards', 'moving']))
    expect(sectionName(section('pages', { from: 'crew' }), 'crew')).toBe('Pages')
  })
})

// LANE-UIDESIGN 2026-12-03: Crew's people list is the page's own list in the live frame; cutting it at six hid most of the crew.
describe('capOf', () => {
  it('lists every person on Crew and caps the rest', () => {
    expect(capOf(section('agents'), 'crew')).toBe(Infinity)
    expect(capOf(section('agents'), NOW)).toBe(SECTION_CAP)
    expect(capOf(section('need'), 'crew')).toBe(SECTION_CAP)
  })
})
