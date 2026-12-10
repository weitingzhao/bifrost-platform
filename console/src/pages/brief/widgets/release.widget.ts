import { cardWidget } from './card'
import { ago, widget } from './widget'

/** What is on its way to PROD, with how long the way took the last two days it was travelled. */
export default widget({ block: 'ci-now', make: (d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'now', 'ci'), rhythm = d.cards.get('ci-rhythm')?.face
  const way = rhythm?.kind === 'vitals' ? rhythm.rows.find(r => r.id === 'main-to-prod') : undefined
  const [before, last] = (way?.points ?? []).filter(p => p.value != null).slice(-2)
  if (!before || !last) return w
  const worse = last.value! > before.value!
  return { ...w, trend: { value: last.value === before.value ? 'Release as fast' : `Release is ${worse ? 'slower' : 'faster'}`, note: `main to PROD ${ago(last.value!)} on ${last.label}, ${ago(before.value!)} on ${before.label}`, worse } }
} })
