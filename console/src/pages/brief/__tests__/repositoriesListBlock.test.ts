import { describe, expect, it } from 'vitest'
import { groupsOf, inPlace, lastChange, repositoriesListBlock, repositoriesListOf, REPOSITORIES_LIST_SOURCE } from '../repositoriesListBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-10, task m_01M9GKNVDANCCH8SQGZTV46D9J: how many repositories we manage, what each is for, whether each is in place.

const now = Date.parse('2026-12-10T18:00:00Z')
const spec = parseBriefHash('#brief?b=repositories-list')
const row = (name: string, state: string, more: object = {}) => ({ name, state, purpose: `what ${name} is for`, tier: 'payload', domain: 'payload', public: true, last_commit: '2026-12-10T15:00:00Z', used_by: [], ...more })
const ANSWER = { measured: true, at: '2026-12-10T17:00:00Z', uses_not_read: [], rows: [
  row('bifrost-platform', 'in_use', { tier: 'foundation', domain: 'foundation' }),
  row('bifrost-engine', 'in_use', { tier: 'shared', domain: 'ui', public: false, used_by: [{ repo: 'bifrost-platform', version: '0.44.0' }], last_commit: '2026-12-06T15:00:00Z' }),
  row('bifrost-new', 'not_built', { tier: 'shared', domain: 'ui', public: false, last_commit: null }),
  row('bifrost-old', 'retired', { last_commit: null }),
] }
const key = `src:${REPOSITORIES_LIST_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'repositories: HTTP 502' } : { ok: true, data: repositoriesListOf(body) } }) as unknown as BriefSources
const built = (body: unknown | null) => repositoriesListBlock('repositories-list', spec, sources(body), now)
const said = (b: ReturnType<typeof built>) => b.rows.map(r => r.map(c => c.text))

describe('repositories-list', () => {
  it('each in its group, with what it is for, who keeps it, what uses it, who may see it and when it last changed', () => {
    const b = built(ANSWER)
    expect(said(b)).toEqual([
      ['Base, 1'], ['bifrost-platform', 'Foundation', '–', 'Public', 'Today'],
      ['Shared, 2'], ['bifrost-engine', 'UI', 'platform', 'Private', '4 days ago'], ['bifrost-new', 'UI', '–', 'Private', 'Being made'],
      ['Retired, 1'], ['bifrost-old', 'Payload', '–', 'Public', 'Not read'],
    ])
    expect(b.rows[1]![0]!.sub).toBe('what bifrost-platform is for')
  })

  it('one being made and one retired are said, and neither is counted', () => {
    expect(built(ANSWER).card).toMatchObject({ gauge: { good: 2, of: 2 }, state: 'clear', say: '2 repositories, each where the list says. 1 public, 1 private. 1 retired. 1 being made.' })
  })

  it('one in Gitea that the list does not have falls short, and is named first', () => {
    const b = built({ ...ANSWER, rows: [...ANSWER.rows, { name: 'stray', state: 'not_registered', public: null, last_commit: null, used_by: [] }] })
    expect(said(b).slice(0, 2)).toEqual([['Not in the list, 1'], ['stray', 'Nobody', '–', 'Not read', 'Not read']])
    expect(b.card).toMatchObject({ gauge: { good: 2, of: 3 }, state: 'watch', say: '3 repositories, 1 of them not in the list: stray. 1 public, 1 private, 1 not read. 1 retired. 1 being made.' })
  })

  it('shows every repository of the answer, once', () => {
    const rows = repositoriesListOf(ANSWER).rows
    expect(groupsOf(rows).flatMap(g => g.rows.map(r => r.name)).sort()).toEqual(rows.map(r => r.name).sort())
    expect(inPlace(rows)).toEqual({ good: 2, of: 2 })
  })

  it('a failed read and one the Map could not measure say why, with no rows and no number', () => {
    expect(built(null)).toMatchObject({ rows: [], empty: 'repositories not read: repositories: HTTP 502', card: { state: 'unmeasured', main: { value: '–' } } })
    expect(() => repositoriesListOf({ measured: false, note: 'Gitea was not listed', rows: [] })).toThrow('Gitea was not listed')
    expect(() => repositoriesListOf({ measured: true, rows: [{ name: 'x', state: 'lost' }] })).toThrow('a known state')
  })

  it('a change is of the Chicago day', () => {
    expect(lastChange('2026-12-10T05:59:00Z', now)).toBe('Yesterday')
    expect(lastChange('2026-08-21T15:00:00Z', now)).toBe('Aug 21')
    expect(lastChange(null, now)).toBeNull()
  })
})
