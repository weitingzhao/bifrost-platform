import { type Plug, shown } from '../../agents/index'

/* One with a drawing of its own, where no shape of the engine's fits: the wind on a scale with the gale line on it. */
const MOST = 48, GALE = 34
const Dial = ({ knots }: { knots: number }) => {
  const at = (x: number) => (Math.min(x, MOST) / MOST) * 100
  return (
    <svg viewBox="0 0 100 14" width="100%" style={{ maxHeight: 80 }} role="img" aria-label={`${knots} knots; a gale is ${GALE}`}>
      <rect x="0" y="5" width="100" height="3" rx="1.5" fill="var(--th-fill)" />
      <rect x="0" y="5" width={at(knots)} height="3" rx="1.5" fill={knots < GALE ? 'var(--th-text)' : 'var(--th-bad)'} />
      <path d={`M${at(GALE)} 2v9`} stroke="var(--th-sub)" strokeWidth=".5" />
      <text x={at(GALE)} y="14" fontSize="3" textAnchor="middle" fill="var(--th-sub)">Gale</text>
    </svg>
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
