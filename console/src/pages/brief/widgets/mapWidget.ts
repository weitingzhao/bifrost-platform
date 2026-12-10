import type { ReactNode } from 'react'
import { KIND_OF } from '../blockRegistry'
import type { MapCard, MapFace } from '../mapFace'
import { cardWidget } from './card'
import { type OneModule, type Widget, widget } from './widget'

/*
 * get_brief reads the widgets in the MCP server, which has no react to import (sdk-map-ui/I14, 2026-12-09). So this
 * file, and every <name>.widget.ts, imports no package; the page hands the drawing in (mapFace.tsx).
 */
let drawn: (face: MapFace) => ReactNode = () => null
export const drawMapFaces = (by: typeof drawn): void => { drawn = by }

/** A map block's card as a widget: the card's own number and words, drawn as its rows (mapFace). */
export const mapWidget = (block: string, of?: (w: Widget, card: MapCard) => Widget): OneModule => widget({ block, make: (_d, c) => {
  if (!c) return undefined
  const card = c as MapCard, face = card.mapFace, w = { ...cardWidget(card, KIND_OF.get(block)!, 'map'), ...(card.state === 'unmeasured' && card.notMeasured?.[0] ? { unit: 'not measured', say: `${card.say.replace(/\.$/, '')}: ${card.notMeasured[0]}.` } : {}) }
  const said = w.met === false ? { ...w, wrong: w.say } : w, made = of ? of(said, card) : said
  return face ? { ...made, size: made.size ?? 'L', draw: { as: 'own', view: () => drawn(face) } } : made
} })
