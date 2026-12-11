// m_01M9JB623K, row 8 (2026-12-11): the Lobby's tools were written out here by hand, beside the SDK's own words for the
// same calls, and the two had parted. They are the SDK's list now; this says when the one written down is behind it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { z } from 'zod'
import { registerWidgetTools } from './registerWidgets.js'
import type { Reg } from './toolRegistry.js'
import { widgetToolsNow } from './widgetTools.js'

test('widgetTools.json is what the SDK the Lobby stands on lists', async () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../widgetTools.json', import.meta.url), 'utf8')), await widgetToolsNow(), 'it is behind: run npm run gen:widget-tools in mcp/platform')
})

test('a tool takes what the SDK says it takes, and one that changes something is an operator’s', () => {
  const had = new Map<string, { shape: z.ZodRawShape; meta: { level: string; role: string } }>()
  registerWidgetTools(((name: string, _d: string, shape: z.ZodRawShape, _cb: unknown, meta: { level: string; role: string }) => { had.set(name, { shape, meta }) }) as unknown as Reg)
  const takes = (name: string, a: object) => z.object(had.get(name)!.shape).safeParse(a).success
  assert.deepEqual([takes('connect_widgets', {}), takes('find_widgets', {}), takes('read_reading', {}), takes('read_reading', { id: 'x' })], [true, true, false, true])
  assert.deepEqual([takes('try_widget_change', { change: 'put in', widget: { id: 'a' } }), takes('try_widget_change', { change: 'burn', widget: 'a' }), takes('undo_widget_change', { change: 3 }), takes('undo_widget_change', { change: '3' })], [true, false, true, false])
  assert.deepEqual([...had].filter(([, t]) => t.meta.role === 'operator').map(([n]) => n), ['make_widget_change', 'undo_widget_change'])
  assert.ok([...had].every(([, t]) => (t.meta.role === 'operator') === (t.meta.level === 'routine')))
})

// Sessions run the server as one file in dist/ (supervisor.ts buildServer): what it reads lies beside src/, not in it.
test('what the server reads of it is found from dist/ as from src/', () => {
  assert.deepEqual([...readFileSync(new URL('./registerWidgets.ts', import.meta.url), 'utf8').matchAll(/new URL\('(.*?)'/g)].map(m => m[1]), ['../widgetTools.json'])
})
