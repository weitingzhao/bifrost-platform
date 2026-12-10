import type { CardSizes } from './page'
import type { WidgetFamily } from './widget'
import './tools.css'

/** A widget's corner: the size the user picks for it, one click. S to XL side by side; the
 *  size it is drawn in is lit. Not picked yet, the default is lit with a dotted ring; clicking
 *  the lit pick again goes back to the default. */
export function SizePick({ id, name, fallback, sizes }: { id: string; name: string; fallback: WidgetFamily | 'clear'; sizes: CardSizes }) {
  const chosen = sizes.chosen(id)
  const drawn = chosen ?? (fallback === 'clear' ? null : fallback)
  return (
    <div className="card-size" role="group" aria-label={`Size of ${name}`} title={sizes.note ?? 'Size of this widget, kept for you on this page; click the lit one again for the default'} {...(sizes.note ? { 'data-note': '' } : {})} data-testid={`card-size-${id}`}>
      {FAMILIES.map(f => (
        <button key={f} type="button" aria-pressed={drawn === f} {...(drawn === f && !chosen ? { 'data-auto': '' } : {})}
          onClick={() => sizes.choose(id, chosen === f ? 'default' : f)} title={chosen === f ? `${f}, picked: click for the default (${fallback})` : drawn === f ? `${f}, the default` : f}>{f}</button>
      ))}
    </div>
  )
}

const FAMILIES: readonly WidgetFamily[] = ['S', 'M', 'L', 'XL']
