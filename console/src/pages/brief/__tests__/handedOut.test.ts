import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PlanDrawing } from '../PlanDrawing'
import { type HandedTask, tasksOf, tasksPath } from '../handedOut'
import { linePlanBlock, type LedgerLine } from '../lineBlocks'
import { briefText, readBriefSources } from '../briefText'
import { buildBlocks } from '../briefModel'
import { parseBriefHash } from '../briefSpec'

const now = Date.parse('2026-12-05T03:00:00Z')
const session = 'local_ui'
const spec = parseBriefHash('#brief?b=line-plan&line=10-cockpit')
const ledger: LedgerLine = {
  id: '10-cockpit',
  items: [{ id: '10-cockpit/I15', kind: 'item', title: 'Visible handoffs', work: ['LANE-FACE2-HANDOFF'], status: 'pending' }],
  done: { count: 1, recent: [{ id: '10-cockpit/I8', kind: 'item', title: 'Finished item', work: ['LANE-DONE'], status: 'ok' }] },
}
const task = (extra: Partial<HandedTask> = {}): HandedTask => ({
  task_id: 'm_one', from: `thread:${session}`, to: 'thread:local_desk', summary: 'Build the task section',
  spec: { task: 'Build the task section', context: ['work: LANE-FACE2-HANDOFF'] },
  at: '2026-12-04T00:00:00Z', state: 'claimed', need_by: '2026-12-05T02:00:00Z', overdue: true, ...extra,
})
const block = (tasks: HandedTask[]) => linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, session, {}, null, {}, { ok: true, data: tasksOf({ for: `thread:${session}`, tasks }) })
const plan = (b: ReturnType<typeof block>) => { if (b.plan?.kind !== 'line') throw new Error('missing line plan'); return b.plan }
const drawing = (b: ReturnType<typeof block>) => renderToStaticMarkup(createElement(PlanDrawing, { plan: plan(b) }))

// 2026-12-04, UI chief of staff, progress-page standard 8: handoffs must be visible and tied to ledger items.
describe('line-plan Handed out', () => {
  it('groups exact Work matches under open and done item titles and keeps unmatched tasks apart', () => {
    const b = block([
      task(),
      task({ task_id: 'm_done', state: 'accepted', overdue: false, spec: { task: 'Already done', context: ['work: LANE-DONE'] } }),
      task({ task_id: 'm_other', summary: 'Unmatched task', spec: { task: 'Different work', context: ['work: LANE-ELSE'] } }),
      task({ task_id: 'm_prose', spec: { task: 'Mentions LANE-FACE2-HANDOFF only in prose', context: ['related work: LANE-FACE2-HANDOFF'] } }),
      task({ task_id: 'm_incoming', from: 'thread:local_other', to: `thread:${session}`, summary: 'Incoming, not handed out' }),
    ])
    expect(plan(b).handedOut).toMatchObject({ count: 4, reason: null, groups: [
      { title: 'Visible handoffs', tasks: [{ id: 'm_one', state: 'read', age: '27h', overdue: true }] },
      { title: 'Finished item', tasks: [{ id: 'm_done', state: 'accepted' }] },
      { title: 'not tied to an item', tasks: [{ id: 'm_other' }, { id: 'm_prose' }] },
    ] })
    const html = drawing(b)
    for (const face of [html, briefText(spec, [b], 'fixture')]) {
      expect(face.indexOf('Handed out')).toBeGreaterThan(face.indexOf('Done'))
      expect(face.indexOf('Handed out')).toBeLessThan(face.indexOf('Debt'))
      for (const title of ['Visible handoffs', 'Finished item', 'not tied to an item', 'Unmatched task', 'to thread:local_desk', 'age 27h']) expect(face).toContain(title)
      expect(face).not.toContain('Incoming, not handed out')
    }
    expect(html).toContain('<span data-tone="down">overdue · 2026-12-05T02:00:00Z</span>')
    expect(b.rows.find(r => r[0].text === 'Build the task section')?.[3].tone).toBe('down')
  })

  // 2026-12-04, standard 8: show the platform's state throughout the task lifecycle, not only open tasks.
  it('shows all eight states without making a closed task overdue from its old due date', () => {
    const states = ['queued', 'claimed', 'delivered', 'accepted', 'returned', 'cancelled', 'withdrawn', 'expired']
    const b = block(states.map((state, n) => task({ task_id: `m_${n}`, state, overdue: false })))
    expect(plan(b).handedOut.groups[0].tasks.map(t => t.state)).toEqual(['unread', 'read', ...states.slice(2)])
    expect(drawing(b)).not.toContain('data-tone="down"')
  })

  // 2026-12-04, standard 8: a failed read says not read and why, never a zero count.
  it('distinguishes failed, absent, malformed and wrong-session reads from a measured empty list', () => {
    const failed = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, session, {}, null, {}, { ok: false, reason: 'tasks HTTP 503' })
    expect(plan(failed).handedOut).toMatchObject({ count: null, reason: 'not read — tasks HTTP 503' })
    for (const face of [drawing(failed), briefText(spec, [failed], 'fixture')]) {
      expect(face).toContain('not read — tasks HTTP 503')
      expect(face).not.toContain('Handed out (0)')
    }
    const absent = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, session)
    expect(plan(absent).handedOut.count).toBeNull()
    const wrong = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, session, {}, null, {}, { ok: true, data: { for: 'thread:other', tasks: [] } })
    expect(plan(wrong).handedOut.reason).toContain('another session')
    for (const body of [{}, { for: session, tasks: null }, { for: session, tasks: [{}] }]) expect(() => tasksOf(body)).toThrow('unexpected answer')
    expect(plan(block([])).handedOut).toEqual({ count: 0, reason: null, groups: [] })
  })

  // 2026-12-04, standard 8: both faces read the list_tasks route for the roster's session, including closed tasks.
  it('reads tasks for the roster session and carries failures into the text face', async () => {
    const calls: string[] = []
    const get = async (path: string): Promise<unknown> => {
      calls.push(path)
      if (path === '/api/v1/catalog/seats') return { seats: [{ seat: '10-cockpit', thread: `thread:${session}` }] }
      if (path.startsWith('/api/v1/agentrt/ledger/')) return ledger
      if (path.startsWith('/api/v1/agentrt/tasks')) throw new Error('task store unavailable')
      return {}
    }
    const { sources } = await readBriefSources(spec, get)
    expect(calls.filter(p => p.startsWith('/api/v1/agentrt/tasks'))).toEqual([tasksPath(session)])
    expect(new URLSearchParams(tasksPath(session).split('?')[1]).get('state')).toBe('all')
    expect(briefText(spec, buildBlocks(spec, sources), 'fixture')).toContain('not read — tasks: task store unavailable')
    const withoutSeat = buildBlocks(spec, { evaluation: { ok: true, data: {} }, ledger: { ok: true, data: ledger }, seats: { ok: false, reason: 'roster offline' } })[0]
    expect(plan(withoutSeat).handedOut.reason).toBe('not read — roster: roster offline')
  })
})
