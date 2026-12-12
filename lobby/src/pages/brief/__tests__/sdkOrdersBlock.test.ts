import { describe, expect, it } from 'vitest'
import { ordersOf, sdkOrdersBlock } from '../sdkOrdersBlock'
import { parseBriefHash } from '../briefSpec'
import { UI_BLOCKS } from '../blockRegistry'
import type { BriefSources } from '../briefCells'
import { tasksOf } from '../handedOut'

// 2026-12-09, sdk-widget-shell/I40 (the Owner: what is off goes to the block's owner, then check whether it was mended):
// the SDK's page said what was off and not whom it had been handed to. Made by scripts/ui-blocks/new_block.py. The
// letters have the fields the platform's list_tasks answered on 12-09; their words are made up.
const SEAT = UI_BLOCKS.find(b => b.id === 'plugin-orders')!.line
const ME = 'thread:local_me'
const task = (id: string, to: string, state: string, more: object = {}) => ({
  task_id: id, from: ME, to: `thread:${to}`, summary: `words of ${id}`, spec: { task: 't' }, at: '2026-12-09T12:00:00Z', state, need_by: '2026-12-12T05:59:00Z', overdue: false, ...more,
})
const LIST = {
  for: ME, tasks: [
    task('m_claimed', 'local_a', 'claimed'),
    task('m_queued', 'local_b', 'queued', { need_by: null }),
    task('m_back', 'local_b', 'delivered', { delivered_at: '2026-12-09T17:00:00Z' }),
    task('m_late', 'local_a', 'claimed', { overdue: true, need_by: '2026-12-09T10:00:00Z' }),
    task('m_ok', 'local_a', 'accepted'), task('m_gone', 'local_b', 'withdrawn'),
    { ...task('m_in', 'local_me', 'claimed'), from: 'thread:local_b', to: ME },
    { ...task('m_old', 'local_b', 'claimed'), from: 'thread:local_before', at: '2026-12-08T12:00:00Z' },
  ],
}
const SEATS = [{ seat: SEAT, thread: ME, past_threads: ['thread:local_before'] }, { seat: 'line-a', thread: 'thread:local_a' }, { seat: 'line-b', thread: 'thread:local_b' }]
const NOW = Date.parse('2026-12-09T18:00:00Z')
const spec = parseBriefHash('#brief?b=plugin-orders')
const PLACES = ['line-a/x: tab', 'line-a/y: big', 'line-a/x: ask-said', 'line-b/z: ask-said'].map(target => ({ repo: 'r', file: 'f', line: 1, target, owner: 'o' }))
const sources = (list: unknown, places?: object) => ({
  evaluation: { ok: true, data: { readings: [] } },
  'src:plugin-orders': list ? { ok: true, data: tasksOf(list) } : { ok: false, reason: 'orders: HTTP 502' },
  'src:sdk-order-seats': { ok: true, data: SEATS }, ...(places ? { alignmentPlaces: { ok: true, data: places } } : {}),
}) as unknown as BriefSources

describe('plugin-orders', () => {
  it('lists the orders that are open, by line: past due, then handed back, then the rest; what came in is not one', () => {
    const b = sdkOrdersBlock('plugin-orders', spec, sources(LIST, { ok: true, places: PLACES, count: 4, truncated: false }), NOW)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['line-a', 'words of m_late', 'past due', '6h ago', 'passed 8h ago', '2'],
      ['line-b', 'words of m_back', 'to check', '6h ago', 'in 2d 11h', '0'],
      ['line-b', 'words of m_queued', 'not read yet', '6h ago', 'no date', '0'],
      ['line-b', 'words of m_old', 'with the line', '1d 6h ago', 'in 2d 11h', '0'],
      ['line-a', 'words of m_claimed', 'with the line', '6h ago', 'in 2d 11h', '2'],
    ])
    expect(b.lead).toBe('5 open, 1 accepted in 30 days')
  })

  it('the card counts them and names the ones that want someone', () => {
    const c = sdkOrdersBlock('plugin-orders', spec, sources(LIST), NOW).card!
    expect(c).toMatchObject({ state: 'watch', main: { value: '5', unit: 'open orders' }, say: '3 with the lines, 1 handed back for the plugin to check, 1 past due; 1 accepted in 30 days.' })
    expect(c.exceptions.map(e => [e.text, e.aside])).toEqual([['line-a: words of m_late', 'due 8h ago'], ['line-b: words of m_back', 'delivered 1h ago']])
    expect(sdkOrdersBlock('plugin-orders', spec, sources({ for: ME, tasks: [] }), NOW).card).toMatchObject({ state: 'clear', main: { value: '0' } })
  })

  it('a read that failed says why, and a scan not read is not 0', () => {
    const b = sdkOrdersBlock('plugin-orders', spec, sources(null), NOW)
    expect(b.rows).toEqual([])
    expect(b.empty).toContain('orders not read')
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
    expect(sdkOrdersBlock('plugin-orders', spec, sources(LIST), NOW).rows[0]![5]).toMatchObject({ text: '–', tone: 'muted' })
  })

  it('an order to a thread the roster does not seat keeps its address', () => {
    expect(ordersOf(tasksOf({ for: ME, tasks: [task('m_x', 'local_unknown', 'claimed')] }), SEATS).open[0]!.line).toBe('local_unknown')
  })
})
