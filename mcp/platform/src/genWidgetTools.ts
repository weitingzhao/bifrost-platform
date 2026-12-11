/** npm run gen:widget-tools: widgetTools.json, after the Lobby takes another version of bifrost-sdk. */
import { writeFileSync } from 'node:fs'
import { widgetToolsNow } from './widgetTools.js'

writeFileSync(new URL('../widgetTools.json', import.meta.url), `${JSON.stringify(await widgetToolsNow(), null, 1)}\n`)
