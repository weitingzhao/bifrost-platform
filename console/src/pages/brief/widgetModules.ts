import { plugIn } from './plugged'
import type { WidgetModule } from './widgets/widget'

/** Every widget module there is, and every drawing of a widget's own (<name>Face.tsx), found by its file's name. */
import.meta.glob('./widgets/*Face.tsx', { eager: true })
plugIn(Object.values(import.meta.glob<{ default: WidgetModule }>('./widgets/*.widget.ts', { eager: true })).map(m => m.default))
