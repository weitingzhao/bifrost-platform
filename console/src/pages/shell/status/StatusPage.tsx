import { useQuery } from '@tanstack/react-query'
import { fetchMatrix } from '@/api/core'
import { ControlRoomPage } from '@/pages/ControlRoomPage'
import { ObservabilityPage } from '@/pages/ObservabilityPage'
import { RocketHealthPage } from '@/pages/RocketHealthPage'
import { ChecklistSignalsSummary } from '@/pages/shell/status/ChecklistSignalsSummary'
import { DomainStatusSummary } from '@/pages/shell/status/DomainStatusSummary'
import { SystemVerdictLine } from '@/components/shell/SystemVerdictLine'
import { loopFrameOn } from '@/lib/shell/loopFrame'
import type { ReactNode } from 'react'
import { Fold as LoopFold } from '@/components/shell/loop/Fold'

/** In the Loop frame the detail sits folded under the answer; the classic frame shows it all. */
function Fold({ fold, title, children }: { fold: boolean; title: string; children: ReactNode }) {
  return fold ? <LoopFold title={title}>{children}</LoopFold> : <>{children}</>
}
function openHash(hash: string) {
  if (window.location.hash !== hash) window.location.hash = hash
}

/** System status: global verdict, posture, observability and platform health. */
export function StatusPage() {
  const matrixQ = useQuery({
    queryKey: ['matrix', 'all'],
    queryFn: () => fetchMatrix(),
    refetchInterval: 30_000,
    retry: false,
  })
  const matrixError = matrixQ.error instanceof Error ? matrixQ.error : null
  // Loop frame: the verdict and the domains first; checks, observability and self-health folded below.
  const loop = loopFrameOn()

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      <SystemVerdictLine showCauses />
      {!loop && <a href="#work?section=activity">Agent threads and work activity</a>}
      <DomainStatusSummary />
      <Fold fold={loop} title="Checks and the control room">
      <section aria-label="Control room" className="flex w-full min-w-0 flex-col">
        <ChecklistSignalsSummary />
        <ControlRoomPage
          context={undefined}
          matrixLoading={matrixQ.isLoading}
          matrixError={matrixError}
          onOpenNetwork={() => openHash('#infrastructure')}
        />
      </section>
      </Fold>
      <Fold fold={loop} title="Signals, scrape targets and dashboards">
      <section aria-label="Observability" className="flex w-full min-w-0 flex-col">
        <ObservabilityPage
          lockToViewer
          onNavigate={tab => openHash(tab.startsWith('#') ? tab : `#${tab}`)}
        />
      </section>
      </Fold>
      <Fold fold={loop} title="Platform self-health">
      <section aria-label="Platform" className="flex w-full min-w-0 flex-col">
        <RocketHealthPage lockToViewer />
      </section>
      </Fold>
      {!loop && <a href="#services?section=applications">Application health · Services</a>}
    </div>
  )
}
