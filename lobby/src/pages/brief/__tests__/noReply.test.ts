import { describe, expect, it } from 'vitest'
import { lettersPath, noReplyOf } from '../noReply'

// LANE-FACE3-NOW, task m_01M93MS1SF, 2026-12-05: the round-3 draft's "no reply yet" splits what the line sent into
// not read, delivered and not judged, read then quiet (the task read's stall), and asks no letter came back for
// (letters?unanswered=1, on PROD 12:34 CT per letter m_01M93QVG41). The asks are read in a 48h window: a week every 60 s
// was the load the chief's letter m_01M93NJS3C ruled out.
const now = Date.parse('2026-12-05T18:00:00Z')
const task = (id: string, state: string, over: object = {}) => ({ task_id: id, from: 'thread:me', to: 'thread:them', summary: id, spec: { task: id }, at: '2026-12-05T16:00:00Z', state, need_by: null, overdue: false, ...over })

describe('noReplyOf', () => {
  it('splits the sent tasks and the unanswered asks', () => {
    const tasks = { ok: true as const, data: { for: 'thread:me', tasks: [
      task('q', 'queued'), task('d', 'delivered', { delivered_at: '2026-12-05T17:00:00Z' }),
      task('s', 'claimed', { read_at: '2026-12-05T16:10:00Z', stall: { stalled: true } }), task('w', 'claimed', { stall: { stalled: false } }),
      task('other', 'queued', { from: 'thread:else' }),
    ] } }
    const letters = { ok: true as const, data: { letters: [{ message_id: 'm1', from: 'thread:me', to: 'thread:x', kind: 'ask', summary: 'why?', at: '2026-12-05T15:00:00Z', read_at: null, answered_at: null, waited_seconds: 10800 }] } }
    const p = noReplyOf('me', tasks, letters, now)
    expect(p.map(x => [x.key, x.rows.map(r => r.id)])).toEqual([['unread', ['q']], ['unjudged', ['d']], ['stalled', ['s']], ['asks', ['m1']]])
    expect(p[1].rows[0].waitedMinutes).toBe(60)
    expect(p[3].rows[0]).toMatchObject({ waitedMinutes: 180, read: false })
  })
  it('reads asks in a 48h window, not a week', () => {
    expect(lettersPath('me', now)).toContain('since=2026-12-03T18%3A00%3A00Z')
    expect(lettersPath('me', now)).toContain('unanswered=1')
  })
  // Its control: reads that failed say why and draw no rows, not "nothing waiting".
  it('a failed read says why', () => {
    const p = noReplyOf('me', { ok: false, reason: 'HTTP 403' }, undefined, now)
    expect(p[0].reason).toBe('task letters not read: HTTP 403')
    expect(p[3].reason).toBe('letters not read')
  })
})
