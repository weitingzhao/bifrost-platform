import { describe, expect, it } from 'vitest'
import { blockSource } from '../blockSource'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { answerObject, answerRows, sourceBlock } from '../sourceBlock'

// Origin: 12-09, the Owner asked whether the code is reused: seventeen scaffold-made blocks each had their own copy of
// what is tested here, so this holds it once (sdk-widget-shell/I43).

const ids = ['pg-backups'] as const
const source = blockSource<number>({
  name: 'kit-test', label: 'kit', engine: { group: 'agents', name: 'owner-said', params: { latest: 'true' } },
  parse: b => Number(b), page: { staleTime: 1, retry: false },
})
const kit = sourceBlock({
  ids, source, scope: 'kits', unit: 'kits', frame: { columns: ['Kit'] },
  table: n => ({ rows: [[{ text: String(n) }]] }), card: n => ({ main: { value: String(n), unit: 'kits' }, say: 'said', state: 'clear' }),
})
const now = Date.parse('2026-12-09T18:00:00Z')
const spec = parseBriefHash('#brief?b=pg-backups')
const src = (read: unknown) => ({ [`src:${source.name}`]: read }) as unknown as BriefSources

describe('sourceBlock', () => {
  it('an answer read: the block\'s own rows and card in the frame everyone gets', () => {
    const b = kit.build('pg-backups', spec, src({ ok: true, data: 3 }), now)
    expect(b).toMatchObject({ id: 'pg-backups', title: 'Postgres backups', source: '/api/v1/agentrt/owner-said (engine agents · owner-said)', columns: ['Kit'], rows: [[{ text: '3' }]] })
    expect(b.card).toMatchObject({ scope: 'kits', href: '#brief?b=pg-backups', size: 's', source: 'system', at: '2026-12-09T18:00:00.000Z', exceptions: [], chart: null, state: 'clear', main: { value: '3' } })
  })

  it('a failed read says why, with no rows and no number (LAW-8)', () => {
    const b = kit.build('pg-backups', spec, src({ ok: false, reason: 'kit: HTTP 502' }), now)
    expect(b).toMatchObject({ rows: [], empty: 'kit not read: kit: HTTP 502', columns: ['Kit'] })
    expect(b.card).toMatchObject({ main: { value: '–', unit: 'kits' }, say: 'read failed: kit: HTTP 502', state: 'unmeasured' })
  })

  it('a source nobody read for the page is a reason too', () => {
    expect(kit.build('pg-backups', spec, {} as BriefSources, now).card).toMatchObject({ state: 'unmeasured' })
  })
})

describe('the answer checked', () => {
  it('rows: a list, or the first list in an object, and never less than it was given', () => {
    expect(answerRows({ total: 1, things: [{ a: 1 }] }, 'Kit')).toEqual([{ a: 1 }])
    expect(() => answerRows({ nope: 1 }, 'Kit')).toThrow(/Kit: .*no list in it/)
    expect(() => answerRows({ stuck: ['b-1'] }, 'Kit')).toThrow(/not rows/)
    expect(() => answerRows({ error: 'cannot look', things: [] }, 'Kit')).toThrow('cannot look')
  })

  it('object: one, and not one that says it could not look', () => {
    expect(() => answerObject([1], 'Kit')).toThrow('Kit: unexpected answer: not one object')
    expect(() => answerObject({ error: 'cannot look' }, 'Kit')).toThrow('cannot look')
    expect(() => answerObject({ a: 1 }, 'Kit')).not.toThrow()
  })
})
