#!/usr/bin/env node
/*
 * The tools, for a harness that speaks MCP: one finds the widget that answers a question, one reads a widget's numbers.
 * Where the system takes changes, an agent connects, tries one, makes it and undoes it by a call as well (calls.ts).
 * JSON-RPC a line on standard input, as the protocol's stdio transport has it.
 */
import { createInterface } from 'node:readline'
import { lineOf, pointedBy } from './carry.ts'

const { default: system } = await import(process.env.WIDGETS_SYSTEM ?? './system.mjs')
const text = { type: 'string' }, reads = { readOnlyHint: true }, says = description => ({ type: 'string', description })
let by = 'an agent'
const TOOLS = [
  ...(system.connect ? [{ name: 'connect', annotations: reads, description: `Start here. What ${system.name} is, what is there, what you may do and how: the form a widget is put in by, and what it can show.`, inputSchema: { type: 'object', properties: {} } }] : []),
  { name: 'find_widgets', annotations: reads, description: `The widgets of ${system.name}${system.readings ? ', and what else it can be asked' : ''}: what each answers and how it is read. ask: a question, in the words it was asked in; left out, all of them.`, inputSchema: { type: 'object', properties: { ask: text } } },
  { name: 'read_widget', annotations: reads, description: `One widget of ${system.name} in words, with its numbers as its page shows them now.`, inputSchema: { type: 'object', properties: { id: text }, required: ['id'] } },
  ...(system.reading ? [{ name: 'read_reading', annotations: reads, description: `One thing ${system.name} can be asked, read as it stands, whether or not a widget shows it.`, inputSchema: { type: 'object', properties: { id: text }, required: ['id'] } }] : []),
  ...(system.try ? [
    { name: 'try_change', annotations: reads, description: 'Try a change to the widgets. It changes nothing: it answers each check with yes, or with what was found and what to do. What passes can be made with make_change.', inputSchema: { type: 'object', properties: { change: { type: 'string', enum: ['put in', 'change', 'take out'] }, widget: { description: 'To put in: the form, as connect gives it. To change: its id and the fields that are to be different. To take out: its id.', anyOf: [text, { type: 'object' }] } }, required: ['change', 'widget'] } },
    { name: 'make_change', description: 'Make a change that a try passed. It is real, kept with the words you were asked in, and undone by undo_change.', inputSchema: { type: 'object', properties: { try: says('what try_change called it'), words: says('what you were asked for, in the words it was asked in') }, required: ['try', 'words'] } },
    { name: 'undo_change', description: 'Put back what was there before a change, by its number.', inputSchema: { type: 'object', properties: { change: { type: 'number' }, words: says('what you were asked for, in the words it was asked in') }, required: ['change'] } },
  ] : []),
]
const CALLS = {
  find_widgets: async ({ ask }) => { const all = await system.list(), found = ask ? pointedBy(ask, all) : all.filter(w => !w.heard), near = await system.readings?.(ask) ?? [], more = ask && !found.length && !near.length ? await system.readings?.() ?? [] : near; return [...(found.length ? found.map(lineOf) : ask ? ['No widget answers that.'] : []), ...(more.length ? ['What it can be asked:', ...more] : [])].join('\n') || `No widget of ${system.name} answers that.` },
  read_widget: async ({ id }) => (await system.read?.(id)) ?? `${system.name} has no widget called ${id}.`,
  read_reading: async ({ id }) => (await system.reading(id)) ?? `${system.name} has no reading called ${id}.`,
  connect: () => system.connect(),
  try_change: ({ change, widget }) => system.try({ change, widget: typeof widget === 'string' && widget.trim().startsWith('{') ? JSON.parse(widget) : widget }),
  make_change: a => system.do({ ...a, by }),
  undo_change: a => system.undo({ ...a, by }),
}
const ANSWERS = {
  initialize: p => { by = p.clientInfo?.name ?? by; return { protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: system.id, version: '1' }, ...(system.connect ? { instructions: `The widgets of ${system.name}. Call connect first: it says what you may do here and how.` } : {}) } },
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
