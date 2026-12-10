import { type Plug, shown } from '../../agents/index'

/* One with a drawing of its own, where no shape of the engine's fits: the wind on a scale with the gale line on it. */
const MOST = 48, GALE = 34
const Dial = ({ knots }: { knots: number }) => {
  const at = (x: number) => (Math.min(x, MOST) / MOST) * 100
  return (
    <div className="wind" data-gale={knots < GALE ? undefined : ''} role="img" aria-label={`${knots} knots; a gale is ${GALE}`}>
      <i style={{ width: `${at(knots)}%` }} /><b style={{ left: `${at(GALE)}%` }}>Gale</b>
    </div>
  )
}
export default {
  id: 'wind', reading: 'wind', name: 'The wind', class: 'now', home: 'docks',
  ask: ['How hard does the wind blow', 'Is there a gale'], answers: 'How hard the wind blows now, beside a gale',
  make: shown('wind', 'number', a => ({
    value: String(a.value), unit: 'knots', say: a.value < GALE ? `${GALE - a.value} knots under a gale.` : 'It blows a gale.', tone: a.value < GALE ? 'ok' : 'bad',
    stops: a.value < GALE ? [] : [{ text: 'The harbour', say: 'is shut by a gale', seconds: 0, who: 'Docks', note: 'until it drops' }],
    draw: { as: 'own', view: () => <Dial knots={a.value} /> },
  })),
} satisfies Plug
