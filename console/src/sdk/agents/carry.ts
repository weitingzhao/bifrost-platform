/*
 * What a widget carries for an agent, made from its form: a line in the skill's catalog, the questions that point a
 * session to it, and what the tool answers of it. Nobody writes one of them by hand, so a widget plugged in has all of
 * them and one taken out has none. No import of its own: Node runs it as it stands (hint.mjs, catalog.mjs, server.mjs).
 */

/** A widget as an agent is told of it: the words it is asked in, where a person sees it (open), and the one call that
 *  gives its numbers (read). */
export type Told = { id: string; name: string; class: string; domain: string | null; ask: readonly string[]; answers: string; open: string; read: string }
/** The system an install stands in: system.mjs, its default export. read: one widget in words, for an install that
 *  brings the tools; a system with tools of its own leaves it out. */
export type System = { id: string; name: string; list: () => Promise<readonly Told[]>; read?: (id: string) => Promise<string | null> }

/** A question as it is compared: its Latin words, and its Chinese two characters at a time. */
export function pieces(text: string): Set<string> {
  const t = text.toLowerCase().replace(/[啊呢吗呀吧嘛哦了的]/g, ''), out = new Set<string>(t.match(/[a-z0-9][a-z0-9.-]*[a-z0-9]|[a-z0-9]/g) ?? [])
  for (const run of t.match(/[一-鿿]+/g) ?? []) { if (run.length === 1) out.add(run); for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2)) }
  return out
}

/** What of a form cannot be made into the four; none: it may go on. */
export function wrongWith(w: Told): string[] {
  const asks = w.ask.filter(a => a.trim())
  return [
    ...(/^[a-z0-9][a-z0-9-]*$/.test(w.id) ? [] : [`its id is not lower-case words: ${w.id}`]),
    ...(w.name.trim() ? [] : ['it has no name']),
    ...(w.answers.trim() ? [] : ['it does not say what it answers, so the skill has no line for it']),
    ...(asks.length ? [] : ['it says no question, so no session is pointed to it']),
    ...asks.filter(a => pieces(a).size < 2).map(a => `"${a}" is too short to tell a question by`),
    ...(w.open ? [] : ['it has no address']), ...(w.read ? [] : ['no call reads it']),
  ]
}

/** The widgets a prompt asks for, the surest first, at most three. */
export function pointedBy(prompt: string, list: readonly Told[]): Told[] {
  const asks = list.flatMap(w => w.ask.map(a => ({ w, p: pieces(a) }))).filter(x => x.p.size > 1), n = list.length
  const said = new Map<string, Set<string>>()
  for (const { w, p } of asks) for (const x of p) said.set(x, (said.get(x) ?? new Set()).add(w.id))
  const among = (x: string) => said.get(x)?.size ?? n
  // A piece many widgets are asked with (怎么样) says little; one of few says most.
  const weight = (xs: Iterable<string>) => [...xs].reduce((s, x) => s + Math.log(1 + n / among(x)), 0), rare = Math.max(2, n * 0.08)
  const scored = new Map<Told, number>()
  for (const line of [prompt, ...prompt.split(/[。？！?!\n；;]+/)].map(s => s.trim()).filter(s => s && s.length <= 60)) {
    const got = pieces(line)
    for (const { w, p } of asks) {
      const here = [...p].filter(x => got.has(x))
      if (here.length < 2 || !here.some(x => among(x) <= rare)) continue
      // How much of the widget's question was said, and how much of what was said is its question.
      const s = weight(here) / weight(p) * 0.8 + here.length / got.size * 0.2
      if (s >= 0.62) scored.set(w, Math.max(scored.get(w) ?? 0, s))
    }
  }
  return [...scored].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w)
}

/** One widget in a line. */
export const lineOf = (w: Told): string => `\`${w.id}\` ${w.name} (${[w.domain, w.class].filter(Boolean).join(', ')}): ${w.answers.replace(/[.。]$/, '')}. Asked as: ${w.ask.join(' / ')}. Numbers: ${w.read}. Page: ${w.open}`.replace(/\s+/g, ' ')
/** What the hook adds to a prompt; null: no widget answers it. */
export const hintOf = (found: readonly Told[]): string | null => (found.length ? `A widget answers this. Read it before looking anywhere else:\n${found.map(w => `- ${lineOf(w)}`).join('\n')}` : null)
/** The skill's catalog. */
export const catalogOf = (list: readonly Told[]): string => [...new Set(list.map(w => w.domain))].map(d => `## ${d ?? 'No domain'}\n\n${list.filter(w => w.domain === d).map(w => `- ${lineOf(w)}`).join('\n')}`).join('\n\n')
