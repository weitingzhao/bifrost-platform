import { z } from 'zod'
import { consoleUrl } from './briefTool.js'
import { lobbyCall, platformGet } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** The Lobby's widgets and connections, changed by a call: an agent connects, looks, tries a change, makes it and undoes it, and the
 *  page everyone reads has it with no release (m_01M9GN494PP2CXKREF5M4DBRSP). The Lobby answers them itself, at its own
 *  address (bifrost-sdk, sdk/serve); here they are passed on to it. Registered by index.ts on the full server. */
export function registerWidgetTools(reg: Reg): void {
  const told = async (call: string, args: Record<string, unknown> = {}) => {
    const at = consoleUrl(await platformGet('/health'))
    if (!at) throw new Error('this platform has no Lobby whose address is known')
    return { content: [{ type: 'text' as const, text: await lobbyCall(at, call, args) }] }
  }
  const no_route = 'the Lobby answers it at its own address (/lobby/mcp)'
  const widget = z.union([z.string(), z.record(z.string(), z.unknown())])

  reg(
    'connect_widgets',
    'Start here to show something in the Lobby or to change what it shows (a widget, 加一个积木、换掉、撤掉; or a connection to another application, 接上、拔掉). Says what is there, what you may change and how: the form a widget is put in by, and what it can show. No code and no release.',
    {},
    () => told('connect'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'find_widgets',
    'The Lobby\'s widgets that answer a question, and the readings of the platform that do, whether or not a widget shows them; each with the call that reads it. Where no words match, or left without a question: every widget, to choose from. What a call put in is told in the words of who put it in, as theirs.',
    { ask: z.string().min(1).max(200).optional().describe('The question, in the words it was asked in') },
    ({ ask }: { ask?: string }) => told('find_widgets', ask ? { ask } : {}),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'read_reading',
    'One reading of the platform by its name (find_widgets gives names), as a widget would show it: a number, rows or events.',
    { id: z.string().min(1).max(100) },
    ({ id }: { id: string }) => told('read_reading', { id }),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'try_widget_change',
    'Try a change to the Lobby\'s widgets, or to the applications connected to it. It changes nothing: each check is answered yes, or with what was found and what to do. What passes, make_widget_change makes.',
    {
      change: z.enum(['put in', 'change', 'take out']),
      widget: widget.describe('To put in: the form of a widget or of a connection, as connect_widgets gives it. To change: its id and the fields that are to be different. To take out: its id.'),
    },
    ({ change, widget: w }: { change: string; widget: string | Record<string, unknown> }) => told('try_change', { change, widget: w }),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'make_widget_change',
    'Make a change that try_widget_change passed. Every reader\'s page has it within a minute; it is kept with who made it and for whose words, and undo_widget_change undoes it. Nobody is asked first.',
    {
      try: z.string().min(1).max(40).describe('What try_widget_change called it'),
      words: z.string().min(1).max(2000).describe('What you were asked for; the Owner\'s, as the id of what they said (owner_said …)'),
    },
    (a: { try: string; words: string }) => told('make_change', a),
    { level: 'routine', role: 'operator', phase: 'Agent', no_route },
  )
  reg(
    'undo_widget_change',
    'Put back what was there before a change to the Lobby\'s widgets or connections, by the change\'s number.',
    { change: z.number().int().min(1), words: z.string().max(2000).optional().describe('Why') },
    (a: { change: number; words?: string }) => told('undo_change', a),
    { level: 'routine', role: 'operator', phase: 'Agent', no_route },
  )
}
