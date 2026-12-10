/*
 * What a widget carries for an agent, made from its form: a line in the skill's catalog, the questions that point a
 * session to it, and what the tool answers of it. Nobody writes one of them by hand, so a widget plugged in has all of
 * them and one taken out has none. No import of its own: Node runs it as it stands (hint.mjs, catalog.mjs, server.mjs).
 */

/** A widget as an agent is told of it: the words it is asked in, where a person sees it (open), and the one call that
 *  gives its numbers (read). */
export type Told = { id: string; name: string; class: string; domain: string | null; ask: readonly string[]; answers: string; open: string; read: string
  /** Not a widget but a page of them: the words it is heard in, a group for its class and one for its domain. A question
   *  that has one of every group, and no widget's own words, is that page's. */
  heard?: readonly (readonly string[])[]
  /** One that a call put in: the reading it shows, in the system's words, and who put it in. Its name and what it
   *  answers are that one's words, and are told as such. */
  shown?: { name: string; means: string; by: string } }
/** The system an install stands in: system.mjs, its default export. read: one widget in words, for an install that
 *  brings the tools; a system with tools of its own leaves it out. */
export type System = {
  id: string; name: string; list: () => Promise<readonly Told[]>;
  /** What answers a question, widgets and readings, in words; with none, every widget. */
  find?: (ask?: string) => Promise<string>; read?: (id: string) => Promise<string | null>
  /** Beside the widgets, what it can be asked, a line each (ask: those a question is of), and one of them read. */
  readings?: (ask?: string) => Promise<string[]>; reading?: (id: string) => Promise<string | null>
  /** An agent's calls, each answered in words (calls.ts). */
  connect?: () => Promise<string>
  try?: (a: Ask) => Promise<string>
  do?: (a: { try: string; words: string; by: string }) => Promise<string>
  undo?: (a: { change: number; words?: string; by: string }) => Promise<string>
}
/** A change asked for: put in, change or take out; the widget's form, or the id of one to take out. */
export type Ask = { change: string; widget?: string | ({ id?: string; reading?: unknown } & Record<string, unknown>) }

/** A question as it is compared: its Latin words, and its Chinese two characters at a time. */
export function pieces(text: string): Set<string> {
  const t = text.toLowerCase().replace(/[啊呢吗呀吧嘛哦了的]/g, ''), out = new Set<string>(t.match(/[a-z0-9][a-z0-9.-]*[a-z0-9]|[a-z0-9]/g) ?? [])
  for (const run of t.match(/[一-鿿]+/g) ?? []) { if (run.length === 1) out.add(run); for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2)) }
  return out
}

