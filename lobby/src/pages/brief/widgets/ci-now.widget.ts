import { cardWidget } from './card'
import { ago, widget } from './widget'

/** What is between the queue and PROD: the runs under way (ci-now) and the places behind main (ci-stuck), on one track.
 *  What was not read is named, and while any is, nothing stopped is not said and not counted (LAW-8).
 *  A place behind for over a day is stopped; Trade PROD ships in releases of its own, so it is shown and not counted. */
export default widget({ block: 'ci-now', with: ['ci-stuck', 'ci-rhythm'], make: (d, card) => {
  const behind = d.cards.get('ci-stuck')
  if (!card || !behind) return d.dark.get('ci-now') ?? d.dark.get('ci-stuck')
  if (card.state === 'unmeasured' || behind.state === 'unmeasured') return (card.state === 'unmeasured' ? card : behind).say
  const on = card.face?.kind === 'stations' ? card.face : undefined, off = behind.face?.kind === 'stations' ? behind.face : undefined
  const both = on ?? off
  const w = cardWidget({ ...card, ...(both ? { face: { ...both, runs: [...(off?.runs ?? []), ...(on?.runs ?? [])] } } : {}) }, 'now', 'ci')
  const n = w.stops?.length ?? 0
  // Each stop with where it has yet to get to, its repositories and how far behind each is. w.stops is the stopped runs,
  // the longest first; a stop of ci-stuck is named by its deliverable, whose end is the environment.
  const halted = (both ? [...(off?.runs ?? []), ...(on?.runs ?? [])] : []).filter(r => r.state === 'stopped').sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0))
  const repos = (i: number) => behind.names?.[halted[i]?.id ?? ''] ?? []
  const before = (i: number) => { const env = /-(stg|prod)$/.exec(halted[i]?.id ?? '')?.[1]; return env ? `before ${env.toUpperCase()}` : '' }
  const stops = w.stops?.map((s, i) => (before(i) ? { ...s, say: `${s.text} has been stuck ${before(i)} for ${ago(s.seconds)}`, note: `stuck ${before(i)}` } : s))
  const detail = (w.stops ?? []).flatMap((_, i) => repos(i))
  const lagging = (w.stops ?? []).flatMap((s, i) => repos(i).map(text => ({ text: `${text} behind`, aside: [s.text, before(i)].filter(Boolean).join(' ') })))
  // How long the way took, the last two days it was travelled.
  const rhythm = d.cards.get('ci-rhythm')?.face
  const way = rhythm?.kind === 'vitals' ? rhythm.rows.find(r => r.id === 'main-to-prod') : undefined
  const [prior, last] = (way?.points ?? []).filter(p => p.value != null).slice(-2)
  const worse = prior && last ? last.value! > prior.value! : false
  const moving = on?.runs.length ?? 0
  const unread = [...(behind.notMeasured ?? []), ...(card.notMeasured ?? [])]
  const missing = unread.length ? `${unread.length} not read: ${unread.map(u => u.split(': ')[0]).join(', ')}` : ''
  // What is stopped and what was not read come first: a small card shows two lines.
  const said = !n ? w.say : `Stuck: ${stops!.map((s, i) => `${s.text} ${ago(s.seconds)}${before(i) ? ` ${before(i)}` : ''}`).join(', ')}.${missing ? ` ${unread.length === 1 ? `${unread[0]!.split(': ')[0]} not read` : missing}.` : ''}${detail.length ? ` Commits behind main: ${detail.join(', ')}.` : ''}`
  return {
    ...w, name: 'On the way to PROD', ...(behind.facts ? { facts: behind.facts } : {}), ...(missing
      ? { say: n ? said : `Nothing that was read is stopped; ${missing}.`, rows: [...lagging, ...(w.rows ?? []), ...unread.map(text => ({ text, aside: 'not read' }))], dark: true as const, ...(n ? { stops } : { tone: 'warn' as const, stops: undefined, count: null }),
          ...(w.draw.as === 'track' ? { draw: { ...w.draw, none: `Not everything was read: ${missing}.` } } : {}) }
      : { say: said, rows: [...lagging, ...(w.rows ?? [])], stops: stops ?? [] }),
    ...(n ? {} : { value: String(moving), unit: 'under way' }),
    ...(prior && last ? { trend: { value: last.value === prior.value ? 'Release as fast' : `Release is ${worse ? 'slower' : 'faster'}`, note: `main to PROD ${ago(last.value!)} on ${last.label}, ${ago(prior.value!)} on ${prior.label}`, way: last.value === prior.value ? 'same' as const : worse ? 'worse' as const : 'better' as const } } : {}),
  }
} })
