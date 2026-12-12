import { blockHome } from '../plugged'
import { type Bar, pct, widget } from './widget'

const LAYERS = ['plugin-layer-sources', 'plugin-layer-reads', 'plugin-layer-blocks', 'plugin-layer-assembly', 'plugin-layer-code'] as const

/** The SDK whole: its five layers, each by the share of its places that keep the design. A layer with a check not
 *  measured is not measured, and the whole is at its goal only when every layer is. */
export default widget({
  block: 'plugin-conclusion',
  with: LAYERS,
  make: d => {
    const cards = LAYERS.map(id => d.cards.get(id))
    const dark = LAYERS.map(id => d.dark.get(id)).find(x => x != null)
    if (cards.some(c => c == null || c.reading)) return dark
    const rows = cards.map((c): Bar => ({ name: c!.name, good: c!.gauge?.good ?? null, of: c!.gauge?.of ?? 0, was: c!.gauge?.was?.of ? c!.gauge.was.good / c!.gauge.was.of : null, note: c!.main.aside ?? '' }))
    const seen = rows.filter((r): r is Bar & { good: number } => r.good != null && r.of > 0)
    const good = seen.reduce((n, r) => n + r.good, 0), of = seen.reduce((n, r) => n + r.of, 0)
    const low = [...seen].sort((a, b) => a.good / a.of - b.good / b.of)[0]
    if (!low) return 'none of its five layers was measured'
    const met = seen.length === rows.length && good === of
    return {
      id: 'plugin-conclusion', kind: 'health', domain: blockHome('plugin-conclusion'), name: 'Five layers', value: pct(good, of), unit: `${good} of ${of} places keep the design`,
      say: low.good === low.of ? 'Every layer measured keeps the design.' : `${low.name} is the furthest off: ${low.good} of ${low.of}.`,
      met, share: { good, of }, ...(met ? {} : { tone: 'warn' as const, ...(low.good < low.of ? { wrong: `${low.good} of ${low.of} ${low.name.toLowerCase()} keep the design.` } : {}) }), worst: { value: low.name, note: `${pct(low.good, low.of)} keep the design` },
      draw: { as: 'bars', rows },
    }
  },
})
