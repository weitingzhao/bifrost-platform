import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useFrameWaiting } from '@/lib/shell/frameWaiting'
import { useNewVersionNotice } from '@/lib/shell/newVersion'
import { useQuery } from '@tanstack/react-query'
import CityGen2 from '@bifrost/ui/city/CityGen2'
import { WorldFrame } from '@bifrost/ui/city/WorldFrame'
import type { Place } from '@bifrost/ui/city/places'
import { cityHref, consoleHrefOf, ledgerHref, readCityQuery } from '@/domains/owner/city/gen2/content/looks'
import { crumbsOf, frameAlerts } from '@/domains/owner/city/gen2/content/frame'
import { useShellStatusLine } from '@/domains/foundation/shell/useShellStatusLine'
import { viewerEnvBadgeLabel } from '@/domains/foundation/observation-display/fleetNavigation'
import { useJourneyBack } from '@/components/shell/world-journey/journeyTrail'
import { SignalsPinNote } from '@/components/shell/world-journey/SignalsPinNote'
import { CameWithNote } from '@/components/shell/world-journey/CameWithNote'
import { usePlaceHrefs } from '@/lib/shell/sharedContext'
import { useCityContent } from './useCityContent'
import { cityReadsKey } from './cityReads'
import { defineBlocks } from '@/pages/brief/blockRegistry'
import './cityScreen.css'

/** The registered blocks this module draws (console/ui-blocks.json). */
defineBlocks('scene-city')

// The Table look of the same place, loaded when it is opened.
const CityLedger = lazy(() => import('./CityLedger'))

const queryOf = () => window.location.hash.split('?')[1] ?? ''

/** The place the address names, as far as it resolves (the frame's Console link opens this one). */
function placeAt(tree: Place, path: readonly string[]): Place {
  let at = tree
  for (const id of path) {
    const next = at.children.find(c => c.id === id)
    if (!next) break
    at = next
  }
  return at
}

/**
 * The City, both its looks (Map and Table): the whole screen, outside the Console's frame (ISSUE-9: the game look and the
 * dashboard look are peers; the dashboard does not hold the game), under the one world frame every view wears:
 * where you are, the four places in the engine's order, the environment,
 * the time and the alerts corner. The scene's own look switch and alerts corner give way to the frame; its own
 * tools (Arrange, Labels, light) stay in the scene.
 */
export default function CityScreen() {
  const [q, setQ] = useState(() => readCityQuery(queryOf()))
  // A line picked in the Console (sel=<session>) comes first on the Lines card; a room id is not a session and matches no row.
  // The district looked at is read first (its buildings come back first).
  const content = useCityContent(q.sel, q.path[0] ?? null)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const status = useShellStatusLine()
  // Return: the place this journey came from (the trail every view's frame reads), not the level above.
  const back = useJourneyBack()
  // The City's last engine reading (the query useCityContent runs): the frame's live time.
  const hardware = useQuery<{ at: number }>({ queryKey: cityReadsKey(), enabled: false })
  useEffect(() => {
    const on = () => setQ(readCityQuery(queryOf()))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const place = useMemo(() => placeAt(content.tree, q.path), [content.tree, q.path])
  // Map and Table are two looks of one City place: one frame for both (#city?look=ledger is the Table).
  const table = q.look === 'ledger'
  const at = hardware.data?.at
  const notice = useNewVersionNotice()
  const waiting = useFrameWaiting()
  // The other places' links carry the shared context (scope, focus, time; sharedContext.ts).
  const placeLinks = usePlaceHrefs({ city: cityHref(q.path, q.sel), signals: '#observation', agents: '#collaboration', console: consoleHrefOf(place, q.path, null) }, 'city')
  return (
    <div className="city-screen">
      <WorldFrame
        here="city"
        notice={notice}
        waiting={waiting}
        back={back}
        crumbs={crumbsOf(content.tree, q.path)}
        hrefs={placeLinks}
        env={status.viewerEnvLoading ? undefined : viewerEnvBadgeLabel(status.viewerEnv)}
        time={{ mode: 'live', ...(at ? { at: new Date(at).toISOString() } : {}) }}
        alerts={{ ...frameAlerts(content.alerts), onOpen: () => setAlertsOpen(true) }}
        looks={[{ id: 'map', label: 'Map', href: cityHref(q.path, q.sel), on: !table }, { id: 'table', label: 'Table', href: ledgerHref(q.path, q.sel), on: table }]}
        // A Signals pin kept across places (the shared context): the City's own reads stay live, this says Signals holds it.
        context={<><SignalsPinNote className="city-screen-pin" /><CameWithNote className="city-screen-pin" /></>}
      />
      {table ? (
        // The Table look: the same place as rows, under the same frame (here, crumbs, places) as the map.
        <div className="city-screen-body city-screen-table" data-look="table">
          <Suspense fallback={null}><CityLedger /></Suspense>
        </div>
      ) : (
        <div className="city-screen-body">
          <CityGen2 content={content} path={q.path} picked={q.sel ?? undefined}
            go={p => { window.location.hash = cityHref(p) }} consoleHref={() => null}
            alerts={{ corner: false, open: alertsOpen, onOpenChange: setAlertsOpen }} />
        </div>
      )}
    </div>
  )
}
