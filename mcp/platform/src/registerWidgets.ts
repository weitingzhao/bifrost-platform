import { z } from 'zod'
import { widgetSystem } from './briefTool.js'
import { platformGet, platformSend } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** The Lobby's widgets and connections, changed by a call: an agent connects, looks, tries a change, makes it and undoes it, and the
 *  page everyone reads has it with no release (m_01M9GN494PP2CXKREF5M4DBRSP). What each call does is the engine's
 *  (bifrost-sdk, sdk/agents/calls.ts). Registered by index.ts on the full server. */
export function registerWidgetTools(reg: Reg): void {
  // The platform keeps a change with the session that made it, so who it is by is not said here.
  const system = () => widgetSystem(path => platformGet(path), (path, body) => platformSend('POST', path, body)), by = 'this session'
  const said = (text: string) => ({ content: [{ type: 'text' as const, text }] })
  const told = async (call: (s: Awaited<ReturnType<typeof system>>) => Promise<string>) => said(await call(await system()))
  const widget = z.union([z.string(), z.record(z.string(), z.unknown())])

  reg(
    'connect_widgets',
    'Start here to show something in the Lobby or to change what it shows (a widget, 加一个积木、换掉、撤掉; or a connection to another application, 接上、拔掉). Says what is there, what you may change and how: the form a widget is put in by, and what it can show. No code and no release.',
    {},
    () => told(s => s.connect()),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/brief/widgets', role: 'viewer', phase: 'Agent' },
  )
  reg(
    'find_widgets',
    'The Lobby\'s widgets that answer a question, and the readings of the platform that do, whether or not a widget shows them; each with the call that reads it. Where no words match, or left without a question: every widget, to choose from. What a call put in is told in the words of who put it in, as theirs.',
    { ask: z.string().min(1).max(200).optional().describe('The question, in the words it was asked in') },
    ({ ask }: { ask?: string }) => told(s => s.find(ask)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/brief/widgets', role: 'viewer', phase: 'Agent' },
  )
  reg(
    'read_reading',
    'One reading of the platform by its name (find_widgets gives names), as a widget would show it: a number, rows or events.',
    { id: z.string().min(1).max(100) },
    ({ id }: { id: string }) => told(async s => (await s.reading(id)) ?? `No reading is called ${id}. find_widgets with the words of what you want to know finds one.`),
    { level: 'read', method: 'GET', route: '/api/v1/readings/evaluation', role: 'viewer', phase: 'Agent' },
  )
  reg(
    'try_widget_change',
    'Try a change to the Lobby\'s widgets, or to the applications connected to it. It changes nothing: each check is answered yes, or with what was found and what to do. What passes, make_widget_change makes.',
    {
      change: z.enum(['put in', 'change', 'take out']),
      widget: widget.describe('To put in: the form of a widget or of a connection, as connect_widgets gives it. To change: its id and the fields that are to be different. To take out: its id.'),
    },
    ({ change, widget: w }: { change: string; widget: string | Record<string, unknown> }) => told(s => s.try({ change, widget: typeof w === 'string' && w.trim().startsWith('{') ? JSON.parse(w) as unknown : w })),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/brief/widgets', role: 'viewer', phase: 'Agent' },
  )
  reg(
    'make_widget_change',
    'Make a change that try_widget_change passed. Every reader\'s page has it within a minute; it is kept with who made it and for whose words, and undo_widget_change undoes it. Nobody is asked first.',
    {
      try: z.string().min(1).max(40).describe('What try_widget_change called it'),
      words: z.string().min(1).max(2000).describe('What you were asked for; the Owner\'s, as the id of what they said (owner_said …)'),
    },
    (a: { try: string; words: string }) => told(s => s.do({ ...a, by })),
    { level: 'routine', method: 'POST', route: '/api/v1/agentrt/brief/widgets', role: 'operator', phase: 'Agent' },
  )
  reg(
    'undo_widget_change',
    'Put back what was there before a change to the Lobby\'s widgets or connections, by the change\'s number.',
    { change: z.number().int().min(1), words: z.string().max(2000).optional().describe('Why') },
    (a: { change: number; words?: string }) => told(s => s.undo({ ...a, by })),
    { level: 'routine', method: 'POST', route: '/api/v1/agentrt/brief/widgets', role: 'operator', phase: 'Agent' },
  )
}
