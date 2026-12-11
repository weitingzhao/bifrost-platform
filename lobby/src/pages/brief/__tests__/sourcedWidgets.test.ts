import { describe, expect, it } from 'vitest'
import type { Change } from 'bifrost-sdk/agents'
import { askedIn } from '../asked'
import { bookOf } from '../askedBook'
import { NUMBERS_PATH, numbersRead, shownBy, sourced, takenOut } from '../widgetChanges'

// sdk-audit's plug-in-standard.md, 4 (2026-12-11): a widget on a number a source put in here is read by the Lobby's
// server, not the platform; taken out, it goes dark saying by which change, and put back it is read again.
const NUMBER = { source: 'number', id: 'gitea-users', name: 'Accounts on Gitea', means: 'How many accounts', from: 'interface:GET http://git.test/api/v1/users/search', value: '#data' }
const LIST = { source: 'openapi', id: 'gitea', name: 'Gitea', at: 'http://git.test/swagger.json' }
const W = (reading: string) => ({ id: `w-${reading}`, name: 'W', class: 'health', ask: ['x'], answers: 'x', reading }) as never
const ch = (n: number, id: string, before: unknown, after: unknown): Change => ({ n, at: '2026-12-11T07:00:00Z', by: 'ann', words: 'w', did: after ? (before ? 'change' : 'put in') : 'take out', id, before, after, checks: [] } as Change)
const READ = { ok: true as const, answer: { form: 'number', at: '2026-12-11T07:36:13Z', value: 16, unit: 'accounts' }, of: { from: [NUMBER.from] }, asked: { at: 1, took: 17 } }

describe('a widget on what a source put in here brings', () => {
  it('is read here: a number made here, or one of another system by its id', () => {
    const changes = [ch(1, 'gitea', null, LIST), ch(2, 'gitea-users', null, NUMBER)]
    expect(sourced(changes, [W('gitea-users'), W('gitea/GET /repos'), W('guard_blocks')])).toEqual(['gitea-users', 'gitea/GET /repos'])
    expect(numbersRead(['gitea-users', 'a b']).path).toBe(`${NUMBERS_PATH}?id=gitea-users,a%20b`)
    expect(shownBy([W('gitea-users')], undefined, { 'gitea-users': READ as never }).get('gitea-users')).toMatchObject({ ok: true, answer: { value: 16 } })
  })
  it('goes dark when it is taken out, saying by which change, and not once it is put back', () => {
    const out = [ch(1, 'gitea-users', null, NUMBER), ch(2, 'gitea-users', NUMBER, null)]
    expect(sourced(out, [W('gitea-users')])).toEqual([])
    expect(takenOut(out, [W('gitea-users'), W('guard_blocks')])).toEqual({ 'gitea-users': { ok: false, why: 'what gave it, gitea-users, was taken out by change 2; put back, it is read again' } })
    expect(takenOut([...out, ch(3, 'gitea-users', null, NUMBER)], [W('gitea-users')])).toEqual({})
  })
  it('is said to stand on the interface it was made of, asked here', () => {
    const asked = askedIn(bookOf(), { cards: [], going: [], formed: [{ id: 'w-gitea-users', reading: 'gitea-users' }], sourced: { path: numbersRead(['gitea-users']).path!, read: { 'gitea-users': READ as never } } })
    // The interface asked as it is, and not at the number's address: what it last said was the number's (sdk-audit m_01M9J9928G, 4).
    expect(asked('w-gitea-users')).toEqual([{ as: `${NUMBERS_PATH}?id=gitea-users`, of: ['number:gitea-users'], at: 1, took: 17 }, { as: NUMBER.from.replace('interface:', ''), of: [NUMBER.from], for: 'gitea-users', at: 1, took: 17 }])
  })
})

// sdk-audit m_01M9HZBTB7 C (2026-12-11): a reading the platform answered with nothing yet is not one that failed.
describe('a reading the platform keeps with nothing in it yet', () => {
  it('is said to have nothing yet, not to have failed (the SDK reads NothingYet as empty)', async () => {
    const { answerIn } = await import('../systemReadings')
    const e = { window: { from: '2026-12-04T06:00:00Z', to: '2026-12-11T06:00:00Z', days: 7 }, readings: [{ name: 'nobody_yet', unit: 'count', labels: {}, value: null, owner_domain: 'station', note: 'nothing was counted yet' }] }
    expect(() => answerIn('nobody_yet', e as never)).toThrow(expect.objectContaining({ nothing: true }))
  })
})
