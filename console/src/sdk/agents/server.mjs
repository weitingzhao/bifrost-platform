#!/usr/bin/env node
/*
 * The tools, for a harness that speaks MCP: one finds the widget that answers a question, one reads a widget's numbers.
 * JSON-RPC a line on standard input, as the protocol's stdio transport has it. Both only read.
 */
import { createInterface } from 'node:readline'
import { lineOf, pointedBy } from './carry.ts'

const { default: system } = await import(process.env.WIDGETS_SYSTEM ?? './system.mjs')
const text = { type: 'string' }, reads = { readOnlyHint: true }
const TOOLS = [
  { name: 'find_widgets', annotations: reads, description: `The widgets of ${system.name}: what each answers and how it is read. ask: a question, in the words it was asked in; left out, all of them.`, inputSchema: { type: 'object', properties: { ask: text } } },
  { name: 'read_widget', annotations: reads, description: `One widget of ${system.name} in words, with its numbers as its page shows them now.`, inputSchema: { type: 'object', properties: { id: text }, required: ['id'] } },
]
const CALLS = {
  find_widgets: async ({ ask }) => { const all = await system.list(), found = ask ? pointedBy(ask, all) : all.filter(w => !w.heard); return found.length ? found.map(lineOf).join('\n') : `No widget of ${system.name} answers that.` },
  read_widget: async ({ id }) => (await system.read?.(id)) ?? `${system.name} has no widget called ${id}.`,
}
const ANSWERS = {
  initialize: p => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: system.id, version: '1' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: TOOLS }),
  'tools/call': async p => {
    try { return { content: [{ type: 'text', text: await CALLS[p.name](p.arguments ?? {}) }] } } catch (e) { return { isError: true, content: [{ type: 'text', text: `not read: ${e instanceof Error ? e.message : e}` }] } }
  },
}
createInterface({ input: process.stdin }).on('line', async line => {
  let m
  try { m = JSON.parse(line) } catch { return }
  if (m.id === undefined) return
  const answer = ANSWERS[m.method]
  const body = answer ? { result: await answer(m.params ?? {}) } : { error: { code: -32601, message: `no method ${m.method}` } }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body })}\n`)
})
