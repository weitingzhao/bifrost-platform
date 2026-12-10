import { describe, expect, it } from 'vitest'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { mapBlock } from '../mapBlocks'
import type { MapCard } from '../mapFace'
import { REPOSITORIES, groupsOf, lastChange, repositoriesOf } from '../repositories'
import { scopeOf } from '../../../sdk/agents/index'
import '../plugged'

// 2026-12-10, m_01M9GKNVDANCCH8SQGZTV46D9J, and m_01M9GNVXXZTJVG4FCACCYZ4SF0 the same day: the repositories we keep are in
// the map's inventory, each once, with how much of it is on the map.

const now = Date.parse('2026-12-10T18:00:00Z')
const row = (name: string, state: string, more: object = {}) => ({ name, state, purpose: `what ${name} is for`, tier: 'payload', domain: 'payload', public: true, last_commit: '2026-12-10T15:00:00Z', used_by: [], ...more })
const ANSWER = { measured: true, at: '2026-12-10T17:00:00Z', uses_not_read: [], rows: [
  row('bifrost-platform', 'in_use', { tier: 'foundation', domain: 'foundation' }),
  row('bifrost-engine', 'in_use', { tier: 'shared', domain: 'ui', public: false, used_by: [{ repo: 'bifrost-platform', version: '0.44.0' }], last_commit: '2026-12-06T15:00:00Z' }),
  row('bifrost-new', 'not_built', { tier: 'shared', domain: 'ui', public: false, last_commit: null }),
  row('bifrost-old', 'retired', { last_commit: null }),
] }
const place = (repo: string, total: number, on_map: number) => ({ repo, measured: true, total, on_map, off_map: total - on_map, gap: 0, stale_rows: 0 })
const STATUS = { domains: [], checks: [], inventory: [place('bifrost-platform', 100, 100), place('bifrost-engine', 40, 30), place('cluster', 9, 9)] }
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, mapStatus: { ok: true, data: STATUS }, [`src:${REPOSITORIES.name}`]: body == null ? { ok: false, reason: 'repositories: HTTP 502' } : { ok: true, data: repositoriesOf(body) } }) as unknown as BriefSources
const built = (body: unknown | null) => { const b = mapBlock('map-inventory', parseBriefHash('#brief?b=map-inventory'), sources(body), now); return { ...b, card: b.card as MapCard } }
const said = (b: ReturnType<typeof built>) => b.rows.map(r => r.map(c => c.text))

describe('the repositories', () => {
  it('each in its group: what it is for, how much is on the map, who keeps it, what uses it, when it last changed', () => {
    const b = built(ANSWER)
    expect(said(b)).toEqual([
      ['Base, 1'], ['bifrost-platform', 'All', 'Foundation', '–', 'Today'],
      ['Shared, 2'], ['bifrost-engine', '10 off', 'UI', 'platform', '4 days ago'], ['bifrost-new', 'Not scanned', 'UI', '–', 'Being made'],
    ])
    expect(b.rows[1]![0]!.sub).toBe('what bifrost-platform is for')
    expect(b.notes).toEqual(['Also on the map: cluster (all).', 'Retired: bifrost-old.'])
  })
  it('the number is the map\'s: the places as they were, and the words count the repositories', () => {
    expect(built(ANSWER).card).toMatchObject({ main: { value: '93%' }, gauge: { good: 139, of: 149 }, say: '2 repositories, 1 of them wholly on the map. 1 public, 1 private. 1 being made.' })
  })
  it('the widget draws every one, once', () => {
    const f = built(ANSWER).card.mapFace!.repos!
    expect([...f.groups.flatMap(g => g.rows.map(r => r.name)), ...f.rest.flatMap(r => r.names)].sort()).toEqual(['bifrost-engine', 'bifrost-new', 'bifrost-old', 'bifrost-platform', 'cluster (all)'])
    expect(f.groups[1]!.rows[0]).toMatchObject({ on: 0.75, aside: '10 off', bad: true, keeper: { id: 'ui', name: 'UI' } })
  })
  it('one in Gitea that the list does not have is named first', () => {
    const b = built({ ...ANSWER, rows: [...ANSWER.rows, { name: 'stray', state: 'not_registered', public: null, last_commit: null, used_by: [] }] })
    expect(said(b).slice(0, 2)).toEqual([['Not in the list, 1'], ['stray', 'Not scanned', 'Nobody', '–', 'Not read']])
    expect([b.card.state, b.card.exceptions[0]!.text, b.card.say]).toEqual(['watch', 'stray', '3 repositories, 1 of them wholly on the map. Not in the list: stray. 1 public, 1 private. 1 being made.'])
  })
  it('where the list was not read it says so, and the places stand as before', () => {
    const b = built(null)
    expect([b.columns[0], b.card.say, b.card.mapFace!.repos]).toEqual(['Place', '2 of 3 places are whole. The list of repositories was not read.', undefined])
    expect(() => repositoriesOf({ measured: false, note: 'Gitea was not listed', rows: [] })).toThrow('Gitea was not listed')
    expect(() => repositoriesOf({ measured: true, rows: [{ name: 'x', state: 'lost' }] })).toThrow('a known state')
  })
  it('a retired one is in no group', () => { expect(groupsOf(repositoriesOf(ANSWER).rows).flatMap(g => g.rows.map(r => r.name))).not.toContain('bifrost-old') })
  it('its old addresses open it', () => {
    expect(parseBriefHash('#brief?b=repositories-list').blocks).toEqual(parseBriefHash('#brief?b=map-inventory').blocks)
    expect(parseBriefHash('#brief?b=repositories-list@M').cards).toEqual(['map-inventory'])
    expect(scopeOf('#brief?w=repositories-list')).toEqual({ kind: 'health', dom: null, only: ['map-inventory'] })
  })
  it('a change is of the Chicago day', () => {
    expect([lastChange('2026-12-10T05:59:00Z', now), lastChange('2026-08-21T15:00:00Z', now), lastChange(null, now)]).toEqual(['Yesterday', 'Aug 21', null])
  })
})