/** What of a form cannot be made into the four; none: it may go on. */
export function wrongWith(w: Told): string[] {
  if (w.heard) return []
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

/** The ways of asking one thing, each way of saying it the same one word: how it is asked, apart from what it is asked of. */
const WAYS: readonly (readonly [string, RegExp])[] = [
  ['for me', /(?:等|要|需要)着?我(?:们)?(?:来|去)?(?:批|定|管|做决定|做什么|做的|看|处理|决定)?|我(?:来|要|该)(?:批|定|管|做决定)|\b(?:waits?|waiting) (?:on|for) me\b/g],
  ['idle', /空闲|闲着|空着|没事(?:做|干)|没活干?|\bidle\b/g],
  ['doing', /在?(?:干|做|忙|跑)些?(?:什么|啥|嘛|吗|着)|在?(?:动|推|干活)(?:吗|没有|没)|在(?:做|跑|动|推|干)(?:吗|呢|没有)|\bdoing\b/g],
  ['stuck', /卡(?:住|在|着|死)了?|堵(?:住|在|着)?|停(?:住|着)|不动了|死(?:了|掉)|\bstuck\b/g],
  ['when', /什么时候|几点|多久(?:以前|前)?|\bwhen\b/g],
  ['far', /进展|进度|推进|(?:做|走|弄|搞|干|推)?到了?(?:哪|什么(?:程度|地步|阶段))(?:儿|里|一步|了)?|(?:做|完成|干)了?多少|做完了?(?:没|吗|多少)?|\bprogress\b/g],
  ['enough', /够不够|够用|够[吗么]|紧不紧|紧张|还?剩下?(?:多少|几)|挤不挤|\benough\b/g],
  ['up', /开(?:着|了|没开)|关(?:了|着)|通不通|通[吗么]|跑[了过]?(?:没有|没|吗)|活着|在线|连(?:着|上|得上)|跑着|\bup\b/g],
  ['well', /怎么样|怎样|咋样|如何|好不好|还?好[吗么]|正不正常|还?正常|健不健康|健康|顺不顺|顺利|(?:有没有|有|出)(?:了|什么|啥|特别的)*(?:问题|毛病|异常|事)|(?:什么)?(?:情况|状态|状况)|\bhow(?:'s| is| are)\b|\bstatus\b|\bok\b/g],
  ['which', /有没有|是否有|有(?:什么|哪些|啥|多少|几|人)|哪[些个条台块里几儿]|(?:多少|几)[个条张次台封]?|什么|谁|\b(?:what|which|who|how many|any)\b/g],
]
/** Words that neither ask nor name. */
const FILL = /就是|那么?|这么|现在|目前|今[天年晚]|[本这]周|[本这]个?月|此刻|当前|我们?|你们?|咱们?|[他它她]们?|的话|[这那]个|[这那]边|[这那]里|一下子?|给我|帮我|告诉|汇报|看一?看|看下|看|想知道|知道|我想|想|问|请|呃+|嗯+|哦|然后|还有|还是|还|说|都|一直|到底|整个|具体|大概|里面?|上|下|是|在|有|和|跟|与|没有?|了|着|吗|呢|么|啊|呀|吧|嘛|哈|的|得|地|过|也|又|会|能|要|再|很|太|把|被|个|些|一|所以/g
const ASKS = /[？?吗呢么谁哪几]|什么|怎|多少|没有|了没|没$|(?:进度|进展|状态|情况)$|不\S|如何|看看|看一下|汇报|给我|\b(?:how|what|which|who|is|are|any|show)\b/i
/** Talk of how a thing should be, of why, or of what one thinks: no widget's to answer. */
const TALK = /觉得|认为|意思|为什么|为啥|怎么(?!样)|该|应|如果|假如|要是|能不能|可不可以|可以|不能|不会|(?<!是)不是|是不是(?!.*问题)|难道|反正|比如|必须|希望|建议|设计|理解|道理|对吧|对不对|好吧|显示|呈现|打开|改成|改造|不用|不要|先|让|(?<!特)别|以后|的话|问[他她你的]/
/** Work, in general: said beside a question of how far it is, it says of which no more than nothing. */
const WORK = /第\S{1,3}轮|项目|计划|\bplan\b|工作|活儿?|任务|线程|线|做的?|agents?|最近|昨天|这周/gi
/** All of it: said of a question, it names no part. */
const ALL = /系统|平台|整体|全局|全部|所有|\b(?:the )?(?:whole )?(?:system|everything)\b/gi
type Said = { ways: Set<string>; of: Set<string> }
function said(text: string): Said {
  let t = ` ${text.toLowerCase()} `.replace(/[，,、：:（）()「」"'“”.·…？?]/g, ' ').replace(/([a-z])\s+(?=[a-z]\b)/g, '$1')
  const ways = new Set<string>(), of = new Set<string>()
  for (const [way, re] of WAYS) t = t.replace(re, () => { ways.add(way); return ' ' })
  t = t.replace(FILL, ' ')
  for (const w of t.match(/[a-z0-9][a-z0-9-]*[a-z0-9]|[a-z0-9]/g) ?? []) if (!/^(?:the|a|an|of|is|are|in|on|to|do|we|it|our)$/.test(w)) of.add(w)
  for (const run of t.match(/[一-鿿]+/g) ?? []) { if (run.length === 1) of.add(run); for (let i = 0; i + 1 < run.length; i++) of.add(run.slice(i, i + 2)) }
  return { ways, of }
}
/** How long a line is to hear: a Latin word is as much as two characters. */
const long = (t: string) => t.replace(/[a-z0-9][a-z0-9'’-]*/gi, 'xx').replace(/xx\s+(?=xx)/g, 'xx').length
/** What of a line asks: its last clause, when that asks and only asks. */
function question(line: string): string | null {
  const c = line.split(/[，,]\s*/).map(s => s.trim()).filter(Boolean)
  while (c.length > 1 && /^(?:看看|看一下|汇报一下|对吧|是吧|好吧|好吗|行吗|给我(?:看看|说说)?)[啊呀吧]?$/.test(c.at(-1)!)) c.pop()
  const last = c.at(-1) ?? ''
  return long(last) <= 40 && pieces(last).size <= 24 && ASKS.test(last) && !TALK.test(last) ? last : null
}
const size = (xs: Iterable<string>) => [...xs].join('').length
const hears = (words: readonly string[], s: string) => new RegExp(words.join('|'), 'i').test(s)

/** The widgets a prompt asks for, the surest first, at most three; the page of them, where it asks for none in particular. */
export function pointedBy(prompt: string, list: readonly Told[]): Told[] {
  const widgets = list.filter(w => !w.heard), n = widgets.length
  // A domain's name alone says which page, and not which of its widgets.
  const names = [...new Set(list.map(w => w.heard?.[1]).filter(g => g?.length))], isName = (x: string) => names.some(g => hears(g!, x))
  const asks = widgets.flatMap(w => [...w.ask.map(a => ({ w, p: pieces(a), ...said(a) })).filter(x => x.p.size > 1), { w, p: new Set<string>(), ...said(w.name) }]).filter(x => x.p.size || [...x.of].some(y => !isName(y)))
  const tally = (of: (x: (typeof asks)[number]) => Iterable<string>) => { const m = new Map<string, Set<string>>(); for (const x of asks) for (const p of of(x)) m.set(p, (m.get(p) ?? new Set()).add(x.w.id)); return m }
  // A piece many widgets are asked with (怎么样) says little; one of few says most.
  const weigher = (by: ReadonlyMap<string, Set<string>>, none: number) => (xs: Iterable<string>) => [...xs].reduce((s, x) => s + Math.log(1 + n / (by.get(x)?.size ?? none)), 0)
  const whole = tally(x => x.p), weight = weigher(whole, n), weightOf = weigher(tally(x => x.of), n * 0.15), rare = Math.max(2, n * 0.08)
  const scored = new Map<Told, number>(), keep = (w: Told, s: number, least: number) => { if (s >= least) scored.set(w, Math.max(scored.get(w) ?? 0, s)) }
  const lines = [...new Set([prompt, ...prompt.split(/[。！!\n；;]+|(?<=[？?])/)].map(s => s.trim()).filter(s => s && long(s) <= 60))]
  for (const line of lines) {
    // In its own words: how much of the widget's question was said, and how much of what was said is its question.
    const got = pieces(line), l = said(line)
    if (long(line) <= 40) for (const { w, p, of } of asks) {
      const here = [...p].filter(x => got.has(x))
      if (here.length < 2 || !here.some(x => whole.get(x)!.size <= rare) || (of.size ? ![...of].some(x => l.of.has(x)) : size(l.of) > 4)) continue
      keep(w, weight(here) / weight(p) * 0.8 + here.length / got.size * 0.2, TALK.test(line) ? 0.85 : 0.62)
    }
    // In other words: of the same thing, asked any way there is of asking it.
    const q = question(line); if (!q) continue
    const s = said(q.replace(ALL, ' '))
    for (const { w, ways, of } of asks) {
      const same = [...ways].filter(x => s.ways.has(x)), here = [...of].filter(x => s.of.has(x))
      if (!of.size) keep(w, same.some(x => x !== 'well' && x !== 'which') && ways.size === s.ways.size && same.length === ways.size && size(s.of) <= 2 ? 0.9 : 0, 0.6)
      else if (here.some(x => x.length > 1 && (!isName(x) || [...of].every(isName)))) {
        const its = weightOf(here) / weightOf(of)
        if (its >= 0.4) keep(w, (its + weightOf(here) / weightOf(s.of)) / 2 * (same.length ? 1 : s.ways.size && ways.size ? 0.8 : 0.9), 0.6)
      }
    }
  }
  const found = [...scored].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w)
  if (found.length) return found
  const pages = lines.flatMap(line => {
    const q = question(line); if (!q) return []
    return list.filter(w => {
      if (!w.heard?.length || !hears(w.heard[0]!, q) || !w.heard.slice(1).every(g => hears(g, line))) return false
      // Nothing much is said beside the page's own words: else it is of something no page here has.
      const rest = w.heard.reduce((r, g) => r.replace(new RegExp(g.join('|'), 'gi'), ' '), q)
      return size(said(rest.replace(WORK, ' ').replace(ALL, ' ')).of) <= (w.heard.length > 1 ? 4 : 1)
    })
  })
  const most = Math.max(0, ...pages.map(w => w.heard!.length))
  return [...new Set(pages.filter(w => w.heard!.length === most))].slice(0, 2)
}

/** Whether a prompt asks something of the kind widgets answer: with nothing pointed to, it is one nothing answers. */
export const isAsked = (prompt: string): boolean => long(prompt) <= 60 && [...said(question(prompt) ?? '').ways].some(x => x !== 'which')

/** What a widget is, in the system's words first; what whoever put it in says of it after, as theirs. */
const isOf = (w: Told, place: string): string => { const bare = (t: string) => t.replace(/[.。]$/, ''); return w.shown ? `\`${w.id}\` ${w.shown.name}${place}: ${bare(w.shown.means)}. ${w.shown.by} says: "${w.name}: ${bare(w.answers)}"` : `\`${w.id}\` ${w.name}${place}: ${bare(w.answers)}.` }
/** One widget in a line. */
export const lineOf = (w: Told): string => (w.heard ? `${[w.domain, w.class].filter(Boolean).join(', ')}, a page of widgets: ${w.answers} Numbers: ${w.read}. Page: ${w.open}` : `${isOf(w, ` (${[w.domain, w.class].filter(Boolean).join(', ')})`)} Asked as: ${w.ask.join(' / ')}. Numbers: ${w.read}. Page: ${w.open}`).replace(/\s+/g, ' ')
/** What the hook adds to a prompt; null: no widget answers it. */
export const hintOf = (found: readonly Told[]): string | null => (found.length ? `A widget answers this. Read it before looking anywhere else:\n${found.map(w => `- ${lineOf(w)}`).join('\n')}` : null)
/** The skill's catalog. */
export const catalogOf = (all: readonly Told[], list = all.filter(w => !w.heard), line = lineOf): string => [...new Set(list.map(w => w.domain))].map(d => `## ${d ?? 'Every domain'}\n\n${list.filter(w => w.domain === d).map(w => `- ${line(w)}`).join('\n')}`).join('\n\n')
/** What answers a question. Words that find nothing do not say that nothing answers it: every widget then, short, for whoever asked to choose from. read: how one is read. */
export function answersTo(ask: string, all: readonly Told[], read: string): string {
  const found = pointedBy(ask, all)
  return found.length ? found.map(lineOf).join('\n') : `None found by those words. These are all the widgets: if one of them answers it, read it by its id (${read}).\n\n${catalogOf(all, undefined, w => isOf(w, ''))}`
}
