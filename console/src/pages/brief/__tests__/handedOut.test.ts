import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PlanDrawing } from '../PlanDrawing'
import { type HandedTask, readLineTasks, sidesOf, tasksOf, tasksPath } from '../handedOut'
import type { AliveMap } from '../aliveBlocks'
import { linePlanBlock, type LedgerLine } from '../lineBlocks'
import { briefText, readBriefSources } from '../briefText'
import { buildBlocks } from '../briefModel'
import { parseBriefHash } from '../briefSpec'

const now = Date.parse('2026-12-05T03:00:00Z')
const session = 'local_ui'
const spec = parseBriefHash('#brief?b=line-plan&line=10-cockpit&form=full')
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
      // 2026-12-05 (task m_01M925T5JVCBCAGTX4G0ANM6FD): a task the line received was left out, so the page said none
      // while the line had work handed to it; received tasks now count, with who sent them.
      task({ task_id: 'm_incoming', from: 'thread:local_other', to: `thread:${session}`, summary: 'Incoming task', spec: { task: 'Incoming task' } }),
    ])
    expect(plan(b).handedOut).toMatchObject({ count: 5, sent: 4, received: 1, reason: null, caveat: 'sub-lines not read', groups: [
      { title: 'Visible handoffs', tasks: [{ id: 'm_one', state: 'read', age: '27h', overdue: true, dir: 'sent', route: 'to local_desk' }] },
      { title: 'Finished item', tasks: [{ id: 'm_done', state: 'accepted' }] },
      { title: 'not tied to an item', tasks: [{ id: 'm_other' }, { id: 'm_prose' }, { id: 'm_incoming', dir: 'received', route: 'from local_other' }] },
    ] })
    const html = drawing(b)
    for (const face of [html, briefText(spec, [b], 'fixture')]) {
      expect(face.indexOf('Handed out')).toBeGreaterThan(face.indexOf('Done'))
      expect(face.indexOf('Handed out')).toBeLessThan(face.indexOf('Debt'))
      for (const title of ['Visible handoffs', 'Finished item', 'not tied to an item', 'Unmatched task', 'to local_desk', 'age 27h', 'Incoming task', 'from local_other']) expect(face).toContain(title)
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
    expect(plan(block([])).handedOut).toMatchObject({ count: 0, reason: null, groups: [] })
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

  // 2026-12-05 PROD (task m_01M925T5JVCBCAGTX4G0ANM6FD): 10-cockpit's Handed out said none, though its sub-lines (the
  // sessions its seat started: the UI chief of staff, Console, Engine) sent and received tasks, this task among them.
  // The line's read is the seat's letters and each sub-line's, once each, named by the workforce map; a sub-line whose
  // letters fail is named, not dropped. Positive control: a side under another seat is not the line's.
  it("counts the sub-lines' tasks, sent and received, under the seat's line", async () => {
    const map: AliveMap = { domains: [{ domain: 'ui', members: [
      { seat: '10-cockpit', kind: 'owner', thread: 'thread:local_seat', display_name: 'UI 游戏化' },
      { seat: 'local_chief', kind: 'side', thread: 'thread:local_chief', invited_by: '10-cockpit', display_name: 'UI chief of staff' },
      { seat: 'local_console', kind: 'side', thread: 'thread:local_console', invited_by: '10-cockpit', display_name: 'UI / Console' },
      { seat: 'local_deep', kind: 'side', thread: 'thread:local_deep', invited_by: 'local_console', display_name: 'Console helper' },
      { seat: 'local_broken', kind: 'side', thread: 'thread:local_broken', invited_by: '10-cockpit', display_name: 'UI / Broken' },
    ] }, { domain: 'ci', members: [
      { seat: '3-4-ci', kind: 'owner', thread: 'thread:local_ci', display_name: 'CI line' },
      { seat: 'local_ciside', kind: 'side', thread: 'thread:local_ciside', invited_by: '3-4-ci', display_name: 'CI helper' },
    ] }] }
    expect(sidesOf(map, '10-cockpit').map(x => x.session)).toEqual(['local_chief', 'local_console', 'local_deep', 'local_broken'])
    const chief = task({ task_id: 'm_chief', from: 'thread:local_chief', to: 'thread:local_console', summary: 'Stuck stage misreads infra', spec: { task: 'Stuck stage misreads infra' }, state: 'claimed', at: '2026-12-05T02:55:00Z', overdue: false, need_by: null })
    const toDesk = task({ task_id: 'm_desk', from: 'thread:local_console', to: 'thread:local_ci', spec: { task: 'x' }, overdue: false, need_by: null })
    const lists: Record<string, HandedTask[]> = { local_seat: [], local_chief: [chief], local_console: [chief, toDesk], local_deep: [] }
    const read = await readLineTasks('10-cockpit', 'thread:local_seat', async s => {
      if (!(s in lists)) throw new Error('HTTP 503')
      return { for: `thread:${s}`, tasks: lists[s] }
    }, async () => map)
    expect(read.tasks.map(t => t.task_id)).toEqual(['m_chief', 'm_desk'])
    const b = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, 'local_seat', {}, null, {}, { ok: true, data: read })
    const h = plan(b).handedOut
    expect(h).toMatchObject({ count: 2, caveat: 'UI / Broken: letters not read (HTTP 503)' })
    const rows = h.groups.flatMap(g => g.tasks)
    expect(rows.find(t => t.id === 'm_chief')).toMatchObject({ route: 'UI chief of staff → UI / Console', state: 'read', age: '5m' })
    expect(rows.find(t => t.id === 'm_desk')).toMatchObject({ dir: 'sent', route: 'UI / Console → CI line' })
    for (const face of [drawing(b), briefText(spec, [b], 'fixture')]) {
      for (const text of ['Stuck stage misreads infra', 'UI chief of staff → UI / Console', 'UI / Broken: letters not read (HTTP 503)']) expect(face).toContain(text)
    }
    await expect(readLineTasks('10-cockpit', 'local_seat', async () => { throw new Error('down') }, async () => map)).rejects.toThrow('down')
  })

  // LANE-FACE2-LIVE, 2026-12-05 PROD: the UI chief sits a temporary seat (ui-chief, invited_by 10-cockpit), not a side
  // session, so the tasks it handed to Console and to the plan page's session were left out of 10-cockpit's Handed out
  // and no unverified mark showed. Positive control: a temporary seat another line invited is not this line's.
  it('counts a temporary seat the line invited, and the sides it opens', () => {
    const map: AliveMap = { domains: [{ domain: 'ui', members: [
      { seat: '10-cockpit', kind: 'owner', thread: 'thread:local_seat', display_name: 'UI 游戏化' },
      { seat: 'ui-chief', kind: 'temporary', thread: 'thread:local_chief', invited_by: '10-cockpit', display_name: 'UI chief' },
      { seat: 'local_page', kind: 'side', thread: 'thread:local_page', invited_by: 'ui-chief', display_name: 'Plan page' },
      { seat: 'local_more', kind: 'side', thread: 'thread:local_more', invited_by: 'local_chief', display_name: 'Chief helper' },
      { seat: 'ci-temp', kind: 'temporary', thread: 'thread:local_citemp', invited_by: '3-4-ci', display_name: 'CI temp' },
      { seat: 'no-thread', kind: 'temporary', invited_by: '10-cockpit' },
    ] }] }
    expect(sidesOf(map, '10-cockpit').map(x => x.session)).toEqual(['local_chief', 'local_page', 'local_more'])
  })

  // 2026-12-05, UI chief of staff: each handed-out task should say what it cost where a record says, and not measured
  // where none does. The cost is the receiver's deliver letter's (the task read's cost); a task not handed back yet
  // shows none. Positive control: a delivered task with no cost says not measured, never a blank.
  it('says what a handed-back task cost, or that no deliver letter names one', () => {
    const b = block([
      task({ task_id: 'm_paid', summary: 'Paid task', state: 'accepted', overdue: false, cost: '45 min, Owner 0' }),
      task({ task_id: 'm_free', summary: 'Free task', state: 'delivered', overdue: false }),
      task({ task_id: 'm_open', summary: 'Open task', state: 'claimed', overdue: false }),
    ])
    const rows = plan(b).handedOut.groups.flatMap(g => g.tasks)
    expect(Object.fromEntries(rows.map(t => [t.id, t.cost]))).toEqual({ m_paid: 'cost 45 min, Owner 0', m_free: 'cost not measured: no deliver letter of its receiver names a cost', m_open: null })
    for (const face of [drawing(b), briefText(spec, [b], 'fixture')]) {
      expect(face).toContain('cost 45 min, Owner 0')
      expect(face).toContain('cost not measured: no deliver letter of its receiver names a cost')
    }
    expect(() => tasksOf({ for: session, tasks: [{ ...task(), cost: 3 }] })).toThrow('unexpected answer')
  })
})
