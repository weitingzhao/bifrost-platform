import { useQuery } from '@tanstack/react-query'
import { SectionBand } from '@bifrost/ui'
import { fetchMatrix } from '@/api/core'
import { ControlRoomPage } from '@/pages/ControlRoomPage'
import { RocketHealthPage } from '@/pages/RocketHealthPage'
import { ChecklistSignalsSummary } from '@/pages/shell/status/ChecklistSignalsSummary'
import { DomainStatusSummary } from '@/pages/shell/status/DomainStatusSummary'
import { SystemVerdictLine } from '@/components/shell/SystemVerdictLine'
import { ActionLink, RelatedLinks } from '@/components/layout/consoleLayoutV0'
import { LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'
import { loopFrameOn } from '@/lib/shell/loopFrame'

function openHash(hash: string) {
  if (window.location.hash !== hash) window.location.hash = hash
}

/** Folds on this page are remembered under the page's address, not the shared pathname. */
export const STATUS_FOLD_KEY = 'console#status'

/**
 * System status: the answer first, then the domains, the checks and the platform's self-health as sections
 * (each folds from its header; on a phone the checks and self-health start folded). Signals, scrape targets and
 * services live on Signals, linked at the page's end.
 */
export function StatusPage() {
  const matrixQ = useQuery({
    queryKey: ['matrix', 'all'],
    queryFn: () => fetchMatrix(),
    refetchInterval: 30_000,
    retry: false,
  })
  const matrixError = matrixQ.error instanceof Error ? matrixQ.error : null
  const loop = loopFrameOn()

  return (
    <div {...LAYOUT_V0} className="flex w-full min-w-0 max-w-[1280px] flex-col gap-4 sm:gap-6">
      <SystemVerdictLine showCauses />
      <DomainStatusSummary />
      <section aria-label="Checks and the control room" className="flex w-full min-w-0 flex-col gap-3">
        <SectionBand id="checks" title="Checks and the control room" persistKey={STATUS_FOLD_KEY} foldAt={['compact']} />
        <div aria-label="Control room" role="group" className="flex w-full min-w-0 flex-col gap-3">
          <ChecklistSignalsSummary />
          <ControlRoomPage
            context={undefined}
            matrixLoading={matrixQ.isLoading}
            matrixError={matrixError}
            onOpenNetwork={() => openHash('#infrastructure')}
          />
        </div>
      </section>
      <section aria-label="Platform self-health" className="flex w-full min-w-0 flex-col gap-3">
        <SectionBand id="self-health" title="Platform self-health" persistKey={STATUS_FOLD_KEY} foldAt={['compact']} />
        <div aria-label="Platform" role="group" className="flex w-full min-w-0 flex-col">
          <RocketHealthPage lockToViewer />
        </div>
      </section>
      <RelatedLinks>
        <ActionLink href="#observation" title="Signals, scrape targets and services · Signals">Signals, scrape targets and services ›</ActionLink>
        {!loop && <ActionLink href="#work?section=activity">Agent threads and work activity ›</ActionLink>}
        {!loop && <ActionLink href="#services?section=applications" title="Application health · Services">Application health ›</ActionLink>}
      </RelatedLinks>
    </div>
  )
}
