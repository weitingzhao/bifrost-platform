/** npm run gen:widget-tools: registerWidgets.ts, after the Lobby takes another version of bifrost-sdk. */
import { writeFileSync } from 'node:fs'
import { registerWidgetsText } from './widgetTools.js'

writeFileSync(new URL('registerWidgets.ts', import.meta.url), await registerWidgetsText())
