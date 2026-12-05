import { RuntimeWorld, type RuntimeWorldControl, type RuntimeWorldFrame } from '@bifrost/ui/city/observation'
import { useFrameWaiting } from '@/lib/shell/frameWaiting'
import { useNewVersionNotice } from '@/lib/shell/newVersion'
import { useShellStatusLine } from '@/domains/foundation/shell/useShellStatusLine'
import { viewerEnvBadgeLabel } from '@/domains/foundation/observation-display/fleetNavigation'
import { useRuntimeObservationSnapshot } from './useRuntimeObservationSnapshot'
import { useSharedObservation } from './sharedObservationStore'
import { useJourneyBack, useJourneyTrail } from '@/components/shell/world-journey/journeyTrail'
import { worldLocation } from '@/components/shell/world-journey/location'
import { CameWithNote } from '@/components/shell/world-journey/CameWithNote'
import { usePlaceHrefs } from '@/lib/shell/sharedContext'
import { useOpenedSignal, useSignalsLayer } from './signalsContext'
import { JourneyLookup } from './JourneyLookup'
import { StateRow } from '@/components/layout/consoleLayoutV0'
import { defineBlocks } from '@/pages/brief/blockRegistry'

/** The registered blocks this module draws (console/ui-blocks.json). */
defineBlocks('scene-signals')

const links = [{label: 'Agents', href: '#collaboration'}, {label: 'City', href: '#city'}, {label: 'Console', href: '#system'}]
/** Controlled mode does not mount readers or own observation state. Keep the host above routing.
 * A controlled host owns its readers, so it passes the frame (its environment) too; standalone reads it here. */
export default function RuntimeObservation({observation, frame, hosted = false}: {observation?: RuntimeWorldControl; frame?: RuntimeWorldFrame; hosted?: boolean} = {}) {
  if (observation) return <RuntimeWorld observation={observation} links={links} frame={frame} flowsTools={<JourneyLookup/>}/>
  return hosted ? <HostedObservation/> : <IndependentObservation/>
}
/** hosted: the Console keeps one context above its routes (sharedObservationHost), so a pin survives a change of place. */
function HostedObservation() {
  const frame = useWorldFrame()
  const shared = useSharedObservation()
  const [opened, open] = useOpenedSignal()
  const layer = useSignalsLayer()
  if (shared.state === 'ready') return <RuntimeWorld observation={shared.observation} links={links} frame={frame} focus={opened} onFocus={open} layer={layer} flowsTools={<JourneyLookup/>}/>
  return <ReadState error={shared.state === 'reading' ? shared.error : undefined}/>
}
/** Before the first snapshot: reading, or why it was not read (the engine's reason when the engine is down). */
function ReadState({error}: {error: unknown}) {
  if (!error) return <p role="status">Reading platform telemetry…</p>
  return <StateRow kind="failed" title="Signals not read" detail={error instanceof Error ? error.message : String(error)}/>
}
const WORLD_HREFS = { city: '#city', agents: '#collaboration', console: '#system' }
/** The one world frame: the other places and the environment, as City gives them. */
function useWorldFrame(): RuntimeWorldFrame {
  const status = useShellStatusLine()
  const trail = useJourneyTrail()
  const back = useJourneyBack()
  // Console is the Console page this journey came from, else its overview.
  const console = consolePageOf(trail) ?? WORLD_HREFS.console
  // Signals' frame says "New version · Reload" too (lib/shell/newVersion; the engine forwards it, bifrost-ui 0.62.1).
  const notice = useNewVersionNotice()
  const waiting = useFrameWaiting()
  // The shared context: the other places open on what was looked at here; a focus this address
  // came with but does not show is said in the second row.
  const hrefs = usePlaceHrefs({ ...WORLD_HREFS, console }, 'signals')
  return { hrefs, note: <> <CameWithNote/></>, back, env: status.viewerEnvLoading ? undefined : viewerEnvBadgeLabel(status.viewerEnv), notice, waiting }
}
/** The last Console address in the journey's trail, or undefined when the journey did not pass through the Console. */
export function consolePageOf(trail: readonly string[]): string | undefined {
  return [...trail].reverse().find(h => worldLocation(h).place === 'Console')
}
function IndependentObservation() {
  const frame = useWorldFrame()
  const {snapshot,error} = useRuntimeObservationSnapshot()
  const [opened, open] = useOpenedSignal()
  const layer = useSignalsLayer()
  if (!snapshot) return <ReadState error={error}/>
  return <RuntimeWorld snapshot={snapshot} links={links} frame={frame} focus={opened} onFocus={open} layer={layer} flowsTools={<JourneyLookup/>}/>
}
