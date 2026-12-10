import { toldAll } from '../../sdk/agents/index'
import './plugged'

/* What an agent is told of this Console's widgets: /widgets.json beside the page (vite.config.ts), which the sessions'
 * skill and hook read (agents.mjs). An address begins at its #: whose Console it is, the reader says. */
export default toldAll(id => `get_brief w=${id}`, '', s => `get_brief lead=${s.kind}${s.dom ? ` at=${s.dom}` : ''}`)
