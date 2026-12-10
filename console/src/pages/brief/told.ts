import { toldAll } from 'bifrost-sdk/agents'
import './plugged'

/* What an agent is told of the Lobby's widgets: widgets.json beside the page (vite.lobby.config.ts), which the sessions'
 * skill and hook read (agents.mjs). An address begins at its #: whose Lobby it is, the reader says. */
export default toldAll(id => `get_brief w=${id}`, '', s => `get_brief lead=${s.kind}${s.dom ? ` at=${s.dom}` : ''}`)
