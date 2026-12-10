import { plugIn } from './scopeWidgets'
import './widgets/mapFace'
import type { WidgetModule } from './widgets/widget'

/** Every widget module there is, found by its file's name. */
plugIn(Object.values(import.meta.glob<{ default: WidgetModule }>('./widgets/*.widget.ts', { eager: true })).map(m => m.default))
