import { cardWidget } from './card'
import { widget } from './widget'

/** Whether every node that is on has a home. One that is off on purpose has none and is not one of them: the standby
 *  alert names it, where the home register cannot tell it from one that was never registered. */
export default widget({ block: 'compute-homes', with: ['telemetry-alerts'], make: (d, card) => {
  const alerts = d.cards.get('telemetry-alerts')
  if (!card || !alerts) return d.dark.get('compute-homes') ?? d.dark.get('telemetry-alerts')
  const { homed, homeless } = card.names ?? {}, standby = alerts.names?.standby
  if (!homed || !homeless || !standby) return cardWidget({ ...card, state: 'unmeasured', say: 'which nodes are on and have a home was not read' }, 'health', 'compute')
  const none = homeless.filter(n => !standby.includes(n)), of = homed.length + none.length
  return cardWidget({ ...card, met: { good: homed.length, of }, say: `${none.length ? `${none.join(', ')} ${none.length === 1 ? 'is' : 'are'} on and ${none.length === 1 ? 'has' : 'have'} no home` : 'Every node that is on has a home'}; ${card.main.value} ${card.main.unit}.` }, 'health', 'compute')
} })
