import { PageAnswer, type PageAnswerCause } from '@bifrost/ui'
import { useSystemVerdict } from '@/domains/foundation/shell/useShellStatusLine'
import { type SystemVerdict } from '@/lib/shell/shellStatusLine'
import type { Health } from '@/components/layout/consoleLayoutV0Model'

const TONE_HEALTH: Record<SystemVerdict['tone'], Health> = {
  loading: 'unknown',
  ok: 'ok',
  degraded: 'degraded',
  failing: 'failing',
  unknown: 'unknown',
}

/** A cause's text with where it was read, the source in a weaker ink. */
function causeText(label: string, source: string) {
  return <>{label}<span className="ml-2 text-[12px] text-[color-mix(in_srgb,var(--muted-foreground)_80%,transparent)]">{source}</span></>
}

/**
 * The page's answer (L0, the library's `PageAnswer`): the verdict sentence with its status word, then every failing
 * and degraded cause with its source, and what could not be read. Three causes show; the rest open from the fold.
 */
function SystemVerdictView({ verdict, showCauses = false }: { verdict: SystemVerdict; showCauses?: boolean }) {
  const failing = verdict.causes.filter(cause => cause.level === 'fail')
  const degraded = verdict.causes.filter(cause => cause.level === 'degraded')
  const causes: PageAnswerCause[] = !showCauses ? [] : [
    ...[...failing, ...degraded].map(cause => ({
      key: `${cause.level}-${cause.source}-${cause.label}`,
      status: cause.level === 'fail' ? 'failing' as const : 'degraded' as const,
      text: causeText(cause.label, cause.source),
    })),
    ...(verdict.unreadable.length > 0 && verdict.tone !== 'unknown'
      ? [{ key: 'unread', status: 'unknown' as const, text: `Not read: ${verdict.unreadable.join(', ')}` }]
      : []),
  ]
  return (
    <div data-shell-verdict="" data-tone={verdict.tone} className="w-full min-w-0">
      <PageAnswer
        id="status-verdict"
        answer={verdict.sentence}
        status={TONE_HEALTH[verdict.tone]}
        view={verdict.tone === 'loading' ? 'loading' : undefined}
        causes={causes}
      />
    </div>
  )
}

export function SystemVerdictLine({ showCauses = false }: { showCauses?: boolean }) {
  const { verdict } = useSystemVerdict()
  return <SystemVerdictView verdict={verdict} showCauses={showCauses} />
}
