import type { SaidLine } from '@/api/saidStream'
import { saidKind } from '@/api/saidStream'

/*
 * The stream laid out the way the harness's own chat reads: what the person typed as a bubble, what the agent said as
 * prose, and each run of tool calls between them folded into one line that says what was done ("Ran 2 commands, used
 * the browser"), opened on request. Pure: the component draws these blocks.
 */

export type ToolStep = { name: string; input: string; result: string | null; at: string; redacted: boolean }
export type ChatBlock =
  | { kind: 'typed'; key: string; at: string; text: string; redacted: boolean }
  | { kind: 'said'; key: string; at: string; text: string; redacted: boolean }
  | { kind: 'tools'; key: string; at: string; steps: ToolStep[] }

/** A tool line's text is "<name> <short input>": split it. */
export function splitTool(text: string): { name: string; input: string } {
  const i = text.indexOf(' ')
  return i < 0 ? { name: text, input: '' } : { name: text.slice(0, i), input: text.slice(i + 1) }
}

export function chatBlocks(lines: SaidLine[]): ChatBlock[] {
  const out: ChatBlock[] = []
  for (const l of lines) {
    const k = saidKind(l)
    if (k === 'typed' || k === 'said') {
      const last = out[out.length - 1]
      // One reply written in several pieces reads as one.
      if (k === 'said' && last?.kind === 'said') { last.text = `${last.text}\n\n${l.text}`; last.redacted ||= !!l.redacted; continue }
      out.push({ kind: k, key: `${k}-${l.seq}`, at: l.at, text: l.text, redacted: !!l.redacted })
      continue
    }
    let run = out[out.length - 1]
    if (run?.kind !== 'tools') { run = { kind: 'tools', key: `tools-${l.seq}`, at: l.at, steps: [] }; out.push(run) }
    if (k === 'ran') run.steps.push({ ...splitTool(l.text), result: null, at: l.at, redacted: !!l.redacted })
    else {
      const open = [...run.steps].reverse().find(s => s.result == null)
      if (open) { open.result = l.text; open.redacted ||= !!l.redacted } else run.steps.push({ name: 'Result', input: '', result: l.text, at: l.at, redacted: !!l.redacted })
    }
  }
  return out
}

/** What a tool did, in words, by its name: the verb and the thing it counts. */
function verb(name: string): [string, string, string] {
  if (name === 'Bash') return ['Ran', 'a command', 'commands']
  if (name === 'Read') return ['Read', 'a file', 'files']
  if (name === 'Edit' || name === 'Write' || name === 'NotebookEdit') return ['Edited', 'a file', 'files']
  if (name === 'Grep' || name === 'Glob') return ['Searched', 'once', 'times']
  if (name === 'SendMessage' || /send_message$/.test(name)) return ['Messaged', 'another session', 'other sessions']
  if (name.startsWith('mcp__Claude_Browser__')) return ['Used', 'the browser', 'the browser']
  if (name.startsWith('mcp__bifrost-')) return ['Asked', 'the platform', 'the platform']
  if (name === 'Agent' || name === 'Task') return ['Started', 'a helper', 'helpers']
  if (name === 'ToolSearch') return ['Loaded', 'a tool', 'tools']
  if (name.startsWith('mcp__ccd_') || name === 'TodoWrite') return ['Updated', 'the app', 'the app']
  // Any other MCP tool: its own name without the server, in words (mcp__x__get_thing → "get thing").
  const m = /^mcp__[^_]+(?:_[^_]+)*?__(.+)$/.exec(name)
  if (m) { const w = m[1].replace(/_/g, ' '); return ['Used', w, w] }
  return ['Used', name, name]
}

/** "Ran 2 commands, read a file, used the browser": one clause per kind of tool, in the order first used. */
export function toolsSummary(steps: ToolStep[]): string {
  const groups = new Map<string, { v: string; one: string; many: string; n: number }>()
  for (const s of steps) {
    const [v, one, many] = verb(s.name)
    const key = `${v}|${one}`
    const g = groups.get(key) ?? { v, one, many, n: 0 }
    g.n += 1
    groups.set(key, g)
  }
  const parts = [...groups.values()].map(g => (g.n === 1 || g.one === g.many ? `${g.v} ${g.one}` : `${g.v} ${g.n} ${g.many}`))
  const text = parts.map((p, i) => (i === 0 ? p : p[0].toLowerCase() + p.slice(1))).join(', ')
  return text || 'Worked'
}

/* Markdown as agents write it, the common forms only, drawn as nodes (never as HTML): paragraphs, lists, **bold**, `code`. */

export type Inline = { t: 'text' | 'b' | 'code'; s: string }
export type MdBlock = { t: 'p'; parts: Inline[] } | { t: 'ul' | 'ol'; items: Inline[][] } | { t: 'pre'; s: string }

export function inline(s: string): Inline[] {
  const out: Inline[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let at = 0
  for (const m of s.matchAll(re)) {
    if (m.index! > at) out.push({ t: 'text', s: s.slice(at, m.index) })
    const tok = m[0]
    out.push(tok.startsWith('**') ? { t: 'b', s: tok.slice(2, -2) } : { t: 'code', s: tok.slice(1, -1) })
    at = m.index! + tok.length
  }
  if (at < s.length) out.push({ t: 'text', s: s.slice(at) })
  return out
}

export function markdown(text: string): MdBlock[] {
  const out: MdBlock[] = []
  const fences = text.split(/```[^\n]*\n?/)
  fences.forEach((chunk, i) => {
    if (i % 2 === 1) { out.push({ t: 'pre', s: chunk.replace(/\n$/, '') }); return }
    for (const para of chunk.split(/\n{2,}/)) {
      const rows = para.split('\n').filter(r => r.trim() !== '')
      if (rows.length === 0) continue
      const ul = rows.every(r => /^\s*[-*•] /.test(r)), ol = rows.every(r => /^\s*\d+[.)] /.test(r))
      if (ul || ol) out.push({ t: ul ? 'ul' : 'ol', items: rows.map(r => inline(r.replace(/^\s*([-*•]|\d+[.)]) /, ''))) })
      else out.push({ t: 'p', parts: inline(rows.map(r => r.replace(/^#+\s*/, '')).join('\n')) })
    }
  })
  return out
}
