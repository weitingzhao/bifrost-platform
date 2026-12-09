import { describe, expect, it } from 'vitest'
import { ownerSaidBlock, ownerSaidOf, OWNER_SAID_SOURCE } from '../ownerSaidBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 1-plan: owner-said made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// The shape is PROD's GET /api/v1/agentrt/owner-said?limit=50&latest=true of 2026-12-09 11:44 CT (snapshot owner-said-block):
// since, messages oldest first (message_id, transcript, thread, host, said_at, text; 50 of them), presence {asleep}.
// The repository is public: the words below are made up, only the fields, their order and their kinds are the real ones.

const now = Date.parse('2026-12-09T17:45:00Z')
const spec = parseBriefHash('#brief?b=owner-said')
const key = `src:${OWNER_SAID_SOURCE.name}` as const
const msg = (n: number, at: string, text: string, host = 'Mac', more: Record<string, unknown> = {}) =>
  ({ message_id: `00000000-0000-4000-8000-00000000000${n}`, transcript: '11111111-1111-4111-8111-111111111111', thread: 'local_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', host, said_at: at, text, ...more })
const ANSWER = {
  since: '2026-12-02T17:44:38.682514091Z',
  messages: [
    msg(1, '2026-12-09T00:10:35.978Z', 'first made-up line'),
    msg(2, '2026-12-09T15:02:00.500Z', 'second made-up line', 'Visions-MBP'),
    msg(3, '2026-12-09T17:28:36.524Z', 'third   made-up\nline with   spaces'),
  ],
  presence: { asleep: false },
}
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'owner words: HTTP 502' } : { ok: true, data: ownerSaidOf(body) } }) as unknown as BriefSources

describe('owner-said', () => {
  it('lists the messages newest first in Chicago time, and the card says when he last spoke and that he is up', () => {
    const b = ownerSaidBlock('owner-said', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['Dec 9, 11:28', 'Mac', 'third made-up line with spaces'],
      ['Dec 9, 09:02', 'Visions-MBP', 'second made-up line'],
      ['Dec 8, 18:10', 'Mac', 'first made-up line'],
    ])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: 'Dec 9, 11:28', unit: 'last said (CT)' }, say: 'awake: 3 messages read, newest first in the full form', exceptions: [] })
    expect(b.card!.main.tone).toBeUndefined()
  })

  it('says he has gone to sleep, in the idle colour, and cuts long words', () => {
    const long = { ...ANSWER, presence: { asleep: true }, messages: [msg(4, '2026-12-09T05:00:00Z', 'x'.repeat(200), 'Mac', { truncated: true })] }
    const b = ownerSaidBlock('owner-said', spec, sources(long), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { tone: 'idle' }, say: 'gone to sleep: no card until he is up' })
    expect(b.rows[0][2].text).toMatch(/^x{1,89}… ?…\(cut\)$|…\(cut\)$/)
    expect(b.rows[0][2].text.length).toBeLessThan(110)
  })

  it('an empty window is 0 messages, not unmeasured', () => {
    const b = ownerSaidBlock('owner-said', spec, sources({ ...ANSWER, messages: [] }), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('nothing said since Dec 2')
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0', unit: 'messages' }, say: 'nothing said since Dec 2' })
  })

  it('a failed read says why, with no rows', () => {
    const b = ownerSaidBlock('owner-said', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('owner words not read: owner words: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: owner words: HTTP 502' })
  })

  it('refuses what is not the route\'s answer, and an answer that says it could not look', () => {
    expect(() => ownerSaidOf([ANSWER])).toThrow(/not one object/)
    expect(() => ownerSaidOf({ error: 'the Owner\'s words are unavailable' })).toThrow('unavailable')
    expect(() => ownerSaidOf({ since: ANSWER.since, messages: [] })).toThrow(/no since, messages or presence/)
    expect(() => ownerSaidOf({ ...ANSWER, presence: {} })).toThrow(/no since, messages or presence/)
    expect(() => ownerSaidOf({ ...ANSWER, messages: [{ text: 'x' }] })).toThrow(/message 0 has no time or words/)
  })
})
