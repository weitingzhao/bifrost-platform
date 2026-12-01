import { registerContextAdapter } from '@/lib/shell/sharedContext'
import { consoleContext } from '@/lib/shell/consoleContext'
import { agentsContext } from '@/domains/coordination/communication/agentsContext'
import { signalsContext } from '@/domains/foundation/runtime-observation/signalsContext'
import { cityContext } from '@/pages/shell/city/cityContext'

/*
 * Every place's adapter for the shared context, registered once by the shell. Each view's line adds its own line
 * here with its adapter (City and the ledger: World; Signals; Agents); a place without one keeps its frame link as
 * its host gives it.
 */
let done = false
export function registerContextAdapters(): void {
  if (done) return
  done = true
  registerContextAdapter('console', consoleContext)
  registerContextAdapter('agents', agentsContext)
  registerContextAdapter('signals', signalsContext)
  // City and its Table look (the Domain ledger) are one place: one adapter reads both addresses.
  registerContextAdapter('city', cityContext)
}
