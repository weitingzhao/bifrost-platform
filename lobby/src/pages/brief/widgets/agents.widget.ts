import { type Heard, ago, bare, splitWidget, unread } from './widget'

/** The sessions of each domain: when each was last heard, which are in a turn, which do not answer. */
export default splitWidget<Heard>({
  block: 'lines-now',
  rows: (d, card) => {
    if (!card) return undefined
    const no = d.people.size ? null : unread(d.map)
    if (no !== null) return no
    const runs = card.face?.kind === 'stations' ? card.face.runs : []
    const down = new Map(runs.filter(r => r.state === 'stopped').map(r => [bare(r.id), r.seconds ?? 0] as const)), live = new Set(runs.filter(r => r.state === 'moving').map(r => bare(r.id)))
    return [...d.people.values()].flatMap(p => {
      if (!p.heard && !live.has(p.thread) && !down.has(p.thread)) return []
      const minutes = live.has(p.thread) || !p.heard ? 0 : Math.max(0, (d.now - Date.parse(p.heard)) / 60_000)
      const off = down.has(p.thread)
      return minutes > 1440 && !off ? [] : [{ id: p.thread, name: p.name, domain: p.domain, line: p.name, minutes: off ? down.get(p.thread)! / 60 || minutes : minutes, state: off ? 'stopped' as const : live.has(p.thread) ? 'live' as const : 'quiet' as const }]
    })
  },
  of: own => {
    const off = own.filter(h => h.state === 'stopped').sort((a, b) => b.minutes - a.minutes), on = own.filter(h => h.state === 'live').length, last = Math.min(...own.map(h => h.minutes))
    const quiet = (h: Heard) => `${h.name} has not answered for ${ago(h.minutes * 60)}`
    return {
      kind: 'now', name: 'Who is here', value: String(off.length || own.length), unit: off.length ? 'not answering' : own.length === 1 ? 'agent' : 'agents', ...(off.length ? { tone: 'bad' as const } : {}),
      say: off[0] ? `${quiet(off[0])}.` : on ? `${on === own.length && on === 1 ? own[0]!.name : `${on} of ${own.length}`} ${on === 1 ? 'is' : 'are'} in a turn now.` : `The last was heard ${ago(last * 60)} ago.`,
      stops: off.map(h => ({ text: h.name, seconds: h.minutes * 60, who: h.name, say: quiet(h), note: 'letters unread, no sign of life' })),
      draw: { as: 'pulse', heard: own },
    }
  },
})
