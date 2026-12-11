// Written by npm run gen:widget-tools from bifrost-sdk, the version the Lobby stands on (widgetTools.ts); not by hand.
import { z } from 'zod'
import { consoleUrl } from './briefTool.js'
import { lobbyCall, platformGet } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** The Lobby's widgets and connections, changed by a call: an agent connects, looks, tries a change, makes it and undoes it, and the
 *  page everyone reads has it with no release (m_01M9GN494PP2CXKREF5M4DBRSP). The Lobby answers them itself, at its own
 *  address (bifrost-sdk, sdk/serve); here they are passed on to it. Registered by index.ts on the full server. */
export function registerWidgetTools(reg: Reg): void {
  const told = (call: string, ...keys: string[]) => async (a: Record<string, unknown> = {}) => {
    const at = consoleUrl(await platformGet('/health'))
    if (!at) throw new Error('this platform has no Lobby whose address is known')
    return { content: [{ type: 'text' as const, text: await lobbyCall(at, call, Object.fromEntries(keys.flatMap(k => (a[k] === undefined || a[k] === '' ? [] : [[k, a[k]]])))) }] }
  }
  const no_route = 'the Lobby answers it at its own address (/lobby/mcp)'

  reg(
    'connect_widgets',
    'Start here to show something on the Lobby\'s page, or to change what it shows (a widget, 加一个积木、换掉、撤掉; a connection to another application, 接上、拔掉). What the Lobby is, what is there, what you may do and how: the form a widget is put in by, and what it can show. No code and no release.',
    {},
    told('connect'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'find_widgets',
    'The widgets of the Lobby that answer a question, and what else it can be asked, whether or not a widget shows it; each with the call that reads it. Where no words match, or with no question: every widget, to choose from. What a call put in is told in the words of who put it in, as theirs.',
    {
      ask: z.string().min(1).max(2000).optional().describe('The question, in the words it was asked in'),
    },
    told('find_widgets', 'ask'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'read_reading',
    'One thing the Lobby can be asked, by its name (find_widgets gives names), read as it stands, whether or not a widget shows it: a number, rows or events.',
    {
      id: z.string().min(1).max(2000),
    },
    told('read_reading', 'id'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'find_sources',
    'What the Lobby has to make a widget of: its numbers, interfaces, services and events, by domain and category, which answer, and the widgets on each (从哪来、还有什么没用上). Those no widget stands on come first, each with the form ready to try. domain, kind, category, step (empty: answered with nothing yet): only those. All left out: how many there are of each, a row a domain.',
    {
      ask: z.string().min(1).max(2000).optional().describe('What the widget is to be about, in the words it was asked in'),
      domain: z.string().min(1).max(2000).optional(),
      kind: z.enum(['number', 'interface', 'service', 'event']).optional(),
      category: z.string().min(1).max(2000).optional(),
      step: z.enum(['there', 'placed', 'answers', 'empty', 'stopped', 'untried', 'whole', 'used', 'free', 'writes']).optional(),
    },
    told('find_sources', 'ask', 'domain', 'kind', 'category', 'step'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'read_source',
    'One of what the Lobby has to give, asked now: what it is, what it takes and gives, what it last said and when, in how long, the widgets on it, and what it does not say of itself. id: as find_sources gives it (number:…, interface:GET /…, service:…, event:…).',
    {
      id: z.string().min(1).max(2000),
    },
    told('read_source', 'id'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'try_widget_change',
    'Try a change to what is plugged in: a widget, a connection to another application, or a source (another system by the address of its list, a number made of an interface, words a thing left out; read_source id=standard says how). It changes nothing: each check is answered yes, or with what was found and what to do. What passes, make_widget_change makes.',
    {
      change: z.enum(['put in', 'change', 'take out']),
      widget: z.union([z.string(), z.record(z.string(), z.unknown())]).describe('To put in: the form of a widget, a connection or a source, as connect_widgets gives it. To change: its id and the fields that are to be different. To take out: its id.'),
    },
    told('try_change', 'change', 'widget'),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route },
  )
  reg(
    'make_widget_change',
    'Make a change that try_widget_change passed. Every reader\'s page has it within a minute; it is kept with who made it and the words it was asked in, and undo_widget_change undoes it. Nobody is asked first.',
    {
      try: z.string().min(1).max(2000).describe('What try_widget_change called it'),
      words: z.string().min(1).max(2000).describe('What you were asked for, in the words it was asked in, or the id they are kept under'),
    },
    told('make_change', 'try', 'words'),
    { level: 'routine', role: 'operator', phase: 'Agent', no_route },
  )
  reg(
    'undo_widget_change',
    'Put back what was there before a change, by its number.',
    {
      change: z.number().int().min(1),
      words: z.string().min(1).max(2000).optional().describe('Why, in the words it was asked in'),
    },
    told('undo_change', 'change', 'words'),
    { level: 'routine', role: 'operator', phase: 'Agent', no_route },
  )
}
